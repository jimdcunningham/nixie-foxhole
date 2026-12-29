import assert from 'node:assert/strict';
import test from 'node:test';
import type { NixieComponentEntitySnapshotV1 as Entity } from '@nixiejs/extension-sdk/scene-v2';
import { assets } from '../build/catalog-node.ts';
import { foxholeFoundationBuildSurfaces } from '../src/foundation-build-surfaces.ts';
import { foxholePlacementPitch } from '../src/placement-orientation.ts';
import { isTrenchConnector } from '../src/trench-connector.ts';
import { FOXHOLE_BOARD_UNITS_PER_METRE as metre } from '../src/scene-v2-footprints.ts';
import { collectFoxholeInvalidPlacements as validate, createFoxholePlacementSnapshotCache,
    foxholeTerrainSubject } from '../src/structure-placement.ts';

const catalog = new Map(Object.entries(assets));
function place(assetId: string, { id = assetId, x = 0, y = 0, z = 0, tiltX = 0, pitch = 0, yaw = 0, catalogId = 'foxhole.structures' } = {}): Entity {
    assert.ok(catalog.has(assetId), assetId);
    return { entityId: id, revision: 1, components: [
        { ownerId: 'nixie.foxhole-planner', componentId: 'asset', definitionAvailable: true, version: 1, data: { assetId, catalogId } },
        { ownerId: 'nixie.core', componentId: 'transform', definitionAvailable: true, version: 2,
            data: { position: { x, y, z }, scale: { x: 1, y: 1, z: 1 }, rotation: { x: tiltX, y: pitch * Math.PI / 180, z: yaw } } },
    ] };
}
const terrain = (terrainElevation: (x: number, y: number) => number | null) => Object.assign(() => false, { terrainElevation });

function parented(entity: Entity, parentId: string) {
    entity.components.push({ ownerId: 'nixie.core', componentId: 'hierarchy', definitionAvailable: true,
        version: 1, data: { parentId, order: 0 } });
    return entity;
}

test('placement matrices reuse unchanged chains and follow moved, missing and cyclic parents', () => {
    const prepare = createFoxholePlacementSnapshotCache();
    const child = parented(place('fortt1', { id: 'child', x: 20 }), 'group');
    const group = parented(place('fortt1', { id: 'group', y: 30 }), 'root');
    const root = place('fortt1', { id: 'root', x: 100 });
    const moved = place('fortt1', { id: 'root', x: 70, yaw: Math.PI / 2 });
    const loop = parented(place('fortt1', { id: 'root', x: 50 }), 'child');
    function check(...entities: Entity[]) {
        const matrices = prepare(entities, catalog).matrices;
        assert.deepEqual(matrices, createFoxholePlacementSnapshotCache()(entities, catalog).matrices);
        return matrices.get('child')!;
    }
    const original = check(child, group, root);
    assert.equal(check(root, group, child), original);
    assert.notDeepEqual(check(child, group, moved), original);
    assert.equal(check(child, group).tx, 20);
    assert.deepEqual(check(child, group, root), original);
    check(child, group, loop);
    check(loop, group, child);
    assert.equal(original.tx, 120);
});

test('cached bunker seams follow elevation, tilt and missing ancestors for generated sockets', () => {
    let tested = 0;
    for (const [id, asset] of catalog) {
        const socket = asset.buildSockets?.[0];
        if (!asset.isBunker || !socket) continue;
        tested++;
        const prepare = createFoxholePlacementSnapshotCache();
        const x = 100 + Math.abs(socket.x);
        const left = place(id, { id: 'left', x });
        const right = parented(place(id, { id: 'right', x }), 'group');
        left.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'socket-attachments',
            version: 1, definitionAvailable: true, data: { attachments: [{
                localSocketName: socket.name, targetSocketName: socket.name, targetEntityId: right.entityId,
            }] } });
        const group = parented(place(id, { id: 'group' }), 'root');
        group.components.shift();
        function root(z: number, pitch = 0) {
            const entity = place(id, { id: 'root', z, pitch });
            entity.components.shift();
            return entity;
        }
        const flat = root(0);
        const check = (ancestor: Entity | undefined, joined: boolean) => {
            const entities = [left, right, group, ...ancestor ? [ancestor] : []];
            const scene = prepare(entities, catalog);
            assert.equal(scene.connected.get('left')!.has('right'), joined, id);
            assert.deepEqual(scene.connected, createFoxholePlacementSnapshotCache()(entities, catalog).connected, id);
            return scene;
        };
        const first = check(flat, true);
        check(flat, true);
        check(root(20), false);
        check(undefined, true);
        check(root(0, 30), false);
        check(flat, true);
        assert.ok(first.connected.get('left')!.has('right'), id);
    }
    assert.ok(tested > 0);
});

