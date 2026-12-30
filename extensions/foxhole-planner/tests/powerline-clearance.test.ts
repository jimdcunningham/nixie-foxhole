import assert from 'node:assert/strict';
import test from 'node:test';
import type { NixieComponentEntitySnapshotV1 as Entity } from '@nixiejs/extension-sdk/scene-v2';
import { findFoxholePowerlineObstructions } from '../src/powerline-clearance.ts';
import { assets } from '../build/catalog-node.ts';
import { renderFoxholeSceneV2Entity } from '../src/scene-v2-renderers.ts';
import { FOXHOLE_POWERLINE_INVALID_COLOR } from '../src/powerline-stroke.ts';
import { FOXHOLE_SPATIAL_INVALID_COLOR } from '../src/scene-v2-tint.ts';
import { collectFoxholeInvalidPlacements, createFoxholePlacementSnapshotCache } from '../src/structure-placement.ts';
import type { FoxholeSceneV2AssetMetadata } from '../src/scene-v2-asset-metadata.ts';
import type { FoxholeSceneV2SplineConnectorData } from '../src/scene-v2-spline-connectors.ts';

const transform = (x = 0, y = 0, rotation = 0) => ({ ownerId: 'nixie.core', componentId: 'transform', version: 1,
    definitionAvailable: true, data: { x, y, rotation, scaleX: 1, scaleY: 1 } });
const structure = (entityId: string, x: number, y: number, rotation = 0, assetId = 'building'): Entity => ({ entityId, revision: 1, components: [
    { ownerId: 'nixie.foxhole-planner', componentId: 'asset', version: 1, definitionAvailable: true, data: { assetId } },
    transform(x, y, rotation),
] });
const cable: Entity = { entityId: 'cable', revision: 1, components: [transform()] };
const data = { foxholeKey: 'powerline', startX: 0, startY: 0, startRotation: 0,
    endX: 100, endY: 0, endRotation: 0, minLength: 3.2, maxLength: 800, minRadius: 16, maxRadius: 800,
    maxBuffer: 3.2, curveT: 0, blueprint: false } satisfies FoxholeSceneV2SplineConnectorData;
const metadata: Record<string, FoxholeSceneV2AssetMetadata> = {
    building: { footprintPolygons: [{ shape: [-1, -1, 1, -1, 1, 1, -1, 1] }] } as FoxholeSceneV2AssetMetadata,
};

test('power-line clearance uses the authored footprint and ten-centimetre connector buffer', () => {
    const touching = structure('touching', 50, 35.1);
    const clear = structure('clear', 50, 35.3);
    const context = { contractVersion: 1 as const, entities: [cable, touching, clear] };
    assert.deepEqual(findFoxholePowerlineObstructions(cable, data, context, metadata), ['touching']);
    const subject = { ...cable, components: [...cable.components, { ownerId: 'nixie.foxhole-planner',
        componentId: 'spline-connector', version: 1, definitionAvailable: true, data: { ...data } }] };
    const diagnostic = (other: Entity) => collectFoxholeInvalidPlacements([subject, other],
        new Map(Object.entries(metadata))).diagnosticFor('cable');
    assert.equal(diagnostic(touching)?.key, 'PlacementObstructed');
    assert.equal(diagnostic(clear), undefined);
});

test('power-line clearance exempts only its explicitly attached building hosts', () => {
    const host = structure('host', 50, 0, Math.PI / 4);
    const context = { contractVersion: 1 as const, entities: [cable, host] };
    assert.deepEqual(findFoxholePowerlineObstructions(cable, data, context, metadata), ['host']);
    assert.deepEqual(findFoxholePowerlineObstructions(cable, { ...data, startAttachmentNodeId: host.entityId }, context, metadata), []);
});

