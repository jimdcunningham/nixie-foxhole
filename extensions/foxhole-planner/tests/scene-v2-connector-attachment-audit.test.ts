import { createFoxholeSceneV2SplineProductData } from '../src/scene-v2-connector-products.ts';
import { renderFoxholeSpatialConnector } from '../src/scene-v2-spatial-connectors.ts';
import { resolveFoxholeEntityAttachmentSockets } from '../src/scene-v2-attachment-sockets.ts';
import { parseNixieSpatialPlanV1 } from '@nixiejs/extension-sdk/scene-v2';
import assert from 'node:assert/strict';
import test from 'node:test';
import type { NixieComponentEntitySnapshotV1 as Entity } from '@nixiejs/extension-sdk/scene-v2';
import assets from '../src/scene-v2-assets-node.ts';
import { listFoxholeSceneV2Products } from '../src/scene-v2-products.ts';
import { resolveFoxholeSceneV2SplineAttachments } from '../src/scene-v2-attachments.ts';
import { resolveFoxholeSpatialSplineAttachments } from '../src/scene-v2-spatial-attachments.ts';
import type { FoxholeSceneV2SplineConnectorData } from '../src/scene-v2-spline-connectors.ts';

function product(key: string, id: string): Entity {
    const p = listFoxholeSceneV2Products({ contractVersion: 1, query: key, offset: 0, limit: 100 }).items
        .find(item => item.product.id === `asset.${key}`)!.product;
    return { entityId: id, revision: 1, components: [...p.components.map(c => ({ ...c, data: structuredClone(c.data), definitionAvailable: true })),
        { ownerId: 'nixie.core', componentId: 'transform', version: 1, definitionAvailable: true,
            data: { x: id === 'target' ? 30 : -20, y: 10, rotation: 0, scaleX: 1, scaleY: 1 } }] };
}
for (const key of ['powerline', 'facilitypipeunderground', 'facilitypipeoverhead', 'railtrackspline', 'railtracksplinebiarc',
    'smallrailtrackspline', 'smallrailtracksplinebiarc', 'cranerailtrackspline', 'facilityroad', 'wallsplinet2', 'sandbagfullspline', 'waterwallsplinet1']) {
    test(`${key} attachment resolves its edited endpoints in both scene presentations`, () => {
        const target = product(key, 'target'), moving = product('facilitypipe', 'moving');
        const geometry = target.components.find(c => c.componentId === 'spline-connector')!.data;
        Object.assign(geometry, { startX: 24, startY: -32, endX: 240, endY: -192 });
        for (const role of ['start', 'end'] as const) {
            const input = { ...moving.components.find(c => c.componentId === 'spline-connector')!.data,
                startAttachmentNodeId: target.entityId, startAttachmentSocketName: geometry[`${role}SocketName`] } as unknown as FoxholeSceneV2SplineConnectorData & Record<string, unknown>;
            const context = { contractVersion: 1 as const, entities: [target, moving] };
            const before = JSON.stringify(context);
            const planar = resolveFoxholeSceneV2SplineAttachments(moving, input, context, assets);
            const spatial = resolveFoxholeSpatialSplineAttachments(moving, input, context, assets);
            assert.deepEqual([planar.startX, planar.startY], [Number(geometry[`${role}X`]) + 50, geometry[`${role}Y`]], role);
            const z = assets[key]!.buildSockets?.find(socket => socket.name === geometry[`${role}SocketName`])?.z ?? 0;
            assert.deepEqual([spatial.startX, spatial.startY, spatial.startZ], [planar.startX, planar.startY, z], role);
            assert.deepEqual(spatial.endpointBindings.start?.point, [geometry[`${role}X`], geometry[`${role}Y`], z]);
            assert.equal(JSON.stringify(context), before);
        }
    });
}
test('legacy point connector targets resolve edited endpoints instead of the template', () => {
    const target = product('facilitypipe', 'target'), moving = product('facilitypipe', 'moving');
    const index = target.components.findIndex(c => c.componentId === 'spline-connector');
    target.components[index] = { ownerId: 'nixie.foxhole-planner', componentId: 'connector', version: 1, definitionAvailable: true,
        data: { foxholeKey: 'facilitypipe', points: [24, -32, 100, -50, 240, -192], startSocketName: 'BackSocket', endSocketName: 'FrontSocket' } };
    const input = { ...moving.components.find(c => c.componentId === 'spline-connector')!.data,
        startAttachmentNodeId: target.entityId, startAttachmentSocketName: 'FrontSocket' } as unknown as FoxholeSceneV2SplineConnectorData & Record<string, unknown>;
    const context = { contractVersion: 1 as const, entities: [target, moving] };
    const planar = resolveFoxholeSceneV2SplineAttachments(moving, input, context, assets);
    assert.deepEqual([planar.startX, planar.startY], [290, -192]);
});

test('catalog spline paths and exposed sockets preserve both endpoint elevations in either direction', () => {
    for (const [key, asset] of Object.entries(assets)) {
        if (!asset.connector?.spline || asset.isDestroyed || asset.isBreached) continue;
        const template = createFoxholeSceneV2SplineProductData(key, asset.connector);
        for (const rise of [-12, 12]) {
            const data = { ...template, startZ: 16, endZ: 16 + rise,
                endX: (Number(template.minLength) + Number(template.maxLength)) / 2 };
            const entity: Entity = { entityId: key, revision: 1, components: [{ ownerId: 'nixie.foxhole-planner',
                componentId: 'spline-connector', version: 1, definitionAvailable: true, data }] };
            const spline = data as unknown as FoxholeSceneV2SplineConnectorData;
            const nodes = parseNixieSpatialPlanV1(renderFoxholeSpatialConnector(entity, spline, asset)!).nodes;
            const sockets = resolveFoxholeEntityAttachmentSockets(entity, asset, spline);
            for (const role of ['start', 'end'] as const) {
                const x = role === 'start' ? 0 : data.endX;
                const z = role === 'start' ? data.startZ : data.endZ;
                const label = key + ' ' + role;
                const matches = (p: readonly number[]) => Math.hypot(p[0]! - x, p[1]!, p[2]! - z) < 1e-5;
                assert.ok(nodes.some(node => 'points' in node && (matches(node.points.slice(0, 3))
                    || matches(node.points.slice(-3)))), label + ' path');
                // Dragon's Teeth publishes markers with zero masks and no attachment endpoints.
                const connectable = asset.buildSockets?.some(socket => socket.socketTags?.some(tag => tag.mask || tag.category));
                if (connectable || sockets.length) {
                    assert.ok(sockets.some(socket => matches([socket.x, socket.y, socket.z!])), label + ' socket');
                }
            }
        }
    }
});