test('cached trench results follow crossing changes, attached hosts and ancestor elevation', () => {
    let tested = 0;
    for (const [id, asset] of catalog) {
        if (!asset.connector?.spline || !isTrenchConnector(asset.codeName) || asset.isDestroyed || asset.isBreached) continue;
        tested++;
        const prepare = createFoxholePlacementSnapshotCache();
        const span = place(id);
        span.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'spline-connector',
            definitionAvailable: true, version: 1, data: {
                foxholeKey: id, startX: 0, startY: 0, endX: 480, endY: 0, startRotation: 0, endRotation: 0,
                startAttachmentNodeId: 'left', startAttachmentSocketName: 'FrontFortSocket',
                endAttachmentNodeId: 'right', endAttachmentSocketName: 'BackFortSocket',
                minLength: 80, maxLength: 960, minRadius: 0, maxRadius: 0, maxBuffer: 0, curveT: 1, blueprint: false,
            } });
        const left = place('fortt1', { id: 'left', x: -80 });
        function right(x: number) {
            const host = place('fortt1', { id: 'right', x });
            host.components.push({ ownerId: 'nixie.core', componentId: 'hierarchy', definitionAvailable: true,
                version: 1, data: { parentId: 'layer', order: 0 } });
            return host;
        }
        function layer(z: number): Entity {
            const host = place('fortt1', { id: 'layer', z });
            host.components.shift();
            return host;
        }
        const far = right(560), near = right(210), flat = layer(0);
        const entities = [span, left, far, flat];
        const invalid = validate(entities, catalog, undefined, undefined, prepare);
        const floor = prepare(entities, catalog).entries.get(id)!.polygons;
        assert.ok(floor?.length, id);
        assert.equal(prepare([...entities], catalog).entries.get(id)!.polygons, floor, id);
        assert.equal(invalid.diagnosticFor(id)?.key, 'ConnectorTooLong', id);
        const unchanged = validate([...entities], catalog, undefined, undefined, prepare, undefined, { entities, invalid });
        assert.equal(unchanged.diagnosticFor(id), invalid.diagnosticFor(id), id);
        assert.equal(unchanged.diagnosticFor(id, true), undefined, id);
        assert.equal(unchanged.diagnosticFor(id)?.key, 'ConnectorTooLong', id);
        for (const next of [[span, left, near, flat], [span, left, near, layer(150)], [span, left, far, layer(240)]]) {
            const increment = validate(next, catalog, undefined, undefined, prepare, undefined, { entities, invalid });
            const current = prepare(next, catalog).entries.get(id)!;
            const fresh = createFoxholePlacementSnapshotCache()(next, catalog).entries.get(id)!;
            assert.notEqual(current.polygons, floor, id);
            assert.deepEqual(current.polygons, fresh.polygons, id);
            assert.deepEqual(current.cellKeys, fresh.cellKeys, id);
            const full = validate(next, catalog);
            for (const item of next) for (const crossing of [false, true]) {
                assert.deepEqual(increment.diagnosticFor(item.entityId, crossing), full.diagnosticFor(item.entityId, crossing), id);
            }
        }
    }
    assert.ok(tested >= 4);
});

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
            assert.deepEqual(steep.diagnosticFor(id), { key: 'TooSteep', icon: 'nx:terrain', message: 'Slope is too steep to build',
                detail: 'Slope is 16.00 deg. (Max allowed for this structure is 15 deg.)',
                compactDetail: '16.00° · Maximum 15°' });
        }
    }
    const a = place('trencht1', { id: 'a' });
    const span = foxholePlacementPitch(assets.trencht1!)!.endX;
    const angle = 16 * Math.PI / 180;
    const b = place('trencht1', { id: 'b', x: span * (1 + Math.cos(angle)), z: span * Math.sin(angle), pitch: -16 });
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

