import test from 'node:test';
import assert from 'node:assert/strict';
import { Container3D } from '@pixi/3d';
import { loadRailGeometry } from '../authoring/rail-geometry.mjs';

const keys = ['TrainTrack.TrainTrack', 'PrePlacedRailwayTie.PrePlacedRailwayTie',
    'PrePlacedRailwayTrackBed.PrePlacedRailwayTrackbed', 'BridgeMetal.BridgeMetal']
    .map(key => 'War/Content/Materials/Structures/' + key);
const materials = Object.fromEntries(keys.map(key => [key, { file: 'color', normalFile: 'normal',
    ormFile: 'orm', metallic: 0.85, roughness: 0.65 }]));
const chunks = keys.map(material => ({ material, vertexOffset: 0, vertexCount: 3, indexOffset: 0, indexCount: 3 }));

test('map tracks separate graphite rails from sleepers and ballast only in solid view', async () => {
    for (const solidMap of [true, false]) {
        const root = new Container3D();
        const bit = { name: 'fixture', gpu: { fragment: { material: '' } }, gl: { fragment: { material: '' } } };
        const requested = [];
        const identity = v => v;
        try {
            await loadRailGeometry({ region: 'fixture', solidMap, root, geo: identity, mat: identity,
                weatherMaterial: identity, hexBit: bit, weatherSurfaceBit: bit,
                texture: async path => { requested.push(path); }, json: async () => ({ materials, chunks }),
                zipped: async path => path.endsWith('indices.bin.gz') ? new Uint32Array([0, 1, 2]) : new Float32Array(24) });
            const parts = root.children[0].children.map(mesh => mesh.material);
            assert.deepEqual(parts.map(m => m.baseColor), solidMap
                ? [0x525c64, 0x777d81, 0xaeb3b6, 0x525c64] : keys.map(() => 0xffffff));
            assert.equal(requested.length, solidMap ? 0 : keys.length * 3);
            for (const m of parts) {
                assert.equal(m.roughness, solidMap ? 1 : Math.fround(0.65));
                assert.equal(m.metallic, solidMap ? 0 : Math.fround(0.85));
            }
        } finally {
            for (const mesh of root.children[0]?.children ?? []) {
                mesh.material.destroy();
                mesh.geometry.destroy(true);
            }
            root.destroy({ children: true });
        }
    }
});
