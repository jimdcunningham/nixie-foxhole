import test from 'node:test';
import assert from 'node:assert/strict';
import { installMods, mapPackId, moveMods, resolveMapMods, type PlannerMod } from '../app/plugins/foxhole/nixie/map/mod-stack.ts';
import { iconTargets, resolveIconMods } from '../app/plugins/foxhole/nixie/icon-mods/mapping.ts';
import index from '../app/plugins/foxhole/nixie/icon-mods/index.generated.json' with { type: 'json' };

const targets = iconTargets(Object.entries(index.sheets).map(([id, s]) => ({ id: id.slice(8), sha256: s.sha256 })));
const target = targets.find(t => t.base && !t.badge)!;
function pack(id: string, regions: string[] = []): PlannerMod {
    return { id, name: id + '.pak', enabled: true,
        maps: Object.fromEntries(regions.map(key => ['mods/Textures/UI/HexMaps/Processed/' + key + '.png', id])),
        textures: new Map([[target.base, new Blob([id])]]) };
}

test('topmost enabled mod wins per texture, with lower layers filling gaps', () => {
    const top = pack('partial', ['a']), lower = pack('full', ['a', 'b']);
    const stack = installMods([], [top, lower]);
    assert.equal(resolveMapMods(stack).get('a'), top.id);
    assert.equal(resolveMapMods(stack).get('b'), lower.id);
    assert.equal(resolveIconMods([target], stack)[0]!.background, top.textures.get(target.base));
    const moved = moveMods(stack, [lower.id], top.id, 'before');
    for (const list of [moved, [{ ...top, enabled: false }, lower], [lower]]) {
        assert.equal(resolveMapMods(list).get('a'), lower.id);
        assert.equal(resolveIconMods([target], list)[0]!.background, lower.textures.get(target.base));
    }
    assert.deepEqual(moveMods(moved, [lower.id], top.id, 'after'), stack);
    const hidden = stack.map(mod => ({ ...mod, enabled: false }));
    assert.equal(resolveMapMods(hidden).size, 0);
    assert.deepEqual(resolveIconMods([target], hidden), []);
});

test('a migrated map matches a reimport regardless of decode order but different artwork stacks', async () => {
    const a = new Blob(['first']), b = new Blob(['second']);
    const previous = await mapPackId({ a, b });
    assert.equal(await mapPackId({ b, a: new Blob(['first']) }), previous);
    assert.notEqual(await mapPackId({ a, b: a }), previous);
    assert.notEqual(await mapPackId({ a, c: b }), previous);
});

test('multi-drag preserves visual order and duplicate imports promote one copy', () => {
    const [a, b, c, d] = [pack('a'), pack('b'), pack('c'), pack('d')] as const;
    const original = [a, b, c, d];
    assert.deepEqual(moveMods(original, ['d', 'b'], 'a', 'before'), [b, d, a, c]);
    assert.equal(moveMods(original, ['b'], 'b', 'before'), original);
    assert.deepEqual(installMods([a, b, c], [d, c, d]), [d, c, a, b]);
    const renamed = { ...c, alias: 'My icons', enabled: false };
    assert.deepEqual(installMods([a, renamed], [c]), [{ ...c, alias: renamed.alias }, a]);
    assert.deepEqual(original.map(m => m.id), ['a', 'b', 'c', 'd']);
});
