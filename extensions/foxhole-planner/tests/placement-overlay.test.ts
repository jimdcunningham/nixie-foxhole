import assert from 'node:assert/strict';
import test from 'node:test';
import type { NixieComponentEntitySnapshotV1 as Entity } from '@nixiejs/extension-sdk/scene-v2';
import { assets } from '../build/catalog-node.ts';
import { RAIL_END_SURFACE_QUERY } from '../src/connector-surfaces.ts';
import { foxholeFoundationBuildSurfaces } from '../src/foundation-build-surfaces.ts';
import { createFoxholeSceneV2SplineProductData } from '../src/scene-v2-connector-products.ts';
import { FOXHOLE_BOARD_UNITS_PER_METRE as metre } from '../src/scene-v2-footprints.ts';
import { collectFoxholeInvalidPlacements as solve, createFoxholePlacementSnapshotCache } from '../src/structure-placement.ts';

const catalog = new Map(Object.entries(assets));
const deck = 'foundation012x2t3';
const deckHeight = foxholeFoundationBuildSurfaces(assets[deck]!)[0]!.elevation;
const ownerId = 'nixie.foxhole-planner';

function place(entityId: string, assetId: string, x = 0, z = 0, y = 0): Entity {
    assert.ok(catalog.has(assetId), assetId);
    return { entityId, revision: 1, components: [
        { ownerId, componentId: 'asset', definitionAvailable: true, version: 1, data: { assetId, catalogId: 'foxhole.structures' } },
        { ownerId: 'nixie.core', componentId: 'transform', definitionAvailable: true, version: 2,
            data: { position: { x, y, z }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } } },
    ] };
}

function span(entityId: string, foxholeKey: string, x: number) {
    const entity = place(entityId, foxholeKey, x);
    entity.components.push({ ownerId, componentId: 'spline-connector', definitionAvailable: true, version: 1,
        data: { ...createFoxholeSceneV2SplineProductData(foxholeKey, assets[foxholeKey]!.connector!), endX: 400 } });
    return entity;
}

function session(entities: Entity[], terrain?: Parameters<typeof solve>[2]) {
    const prepare = createFoxholePlacementSnapshotCache();
    const invalid = solve(entities, catalog, terrain, undefined, prepare);
    function preview(ghost: Entity, stationary = entities) {
        const next = [...stationary, ghost];
        return solve(next, catalog, terrain, undefined, prepare, { entityId: ghost.entityId, entities, invalid });
    }
    function check(ghost: Entity, stationary = entities) {
        const actual = preview(ghost, stationary);
        const next = [...stationary, ghost];
        const expected = solve(next, catalog, terrain);
        assert.deepEqual(actual, expected);
        assert.deepEqual(actual.diagnostics, expected.diagnostics);
        for (const { entityId } of next) {
            assert.deepEqual(actual.diagnosticFor(entityId), expected.diagnosticFor(entityId), entityId);
        }
        return actual;
    }
    return { invalid, preview, check };
}

test('new rigid previews match full validation across the catalog and leave the committed scene intact', () => {
    const { check, invalid } = session([place('local', 'fortt1'), place('remote', 'facilitypowerdiesel', 8192)]);
    const remote = invalid.diagnosticFor('remote');
    assert.equal(remote?.key, 'TooFarFromFoundation');
    for (const [id, asset] of catalog) {
        if (asset.isVehicle || asset.isItem || asset.connector?.spline || !asset.footprintPolygons?.length) continue;
        check(place('preview', id, 32));
    }
    assert.equal(check(place('preview', 'fortt1')).has('local'), true);
    assert.equal(check(place('preview', 'fortt1', -4096)).has('local'), false);
    assert.deepEqual(invalid, new Set(['remote']));
    assert.equal(invalid.diagnosticFor('remote'), remote);
});

test('a moving deck updates existing structure support, including clearance probes outside the footprint', () => {
    const generator = place('generator', 'facilitypowerdiesel', 0, deckHeight);
    const { check, invalid } = session([generator]);
    assert.equal(invalid.diagnosticFor('generator')?.key, 'TooFarFromFoundation');
    assert.equal(check(place('preview', deck)).has('generator'), false);
    assert.equal(check(place('preview', deck, 1024)).has('generator'), true);
    assert.equal(check(place('preview', deck, 0, -64)).has('generator'), true);
    assert.equal(check(place('preview', deck)).has('generator'), false);
    assert.equal(invalid.has('generator'), true);

    const [left, right] = assets.gatet1!.buildSockets;
    const gate = session([place('gate', 'gatet1', 0, deckHeight), place('fixed', deck, left.x)],
        Object.assign(() => false, { terrainElevation: () => -128 }));
    assert.equal(gate.invalid.diagnosticFor('gate')?.key, 'PlacementIsFloating');
    assert.equal(gate.check(place('preview', deck, right.x)).has('gate'), false);
    assert.equal(gate.check(place('preview', deck, right.x + 1024)).has('gate'), true);
});

