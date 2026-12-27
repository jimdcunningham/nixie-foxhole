import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placementMetrics } from './placement.mjs';

test('report one row per flagged entity and keep overlapping causes and all peers', () => {
    const scene = {
        entries: new Map(['a', 'b', 'c', 'd'].map(id => [id, { id, asset: { codeName: id } }])),
        state(entry, firstOnly) {
            assert.equal(firstOnly, false);
            return { overlapEntityIds: entry.id === 'a' ? ['b', 'c'] : [], foundationSupported: entry.id !== 'a' };
        },
    };
    const prepare = () => scene;
    const result = placementMetrics([], new Map(), prepare, (...args) => {
        assert.equal(args[4], prepare);
        return new Set(['a', 'd']);
    });
    assert.equal(result.placementWarnings, 2);
    assert.equal(result.unsupported, 1);
    assert.equal(result.overlapping, 1);
    assert.deepEqual(result.placementDetails[0], { id: 'a', asset: 'a', peers: ['b', 'c'], unsupported: true });
    assert.deepEqual(result.placementDetails[1].peers, []);
});
