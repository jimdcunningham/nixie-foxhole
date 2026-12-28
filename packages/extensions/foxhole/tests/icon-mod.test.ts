import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { decodeFoxholeCatalogMetadata } from '../../../../extensions/foxhole-planner/src/catalog-keys.mjs';
import { decodeIcon, extractIconMod } from '../app/plugins/foxhole/nixie/icon-mods/decode.ts';
import { iconTargets, resolveIconMods } from '../app/plugins/foxhole/nixie/icon-mods/mapping.ts';
import index from '../app/plugins/foxhole/nixie/icon-mods/index.generated.json' with { type: 'json' };

function texture() {
    const bytes = new Uint8Array(96);
    const view = new DataView(bytes.buffer);
    const uint = (offset: number, value: number) => view.setUint32(offset, value, true);
    uint(0, 0x9e2a83c1);
    [4, 4, 1, 8].forEach((n, i) => uint(8 + i * 4, n));
    bytes.set(new TextEncoder().encode('PF_DXT5'), 24);
    [0, 2, 1, 72, 16, 16, 64, 0].forEach((n, i) => uint(32 + i * 4, n));
    bytes.set([128, 64, 1, 0, 0, 0, 0, 0, 0, 248], 64);
    [4, 4, 1].forEach((n, i) => uint(80 + i * 4, n));
    return bytes;
}

test('BC3 top mip keeps straight alpha, rejects invalid offsets and incomplete data', () => {
    const bytes = texture();
    assert.deepEqual([...decodeIcon(bytes.buffer)!.pixels.slice(0, 8)], [255, 0, 0, 64, 255, 0, 0, 128]);
    assert.equal(decodeIcon(bytes.buffer.slice(0, 91)), undefined);
    bytes[56] = 66;
    assert.equal(decodeIcon(bytes.buffer), undefined);
    assert.equal(decodeIcon(new ArrayBuffer(1)), undefined);
});

test('only exact atlas receipts participate, with independent priority per layer', () => {
    const resources = Object.entries(index.sheets).map(([id, s]) => ({ id: id.slice(8), sha256: s.sha256 }));
    const targets = iconTargets(resources);
    assert.deepEqual(iconTargets(resources.map(r => ({ ...r, sha256: 'stale' }))), []);
    const target = targets.find(t => t.base && t.badge)!;
    const a = new Blob(['first']), b = new Blob(['second']);
    const first = { id: '1', name: 'first', enabled: true, textures: new Map([[target.base, a]]) };
    const second = { id: '2', name: 'second', enabled: true, textures: new Map([[target.base, b], [target.badge, b]]) };
    const [change] = resolveIconMods([target], [first, second]);
    assert.equal(change!.background, a);
    assert.equal(change!.overlay, b);
    assert.equal(resolveIconMods([target], [{ ...first, enabled: false }, second])[0]!.background, b);
    assert.deepEqual(resolveIconMods(targets, []), []);
});

test('Priority6 Alt pack matches the verified catalog across products and modifications', {
    skip: !process.env.FOXHOLE_ICON_MOD_PAK || !process.env.NIXIE_FOXHOLE_CATALOG_FILE,
}, async () => {
    const catalog = JSON.parse(await readFile(process.env.NIXIE_FOXHOLE_CATALOG_FILE!, 'utf8'));
    const targets = iconTargets(catalog.sharedResources);
    const bytes = await readFile(process.env.FOXHOLE_ICON_MOD_PAK!);
    const { textures, skipped, hasMaps } = await extractIconMod(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
        new Set(targets.flatMap(t => [t.base, t.badge]).filter(Boolean)), async image => {
            assert.equal(image.width, 100);
            assert.ok(image.pixels.some((c, i) => i % 4 === 3 && c > 0));
            return new Blob();
        });
    assert.equal(skipped, 0);
    assert.equal(hasMaps, false);
    assert.equal(textures.size, 606);
    const changes = resolveIconMods(targets, [{ name: 'Priority6', id: '1', textures, enabled: true }]);
    assert.equal(changes.length, 719);
    const changed = new Set(changes.map(change => JSON.stringify(change.image)));
    const counts: Record<string, number> = {};
    const modifications = new Set<string>();
    for (const { data, assetGroup } of decodeFoxholeCatalogMetadata(catalog).products) {
        if (changed.has(JSON.stringify(data.browserIcon))) counts[assetGroup] = (counts[assetGroup] ?? 0) + 1;
        assert.equal(changed.has(JSON.stringify(data.browserRenderedIcon)), false);
        for (const key of Object.keys(data.modifications ?? {})) {
            const { variants } = data.modifications[key];
            for (const id of Object.keys(variants)) {
                const variant = variants[id];
                const image = JSON.stringify(variant.browserIcon);
                if (changed.has(image)) modifications.add(image);
                assert.equal(changed.has(JSON.stringify(variant.browserRenderedIcon)), false);
            }
        }
    }
    assert.deepEqual(counts, { items: 221, vehicles: 175, structures: 251 });
    assert.equal(modifications.size, 72);
});
