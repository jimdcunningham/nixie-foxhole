import assert from 'node:assert/strict';
import test from 'node:test';
import { preserveUntargetedVariants, refreshPlacement } from './partial-publication.mjs';

test('partial rendering preserves unrelated sprites and accepts removal on targets', () => {
    const variants = { destroyed: { icons: { default: 'wreck' } }, packaged: { sprite: { source: 'box' } } };
    const original = { assets: ['ship', 'room', 'removed'].map(id => ({ id, ...variants })) };
    const result = { assets: [{ id: 'ship', packaged: { sprite: {} } }, { id: 'room' }] };
    preserveUntargetedVariants(result, original, { assets: [{ id: 'room' }] });
    assert.deepEqual(result.assets, [{ id: 'ship', ...variants }, { id: 'room' }]);
});

test('placement refresh updates native sockets and hulls without touching renders or other assets', () => {
    const room = { id: 'room', buildSockets: [{ n: 'wall' }], destroyed: { icon: 'wreck' } };
    const original = { assets: [room, { id: 'ship' }] };
    const placement = {
        footprintPolygons: [{ source: 'dedicated', shape: [1, 2] }],
        structureVolumes: [{ footprintIndex: 0 }],
        obstructionOverrideHalfExtentsCm: [20, 30, 10],
        connector: { footprints: [{ shape: 'Box' }] },
    };
    const input = { id: 'room', buildSockets: [{ name: 'pipe' }], ...placement };
    const apply = (ids, asset) => refreshPlacement(structuredClone(original), { assets: [asset] },
        new Set(ids), {socket: entry => ({ n: entry.name }), polygon: entry => entry, volume: entry => entry, connector: entry => entry});
    assert.deepEqual(apply(['room'], input).assets, [
        { ...room, buildSockets: [{ n: 'pipe' }], ...placement }, { id: 'ship' },
    ]);
    assert.throws(() => apply([], input), /explicit/);
    assert.throws(() => apply(['room'], room), /native/);
    assert.throws(() => apply(['missing'], input), /native/);
});
