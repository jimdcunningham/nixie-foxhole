import test from 'node:test';
import { mapIconPaths, resolveMapIconMods, resolveMapMods } from '../app/plugins/foxhole/nixie/map/mod-stack.ts';
import { FOXHOLE_MAP_ICONS, resolveFoxholeMapIconUrl, FOXHOLE_MAP_REGIONS } from '../app/plugins/foxhole/nixie/map/constants.ts';
import { matchRegionPngs } from '../app/plugins/foxhole/nixie/map/mod-pak.js';
import assert from 'node:assert/strict';
import {
    FOXHOLE_MAP_MOD_DIR,
    FoxholeMapModStore,
    buildFoxholeMapRegionTextureKeyMap,
    getFoxholeMapModTexturePath,
} from '../app/plugins/foxhole/nixie/map/mod-store.ts';

test('stack edits write settings only, restore on reload and leave unchanged terrain URLs alone', async () => {
    const regions = FOXHOLE_MAP_REGIONS.map(region => region.textureKey);
    const key = regions[0]!;
    const base = { id: 'base', name: 'base', enabled: true, textures: new Map(),
        maps: Object.fromEntries(regions.map(k => [k, new Blob([k])])) };
    const partial = { ...base, id: 'partial', maps: { [key]: new Blob(['partial']) } };
    const disk = new Map<string, unknown>([['packs-v1', [partial, base]]]);
    const writes: string[] = [];
    let fail = false;
    async function open() {
        const store = new FoxholeMapModStore();
        Object.defineProperty(store, 'storage', { value: {
            getItem: async (k: string) => structuredClone(disk.get(k) ?? null),
            setItem: async (k: string, value: unknown) => {
                if (fail) throw Error('save failed');
                writes.push(k);
                disk.set(k, structuredClone(value));
            },
        } });
        await store.ensureLoaded();
        return store;
    }
    const store = await open();
    const original = regions.map(k => store.getTextureUrl(k));
    const urls = () => regions.map(k => store.getTextureUrl(k));
    await store.update(([a, b]) => [b!, a!]);
    assert.deepEqual(urls().slice(1), original.slice(1));
    assert.notEqual(urls()[0], original[0]);
    const revision = store.revision;
    const before = urls();
    await store.update(([b, a]) => [b!, { ...a!, enabled: false, alias: 'Hidden' }]);
    assert.equal(store.revision, revision);
    assert.deepEqual(urls(), before);
    assert.deepEqual(writes, ['settings-v1', 'settings-v1']);
    assert.deepEqual(disk.get('settings-v1'), { libraryId: 'legacy', rows: [
        { id: 'base', enabled: true, alias: undefined },
        { id: 'partial', enabled: false, alias: 'Hidden' },
    ] });
    const restored = await open();
    assert.deepEqual(restored.packs.value.map(m => [m.id, m.enabled, m.alias]),
        [['base', true, undefined], ['partial', false, 'Hidden']]);
    fail = true;
    await assert.rejects(restored.update(list => [...list].reverse()), /save failed/);
    assert.equal(restored.packs.value[0]!.id, 'base');
    assert.equal(restored.saving.value, false);
    fail = false;
    // Reimport the same IDs with new bytes. Previous settings must not override this new stack.
    await restored.update(() => [partial, base]);
    assert.equal(writes.at(-1), 'packs-v1');
    const reimported = await open();
    assert.deepEqual(reimported.packs.value.map(m => [m.id, m.enabled]), [['partial', true], ['base', true]]);
    await reimported.update(list => [...list].reverse());
    assert.equal((await open()).packs.value[0]!.id, 'base');
    await reimported.update(() => []);
    assert.equal((await open()).packs.value.length, 0);
    assert.equal(reimported.getTextureUrl(key), null);
});

test('map icon overrides target published markers independently of terrain and catalog paths', () => {
    const paths = mapIconPaths(FOXHOLE_MAP_ICONS);
    const icons = Object.values(FOXHOLE_MAP_ICONS);
    assert.ok(icons.length > 0);
    assert.deepEqual(paths, icons.map(icon => 'Textures/UI/MapIcons/' + icon.iconName));
    const base = new Blob(['base']), replacement = new Blob(['override']);
    const lower = { id: 'a', name: 'a', enabled: true, maps: { 'region.png': base },
        textures: new Map(paths.map(path => [path, base])) };
    const top = { ...lower, id: 'b', maps: {}, textures: new Map([[paths[0]!, replacement],
        ['Textures/UI/ItemIcons/' + icons[1]!.iconName, replacement]]) };
    const stack = [top, lower];
    const active = resolveMapIconMods(stack);
    assert.equal(active.get(icons[0]!.iconName), replacement);
    assert.equal(active.get(icons[1]!.iconName), base);
    assert.equal(resolveMapMods(stack).get('region'), base);
    assert.equal(resolveMapIconMods([lower, top]).get(icons[0]!.iconName), base);
    assert.equal(resolveMapIconMods([{ ...top, enabled: false }, lower]).get(icons[0]!.iconName), base);
    const overrides = new Map([[icons[0]!.iconName, { url: 'blob:local' }]]);
    assert.equal(resolveFoxholeMapIconUrl('/', icons[0]!, overrides), 'blob:local');
    assert.equal(resolveFoxholeMapIconUrl('/', icons[1]!, overrides), resolveFoxholeMapIconUrl('/', icons[1]!));
});

test('PNG region matching accepts catalog keys and exported texture filenames for every region', () => {
    for (const region of FOXHOLE_MAP_REGIONS) {
        const files = [region.key + '.png', region.textureKey + '.png', region.textureKey.toUpperCase() + '-4096x3552.PNG']
            .map(name => new File([], name));
        const { matched, skippedPngs } = matchRegionPngs(files, FOXHOLE_MAP_REGIONS);
        assert.deepEqual(skippedPngs, []);
        assert.deepEqual(matched.map(entry => entry.textureKey), files.map(() => region.textureKey));
    }
});

test('unmatched and ambiguous PNGs are reported in selection order and never become map entries', () => {
    const [a, b] = FOXHOLE_MAP_REGIONS;
    const valid = new File([], a!.textureKey + '.png');
    const unknown = new File([], 'unrelated.png');
    const ambiguous = new File([], a!.key + '-' + b!.key + '.png');
    const { matched, skippedPngs } = matchRegionPngs([unknown, valid, ambiguous], FOXHOLE_MAP_REGIONS);
    assert.deepEqual(matched, [{ file: valid, textureKey: a!.textureKey }]);
    assert.deepEqual(skippedPngs, [unknown.name, ambiguous.name]);
    assert.deepEqual(matchRegionPngs([unknown], FOXHOLE_MAP_REGIONS), { matched: [], skippedPngs: [unknown.name] });
});

test('getFoxholeMapModTexturePath builds Processed hex path', () => {
    assert.equal(
        getFoxholeMapModTexturePath('MapAbandonedWard'),
        `${FOXHOLE_MAP_MOD_DIR}MapAbandonedWard.png`,
    );
});

test('buildFoxholeMapRegionTextureKeyMap includes published regions', () => {
    const keys = buildFoxholeMapRegionTextureKeyMap();
    assert.ok(Object.keys(keys).length > 0);
    for (const [regionKey, textureKey] of Object.entries(keys)) {
        assert.equal(regionKey, regionKey.toLowerCase());
        assert.ok(textureKey.length > 0);
    }
});
