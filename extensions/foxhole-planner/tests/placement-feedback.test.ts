import assert from 'node:assert/strict';
import test from 'node:test';
import type { NixieComponentEntitySnapshotV1 as Entity } from '@nixiejs/extension-sdk/scene-v2';
import { assets } from '../build/catalog-node.ts';
import { foxholeFoundationBuildSurfaces } from '../src/foundation-build-surfaces.ts';
import { FOXHOLE_BOARD_UNITS_PER_METRE as metre } from '../src/scene-v2-footprints.ts';
import { collectFoxholeInvalidPlacements as validate, createFoxholePlacementSnapshotCache,
    foxholeTerrainSubject } from '../src/structure-placement.ts';

const catalog = new Map(Object.entries(assets));
function place(assetId: string, { id = assetId, x = 0, y = 0, z = 0, pitch = 0, yaw = 0, catalogId = 'foxhole.structures' } = {}): Entity {
    assert.ok(catalog.has(assetId), assetId);
    return { entityId: id, revision: 1, components: [
        { ownerId: 'nixie.foxhole-planner', componentId: 'asset', definitionAvailable: true, version: 1, data: { assetId, catalogId } },
        { ownerId: 'nixie.core', componentId: 'transform', definitionAvailable: true, version: 2,
            data: { position: { x, y, z }, scale: { x: 1, y: 1, z: 1 }, rotation: { x: 0, y: pitch * Math.PI / 180, z: yaw } } },
    ] };
}
const terrain = (terrainElevation: (x: number, y: number) => number | null) => Object.assign(() => false, { terrainElevation });

test('a level gate clears a hillside along the contour and intersects it across the grade', () => {
    const hill = terrain(x => (x - 500) * 0.15);
    for (const tier of ['gatet1', 'gatet2', 'gatet3']) {
        const gate = place(tier, { x: 500 });
        const across = validate([gate], catalog, hill);
        assert.equal(across.has(tier), true);
        assert.equal(across.diagnosticFor(tier)?.message, 'Structure is obstructed by terrain');
        const rotated = place(tier, { x: 500, yaw: Math.PI / 2 });
        const along = validate([rotated], catalog, hill, undefined, undefined, { entityId: tier, entities: [gate], invalid: across });
        assert.equal(along.has(tier), false);
        assert.equal(along.diagnosticFor(tier), undefined);
    }
});

test('only an actual supporting deck at each elevated gate post suppresses the floating warning', () => {
    const slab = 'foundation012x2t1';
    const z = foxholeFoundationBuildSurfaces(assets[slab]!)[0]!.elevation;
    const gate = place('gatet1', { z });
    const [left, right] = assets.gatet1!.buildSockets.map(({ x }, i) => place(slab, { id: 'deck' + i, x }));
    const ground = terrain(() => -4 * metre);
    const prepare = createFoxholePlacementSnapshotCache();
    const entities = [gate, left, right];
    const invalid = validate(entities, catalog, ground, undefined, prepare);
    assert.equal(invalid.diagnosticFor('gatet1'), undefined);
    for (const shifted of [place(slab, { id: right.entityId, x: -1000 }), place(slab, { id: right.entityId,
        x: assets.gatet1!.buildSockets[1]!.x, z: -metre })]) {
        const preview = validate([gate, left, shifted], catalog, ground, undefined, prepare, { entityId: right.entityId, entities, invalid });
        assert.equal(preview.diagnosticFor('gatet1')?.message, 'Too high above ground');
        assert.equal(invalid.diagnosticFor('gatet1'), undefined);
    }
});

test('pillbox probes work without a placement polygon, but missing coverage and ordinary structures stay permissive', () => {
    for (const product of ['riflepillbox', 'mgpillbox', 'atpillbox', 'isgpillbox']) {
        const subject = place(product);
        assert.equal(foxholeTerrainSubject(subject, catalog), true);
        assert.equal(validate([subject], catalog, terrain(() => -2 * metre)).diagnosticFor(product)?.key, 'PlacementIsFloating');
        assert.equal(validate([subject], catalog, terrain(() => 2 * metre)).diagnosticFor(product)?.key, 'TooFarFromLandscape');
        assert.equal(validate([subject], catalog, terrain(() => null)).diagnosticFor(product), undefined);
        assert.equal(validate([subject], catalog).size, 0);
    }
    for (const asset of ['storagebox', 'watchtower', 'trenchintt1', 'fortt1', 'fortcornert1']) {
        assert.equal(validate([place(asset)], catalog, terrain(() => { throw Error('unexpected probe for ' + asset); })).size, 0);
    }
    const floater = terrain(() => -10 * metre);
    assert.equal(validate([place('gatet1', { catalogId: 'foxhole.icons' })], catalog, floater).size, 0);
    for (const state of ['packaged', 'destroyed']) {
        const gate = place('gatet1');
        gate.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'appearance', version: 1,
            definitionAvailable: true, data: { [state]: true } });
        assert.equal(validate([gate], catalog, floater).size, 0);
    }
});

test('rigid trench grades use their own native limit in either direction and only use connection wording with a live joint', () => {
    for (const id of ['trenchbuildsite', 'trencht1', 'trencht2', 'trencht3', 'trenchempbuildsite', 'trenchempt1', 'trenchempt2', 'trenchempt3']) {
        for (const sign of [-1, 1]) {
            assert.equal(validate([place(id, { pitch: sign * 15 })], catalog).has(id), false, id);
            const steep = validate([place(id, { pitch: sign * 16 })], catalog);
            assert.equal(steep.has(id), true, id);
            assert.deepEqual(steep.diagnosticFor(id), { key: 'TooSteep', message: 'Slope is too steep to build',
                detail: 'Slope is 16.00 deg. (Max allowed for this structure is 15 deg.)' });
        }
    }
    const a = place('trencht1', { id: 'a' });
    const b = place('trencht1', { id: 'b', x: 320, pitch: -16 });
    b.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'socket-attachments', version: 1,
        definitionAvailable: true, data: { attachments: [{ targetEntityId: 'a', localSocketName: 'TrenchCommon:BackSocket',
            targetSocketName: 'TrenchCommon:FrontSocket' }] } });
    assert.match(validate([a, b], catalog).diagnosticFor('b')?.detail ?? '', /this connection/);
    assert.match(validate([b], catalog).diagnosticFor('b')?.detail ?? '', /this structure/);
    const near = place('trencht1', { id: 'b', x: 292 });
    const overlap = validate([a, near], catalog);
    assert.equal(overlap.diagnosticFor('b')?.message, 'Area obstructed');
    const clear = validate([a, place('trencht1', { id: 'b', x: 320 })], catalog, undefined, undefined, undefined,
        { entityId: 'b', entities: [a, near], invalid: overlap });
    assert.equal(clear.size, 0);
    assert.equal(clear.diagnosticFor('a'), undefined);
    assert.equal(clear.diagnosticFor('b'), undefined);
});