test('new decks cover either rail endpoint even when the rail has no ordinary collision bounds', () => {
    const rails = [...catalog].filter(([, asset]) => asset.connector?.behavior?.railTrack && !asset.requiresFoundation);
    assert.ok(rails.length);
    for (const [key] of rails) {
        for (const x of [0, 400]) {
            const rail = session([span('rail', key, 0), place('fixed', deck, 400 - x)],
                (_, kind) => kind === RAIL_END_SURFACE_QUERY);
            assert.equal(rail.invalid.has('rail'), true, key);
            assert.equal(rail.check(place('preview', deck, x)).has('rail'), false, key);
            assert.equal(rail.check(place('preview', deck, 4096)).has('rail'), true, key);
        }
    }
});

test('field and harvester previews preserve the original allocation order', () => {
    const distance = 20 * metre;
    for (const [id, asset] of catalog) {
        const field = asset.requiredResourceFieldCodeName?.toLowerCase();
        if (!field || field === 'oilfield') continue;
        const mines = [place('z', id, distance), place('b', id, -distance),
            place('c', id, 0, 0, distance), place('a', id, 0, 0, -distance)];
        const site = place('field', field);
        const { check } = session(mines);
        assert.equal(check(site).diagnosticFor('a')?.key, 'TooManyNearResourceField', id);
        assert.equal(check(place('field', field, 4096)).diagnosticFor('a')?.key, 'TooFarFromResourceField', id);
        const existing = session([site, ...mines.slice(0, 3)]);
        assert.equal(existing.check(mines[3]).diagnosticFor('a')?.key, 'TooManyNearResourceField', id);
    }
});

test('a preview can resolve a dangling parent or socket on a stationary entity', () => {
    const child = place('child', 'fortt1', 1024);
    child.components.push({ ownerId: 'nixie.core', componentId: 'hierarchy', version: 1,
        definitionAvailable: true, data: { parentId: 'preview', order: 0 } });
    const fixed = place('fixed', 'fortt1', 2048);
    const { check } = session([child, fixed]);
    assert.equal(check(place('preview', 'resourcecontainer', 1024)).has('fixed'), true);
    assert.equal(check(place('preview', 'resourcecontainer', 512)).has('fixed'), false);

    const linked = place('linked', deck);
    linked.components.push({ ownerId, componentId: 'socket-attachments', definitionAvailable: true, version: 1,
        data: { attachments: [{ localSocketName: 'FrontSocket0', targetEntityId: 'preview', targetSocketName: 'BackSocket1' }] } });
    const sockets = session([linked]);
    assert.equal(sockets.check(place('other', deck)).size, 2);
    assert.equal(sockets.check(place('preview', deck)).size, 0);
});

test('alternating nearby queries preserve both snapshots and detect stationary entity replacements', () => {
    const left = place('left', 'fortt1');
    const right = place('right', 'fortt1', 2048);
    const { check } = session([left, right]);
    const ghost = (x: number) => place('preview', 'fortt1', x);
    const first = check(ghost(0));
    assert.equal(check(ghost(2048)).has('right'), true);
    assert.equal(check(ghost(1024), [left, place('right', 'fortt1', 1024)]).has('right'), true);
    assert.equal(check(ghost(1024)).size, 0);
    assert.equal(first.diagnosticFor('left')?.key, 'PlacementObstructed');
    assert.equal(first.diagnosticFor('right'), undefined);
});

test('cable diagnostics see the current preview obstacle without leaking it into earlier solves', () => {
    const { invalid, preview } = session([span('wire', 'powerline', 0)]);
    const obstacle = (x: number) => place('preview', 'trencht3', x, -assets.trencht3!.model!.offsetZ);
    const blocked = preview(obstacle(200));
    const clear = preview(obstacle(4096));
    assert.equal(clear.diagnosticFor('wire'), undefined);
    assert.equal(blocked.diagnosticFor('wire')?.key, 'PlacementObstructed');
    assert.equal(invalid.diagnosticFor('wire'), undefined);
});

test('isolated container and foundation previews reuse distant geometry without rereading its components', () => {
    let reads = 0;
    const distant = Array.from({ length: 48 }, (_, i) => {
        const x = (i + 1) * 2048;
        const entity = i === 0 ? place('center', 'fortempt3', x)
            : i % 2 ? place(String(i), 'fortt1', x) : span(String(i), 'trenchconnectort3', x);
        return { ...entity, get components() { reads++; return entity.components; } };
    });
    const { preview } = session(distant);
    assert.ok(reads > 0);
    for (const id of ['resourcecontainer', deck]) {
        reads = 0;
        for (const x of [0, -32, -64]) assert.equal(preview(place('preview', id, x)).diagnosticFor('preview'), undefined);
        assert.equal(reads, 0, id);
    }
});

test('adding a distant foundation does not resample terrain under existing gates', () => {
    let distant = 0;
    const terrain = Object.assign(() => false, { terrainElevation(x: number) {
        if (x > 2048) distant++;
        return 0;
    } });
    const { preview } = session([place('gate', 'gatet1', 4096)], terrain);
    assert.ok(distant > 0);
    distant = 0;
    for (const x of [0, -32, -64]) preview(place('preview', deck, x));
    assert.equal(distant, 0);
});
