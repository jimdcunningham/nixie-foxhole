import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import type { NixieComponentJsonObjectV1 } from '@nixiejs/extension-sdk/scene-v2';
import { decodeFoxholeCatalogMetadata } from '../../../../extensions/foxhole-planner/src/catalog-keys.mjs';
import { decodeIcon, extractIconMod } from '../app/plugins/foxhole/nixie/icon-mods/decode.ts';
import { hasBuildingIconOverlays, iconTargets, resolveIconMods } from '../app/plugins/foxhole/nixie/icon-mods/mapping.ts';
import index from '../app/plugins/foxhole/nixie/icon-mods/index.generated.json' with { type: 'json' };

test('production, storage and grouped stockpiles track icon packs independently', () => {
    const marked = (componentId: string, data: NixieComponentJsonObjectV1, ownerId = 'nixie.foxhole-planner') =>
        hasBuildingIconOverlays({ entityId: 'building', revision: 1,
            components: [{ ownerId, componentId, version: 1, definitionAvailable: true, data }] });
    assert.ok(marked('cargo', { items: ['Petrol'] }));
    assert.ok(marked('cargo', { stockpileItems: [{ groupKey: 'Storage:0', codename: 'Petrol' }] }));
    const orders = [{ recipeId: 'structure:facilityfactoryammo:recipe:0' }];
    assert.ok(marked('production-order', { orders }));
    assert.equal(marked('production-order', { orders, disabled: true }), false);
    assert.equal(marked('cargo', { items: [], stockpileItems: [] }), false);
    assert.equal(marked('production-order', { orders: [] }), false);
    assert.equal(marked('cargo', { items: ['Petrol'] }, 'other'), false);
});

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

test('BC3 bulk mips use the highest level and reject inconsistent sizes, pointers and trailers', () => {
    // 8x8 stored after the export, followed in the descriptor list by three inline mips.
    const bytes = new Uint8Array(40 + 36 * 4 + 16 * 3 + 12 + 64 + 4);
    bytes.set(texture().subarray(0, 40));
    const view = new DataView(bytes.buffer);
    const put = (pos: number, value: number) => view.setUint32(pos, value, true);
    put(8, 8); put(12, 8); put(36, 4);
    let pos = 40;
    for (const level of [0, 1, 2, 3]) {
        const size = level ? 16 : 64;
        const edge = level ? 4 : 8;
        [1, level ? 72 : 1025, size, size, level ? pos + 24 : 0, 0].forEach((v, i) => put(pos + i * 4, v));
        pos += 24 + (level ? size : 0);
        [edge, edge, 1].forEach((v, i) => put(pos + i * 4, v));
        pos += 12;
    }
    bytes.set(texture().subarray(64, 80), pos + 12);
    put(bytes.length - 4, 0x9e2a83c1);
    const image = decodeIcon(bytes.buffer)!;
    assert.equal(image.width, 8);
    assert.deepEqual([...image.pixels.slice(0, 4)], [255, 0, 0, 64]);
    for (const offset of [36, 44, 48, 56, 60, 64, 92, pos, bytes.length - 4]) {
        const invalid = bytes.slice();
        invalid[offset] = 255;
        assert.equal(decodeIcon(invalid.buffer), undefined, 'corrupt field at ' + offset);
    }
    for (const length of [64, 76, 115, pos, bytes.length - 1]) {
        assert.equal(decodeIcon(bytes.buffer.slice(0, length)), undefined);
    }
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
