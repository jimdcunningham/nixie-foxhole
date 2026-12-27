import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { decodeFoxholeCatalogMetadata, encodeFoxholeCatalogKeys } from '../src/catalog-keys.mjs';
import { resolveFoxholeConnectorSideSockets } from '../src/connector-component-configs.ts';
import { createFoxholeSceneV2AssetMetadata, type PublishedFoxholeManifestForSceneV2 } from '../src/scene-v2-asset-metadata.ts';
import assets from '../src/scene-v2-assets-node.ts';
import legacy from '../src/connector-side-sockets.json' with { type: 'json' };

test('FoxWatch socket transforms survive product generation and the installed catalog across every spline family', () => {
    const manifest = JSON.parse(readFileSync(new URL('../../../packages/extensions/foxhole/public/foxhole/assets/manifest.v1.json', import.meta.url), 'utf8'));
    const generated = createFoxholeSceneV2AssetMetadata(manifest as PublishedFoxholeManifestForSceneV2).assets;
    let found = 0;
    for (const asset of manifest.assets) {
        if (!asset.connector) continue;
        const expected = [];
        for (const { n, d, loc, rot, s } of asset.connector.configs ?? []) {
            if (s === false || !(d > 0 && d < 1)) continue;
            // Prior to classification the decoded bundle has exactly two interior
            // configs, both BPFacilityPipe build sockets. No trims or switches.
            expected.push({ name: n, distance: d, x: loc[0] * 0.32, y: loc[1] * 0.32, z: loc[2] * 0.32,
                rotation: rot[1] * Math.PI / 180 });
        }
        assert.deepEqual(generated[asset.id]?.connector?.sideSockets ?? [], expected, 'generated ' + asset.id);
        assert.deepEqual(assets[asset.id]?.connector?.sideSockets ?? [], expected, 'installed ' + asset.id);
        found += expected.length;
    }
    assert.ok(found > 0);
    assert.deepEqual(assets.facilitypipe!.connector!.sideSockets, [
        { name: 'LeftSocket', distance: 0.5, x: 0, y: -4.8, z: 0, rotation: -Math.PI / 2 },
        { name: 'RightSocket', distance: 0.5, x: 0, y: 4.8, z: 0, rotation: Math.PI / 2 },
    ]);
});

test('socket classification survives parked templates and excludes decorative, invalid and endpoint configs', () => {
    const compact = { n: 'Branch', d: 0.25, loc: [10, -20, 5], rot: [0, 45, 0], s: true };
    const raw = { componentName: compact.n, distance: compact.d, relativeLocation: compact.loc, relativeRotation: compact.rot };
    const expected = [{ name: 'Branch', distance: 0.25, x: 3.2, y: -6.4, z: 1.6, rotation: Math.PI / 4 }];
    assert.deepEqual(resolveFoxholeConnectorSideSockets([compact], []), expected);
    assert.deepEqual(resolveFoxholeConnectorSideSockets([{ ...raw, isBuildSocket: true }], []), expected);
    assert.deepEqual(resolveFoxholeConnectorSideSockets([raw], [{ name: 'Branch' }]), expected);
    assert.deepEqual(resolveFoxholeConnectorSideSockets([raw], []), []);
    assert.deepEqual(resolveFoxholeConnectorSideSockets([{ ...compact, s: false }, { ...compact, d: 0 }, { ...compact, d: 1 },
        { ...compact, d: NaN }, { ...compact, loc: [1, 2] }, { ...compact, rot: [0, Infinity, 0] }], [{ n: 'Branch' }]), []);
});

test('the legacy supplement is isolated to its manifest and cannot replace authored product geometry', () => {
    const decode = (manifest: string, connector: { sideSockets?: unknown[] }) => decodeFoxholeCatalogMetadata(encodeFoxholeCatalogKeys({
        products: [{ id: 'facilitypipe', data: { connector } }], data: { privateFiles: { 'manifest.v1.json': manifest } },
    })).products[0]!.data.connector.sideSockets;
    assert.deepEqual(decode(legacy.manifest, {}), legacy.sockets.facilitypipe);
    assert.deepEqual(decode(legacy.manifest, { sideSockets: [] }), []);
    assert.equal(decode('other.json', {}), undefined);
});