test('power lines clear low structures and still collide at the sagging midpoint', () => {
    const obstacle = structure('building', 200, 0);
    const context = { contractVersion: 1 as const, entities: [cable, obstacle] };
    const catalog = { building: { ...metadata.building, model: { height: 40, offsetZ: 20,
        width: 64, depth: 64, offsetX: 0, offsetY: 0 } } as FoxholeSceneV2AssetMetadata };
    const hits = (startZ: number, endZ: number) => findFoxholePowerlineObstructions(cable,
        { ...data, startZ, endZ, endX: 400 }, context, catalog);
    assert.deepEqual(hits(60, 60), []);
    assert.deepEqual(hits(59, 59), ['building']);
    assert.deepEqual(hits(15, 140), []); // Low only before it reaches the footprint.
    assert.deepEqual(hits(140, 15), []);
    assert.deepEqual(hits(-10, -10), []);
});

test('resolved power socket elevations clear the generated trench and foundation models', () => {
    const catalog = new Map(Object.entries(assets));
    const wire = { ...data, endX: 600, startZ: 0, endZ: 0, startAttachmentNodeId: 'a', endAttachmentNodeId: 'b',
        startAttachmentSocketName: 'PowerSocket', endAttachmentSocketName: 'PowerSocket' };
    const subject = { ...cable, components: [...cable.components, { ownerId: 'nixie.foxhole-planner',
        componentId: 'spline-connector', version: 1, definitionAvailable: true, data: wire }] };
    const poles = [structure('a', 0, 0, 0, 'powerpole'), structure('b', 600, 0, 0, 'powerpole')];
    const socket = assets.powerpole!.buildSockets.find(s => s.name === 'PowerSocket')!;
    for (const key of ['trencht3', 'trenchempt3', 'foundation01t3']) {
        const model = assets[key]!.model!;
        for (const blocked of [false, true]) {
            const middle = structure('middle', 300 + socket.x, socket.y, 0, key);
            const elevation = blocked ? socket.z! - 600 * 0.04 - model.offsetZ : 0;
            const obstacle = { ...middle, components: [...middle.components, { ownerId: 'nixie.core', componentId: 'spatial-transform',
                version: 1, definitionAvailable: true, data: { elevation, rotationX: 0, rotationY: 0, scaleZ: 1 } }] };
            const entities = [subject, ...poles, obstacle];
            assert.equal(collectFoxholeInvalidPlacements(entities, catalog).diagnosticFor('cable')?.key,
                blocked ? 'PlacementObstructed' : undefined, key);
            const plan = renderFoxholeSceneV2Entity(subject, { contractVersion: 1, entities });
            const path = plan.root.children.find(node => node.kind === 'graphics');
            const tube = plan.spatial?.nodes[0];
            assert.ok(path?.kind === 'graphics' && tube?.kind === 'tube');
            assert.equal(path.commands.find(command => command.op === 'stroke')?.color === FOXHOLE_POWERLINE_INVALID_COLOR, blocked, key);
            assert.equal(tube.color === FOXHOLE_SPATIAL_INVALID_COLOR, blocked, key);
        }
    }
});

test('incremental cable clearance preserves helper footprints, rotation and clearance boundaries', () => {
    const asset = { ...metadata.building!, footprintPolygons: [
        { shape: [-1, -1, 1, -1, 1, 1, -1, 1], source: 'helper' as const, bCheckForObstructions: false },
    ] };
    const catalog = new Map([['building', asset]]);
    const subject = { ...cable, components: [...cable.components, { ownerId: 'nixie.foxhole-planner',
        componentId: 'spline-connector', version: 1, definitionAvailable: true, data: { ...data } }] };
    const prepare = createFoxholePlacementSnapshotCache();
    const entities = [subject, structure('moving', 50, 1000)];
    const invalid = collectFoxholeInvalidPlacements(entities, catalog, undefined, undefined, prepare);
    assert.equal(invalid.diagnosticFor('cable'), undefined);
    for (const [y, angle] of [[35.2, 0], [35.2 + 1e-8, 0], [35.3, 0], [40, Math.PI / 4], [1000, 0]]) {
        const next = [subject, structure('moving', 50, y, angle)];
        const expected = findFoxholePowerlineObstructions(subject, data, { contractVersion: 1, entities: next }, { building: asset });
        const increment = collectFoxholeInvalidPlacements(next, catalog, undefined, undefined, prepare, undefined, { entities, invalid });
        assert.equal(increment.diagnosticFor('cable')?.key, expected.length ? 'PlacementObstructed' : undefined);
    }
});
