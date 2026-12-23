import assert from 'node:assert/strict';
import test from 'node:test';
import { omitDuplicateTrenchFloor } from './trench-floor.mjs';

function trench(puddleMaterial = 0) {
    return {
        nodes: [{ name: 'TrenchT1FloorPuddle.001', mesh: 0 }, { name: 'TrenchT1Floor01.001', mesh: 1 },
            { name: 'structure-layer-floor', children: [1] }],
        meshes: [puddleMaterial, 0].map(material => ({ primitives: [{ material }] })),
        scenes: [{ nodes: [0, 2] }],
    };
}

test('a baked dirt puddle cannot compete with the real trench floor', () => {
    const doc = trench();
    const expected = structuredClone(doc);
    delete expected.nodes[0].mesh;
    assert.equal(omitDuplicateTrenchFloor(doc), true);
    assert.deepEqual(doc, expected);
    assert.equal(omitDuplicateTrenchFloor(doc), false);
});

test('preserve native puddle overrides, unrelated floors and models without a floor', () => {
    const other = trench();
    other.nodes[1].name = 'TrenchT2Floor01';
    for (const doc of [trench(1), other, {}]) {
        const expected = structuredClone(doc);
        assert.equal(omitDuplicateTrenchFloor(doc), false);
        assert.deepEqual(doc, expected);
    }
});