test('a side snap keeps its joint, but an unsupported far end still warns below the pitch limit', () => {
    // HomeRegionC capture. Approximate the hill with the measured X grade at
    // the host and a chord through the measured ground under the free end.
    const x = -270144, y = 158656, z = 102.539375, hostPitch = 14.3064;
    const hill = terrain((u, v) => z - (u - x) * Math.tan(hostPitch * Math.PI / 180)
        - (v - y) * (z - 54.59514) / (159021.30507 - y));
    const site = 'trenchbuildsite';
    const host = place(site, { id: 'host', x, y, z, pitch: hostPitch });
    const asset = assets[site]!;
    const side = asset.buildSockets.find(socket => socket.name === 'RightSocket')!;
    const back = asset.buildSockets.find(socket => socket.name === 'BackSocket')!;
    const snapped = (angle: number, lift = 0) => {
        const tiltX = angle * Math.PI / 180;
        const branch = place(site, { id: 'branch', x, y: y + side.y - back.x * Math.cos(tiltX),
            z: z + back.x * Math.sin(tiltX) + lift, yaw: Math.PI / 2, tiltX });
        branch.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'socket-attachments', version: 1,
            definitionAvailable: true, data: { attachments: [{ localSocketName: back.name, targetEntityId: 'host', targetSocketName: side.name }] } });
        return branch;
    };
    const entities = [host, snapped(-7.4411833)];
    const invalid = validate(entities, catalog, hill);
    assert.deepEqual([...invalid], ['branch']);
    assert.equal(invalid.diagnosticFor('branch')?.message, 'Too high above ground');
    assert.equal(validate(entities, catalog, terrain(() => null)).size, 0);
    for (const angle of [7.4411833, 8.58042346]) {
        const corrected = validate([host, snapped(angle)], catalog, hill, undefined, undefined,
            { entityId: 'branch', entities, invalid });
        assert.equal(corrected.size, 0);
        assert.equal(corrected.diagnosticFor('branch'), undefined);
    }
    // A real joint takes precedence over apparent 2D overlap. A broken one cannot.
    assert.equal(validate([host, snapped(8.58042346, metre)], catalog, hill).diagnosticFor('branch')?.key, 'PlacementObstructed');
});

test('dig site and trench contact uses exported model bounds and requires terrain coverage', () => {
    let tested = 0;
    for (const [id, asset] of catalog) {
        const site = asset.isBunker && !asset.isDestroyed && !asset.isBreached && !asset.connector
            && !asset.canBlueprint && asset.hasHigherTierSibling && asset.buildSockets?.length;
        if (!site && !foxholePlacementPitch(asset)) continue;
        const subject = place(id);
        const model = asset.model!;
        const bottom = model.offsetZ - model.height / 2;
        const top = model.offsetZ + model.height / 2;
        assert.equal(validate([subject], catalog, terrain(() => bottom)).size, 0, id);
        assert.equal(validate([subject], catalog, terrain(() => bottom - 0.1)).diagnosticFor(id)?.key, 'PlacementIsFloating', id);
        assert.equal(validate([subject], catalog, terrain(() => top + 0.1)).diagnosticFor(id)?.key, 'TooFarFromLandscape', id);
        assert.equal(validate([subject], catalog, terrain(() => null)).size, 0, id);
        assert.equal(validate([subject], catalog, terrain(() => NaN)).size, 0, id);
        const missing = new Map([[id, { ...asset, model: undefined }]]);
        assert.equal(validate([subject], missing, terrain(() => bottom - metre)).size, 0, id);
        tested++;
    }
    assert.ok(tested >= 11);
});

test('overlap does not hide trench slope details or terrain, and repeated hits produce one row', () => {
    for (const id of ['trenchbuildsite', 'trencht1', 'trencht2', 'trencht3']) {
        const subjects = ['a', 'b', 'c'].map(name => place(id, { id: name, pitch: 16 }));
        const warning = validate(subjects, catalog, terrain(() => -10 * metre)).diagnosticFor('a');
        assert.equal(warning?.key, 'PlacementObstructed', id);
        assert.deepEqual(warning.additional?.map(row => row.key), ['TooSteep', 'PlacementIsFloating'], id);
        assert.match(warning.additional![0]!.detail!, /16.00 deg/, id);
    }
});

test('a gate may float at one post and intersect terrain at the other', () => {
    for (const id of ['gatet1', 'gatet2', 'gatet3']) {
        const warning = validate([place(id)], catalog, terrain(x => x > 0 ? 5 * metre : -5 * metre)).diagnosticFor(id);
        assert.equal(warning?.key, 'StructureUnderLandscape', id);
        assert.equal(warning.additional?.filter(row => row.key === 'PlacementIsFloating').length, 1, id);
    }
});
