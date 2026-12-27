import assert from 'node:assert/strict';
import test from 'node:test';
import type { NixieComponentEntitySnapshotV1 as Entity } from '@nixiejs/extension-sdk/scene-v2';
import { listFoxholeSceneV2Products } from '../src/scene-v2-products.ts';
import assets from '../src/scene-v2-assets-node.ts';
import { createFoxholeSpatialProjection } from '../src/scene-v2-spatial-transforms.ts';
import { resolveFoxholeSceneV2SplineAttachments } from '../src/scene-v2-attachments.ts';
import { resolveFoxholeSpatialSplineAttachments } from '../src/scene-v2-spatial-attachments.ts';
import { renderFoxholeConnectorSocketOverlays, renderFoxholeConnectorSpatialMarkers, resolveFoxholeConnectorDisplaySockets } from '../src/scene-v2-connector-socket-overlays.ts';
import type { FoxholeSceneV2SplineConnectorData } from '../src/scene-v2-spline-connectors.ts';

function connector(id: string, x: number, y: number, key = 'facilitypipe'): Entity {
    const template = listFoxholeSceneV2Products({ contractVersion: 1, query: key, offset: 0, limit: 100 })
        .items.find(item => item.product.id === 'asset.' + key)!.product;
    return { entityId: id, revision: 1, components: [...template.components.map(component => ({ ...component,
        definitionAvailable: true, data: structuredClone(component.data) })), { ownerId: 'nixie.core',
        componentId: 'transform', version: 1, definitionAvailable: true, data: { x, y, rotation: 0, scaleX: 1, scaleY: 1 } }] };
}
const spline = (entity: Entity) => entity.components.find(component => component.componentId === 'spline-connector')!.data;
const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`);

test('pipe connector labels use friendly text in both render paths and raw IDs in All Sockets', () => {
    const data = spline(connector('labels', 0, 0)) as unknown as FoxholeSceneV2SplineConnectorData;
    const asset = assets.facilitypipe!;
    for (const all of [false, true]) {
        const settings = { 'foxhole.debug.structure.pipeSockets': true, 'foxhole.debug.structure.socketLabels': true,
            'foxhole.debug.structure.allSockets': all };
        const expected = all ? 'BackSocket' : 'Pipe Connection';
        assert.equal(renderFoxholeConnectorSpatialMarkers(data, asset, [], settings)[0]?.label, expected);
        const root = renderFoxholeConnectorSocketOverlays(data, asset, [], settings)[0]!;
        assert.ok(root.kind === 'group');
        const first = root.children[0]!;
        assert.ok(first.kind === 'group');
        assert.ok(first.children.some(node => node.kind === 'text' && (node.text === expected || all && node.text.endsWith(' — ' + expected))));
    }
});

for (const name of ['BackSocket', 'FrontSocket', 'LeftSocket', 'RightSocket']) {
    test(`attached pipe follows the reshaped target's ${name} in 2D and spatial views`, () => {
        const target = connector('target', -96, -16), moving = connector('moving', 200, -88);
        Object.assign(spline(target), { startX: 0, startY: 0, startRotation: 0,
            endX: 240, endY: -192, endRotation: Math.PI, curveT: 0 });
        if (name === 'BackSocket') Object.assign(spline(target), { startX: 24, startY: -32, startRotation: 0.25 });
        const displayed = resolveFoxholeConnectorDisplaySockets(spline(target) as unknown as FoxholeSceneV2SplineConnectorData, assets.facilitypipe!)
            .find(socket => socket.socket.name === name)!;
        assert.ok(displayed);
        Object.assign(spline(moving), { startX: displayed.x - 296, startY: displayed.y + 72,
            startAttachmentNodeId: target.entityId, startAttachmentSocketName: name });
        moving.components.push({ ownerId: 'nixie.core', componentId: 'spatial-transform', version: 1,
            definitionAvailable: true, data: { elevation: 49.18272018432617 } });
        const context = { contractVersion: 1 as const, entities: [target, moving] };
        const saved = JSON.stringify(context);
        const data = spline(moving) as unknown as FoxholeSceneV2SplineConnectorData & Record<string, unknown>;
        const planar = resolveFoxholeSceneV2SplineAttachments(moving, data, context, assets);
        close(planar.startX, data.startX); close(planar.startY, data.startY);
        close(Math.sin(planar.startRotation - displayed.rotation), 0);
        const spatial = resolveFoxholeSpatialSplineAttachments(moving, data, context, assets);
        close(spatial.startX, data.startX); close(spatial.startY, data.startY);
        close(spatial.startZ, -49.18272018432617);
        assert.deepEqual(spatial.endpointBindings.start, { entityId: target.entityId, point: [displayed.x, displayed.y, 0] });
        assert.equal(JSON.stringify(context), saved, 'rendering never rewrites saved connector state');
    });
}

test('editing a connected target path refreshes the attachment without moving the source entity', () => {
    const target = connector('target', 40, 60), moving = connector('moving', 100, 200);
    Object.assign(spline(target), { endX: 240, endY: -192 });
    const data = spline(moving) as unknown as FoxholeSceneV2SplineConnectorData & Record<string, unknown>;
    Object.assign(data, { endAttachmentNodeId: target.entityId, endAttachmentSocketName: 'FrontSocket' });
    const context = { contractVersion: 1 as const, entities: [target, moving] };
    const before = resolveFoxholeSpatialSplineAttachments(moving, data, context, assets);
    close(before.endX, 180); close(before.endY, -332);
    Object.assign(spline(target), { endX: 300, endY: -100 });
    const after = resolveFoxholeSpatialSplineAttachments(moving, data, context, assets);
    close(after.endX, 240); close(after.endY, -240);
    assert.deepEqual(moving.components.find(component => component.componentId === 'transform')!.data,
        { x: 100, y: 200, rotation: 0, scaleX: 1, scaleY: 1 });
});

test('deformed endpoint bindings retain XYZ through rotated, scaled and tilted entity transforms', () => {
    const target = connector('target', -96, -16), moving = connector('moving', 200, -88);
    Object.assign(spline(target), { endX: 240, endY: -192 });
    Object.assign(target.components.find(component => component.componentId === 'transform')!.data,
        { rotation: 0.6, scaleX: 1.5, scaleY: 0.75 });
    Object.assign(moving.components.find(component => component.componentId === 'transform')!.data,
        { rotation: -0.3, scaleX: 0.8, scaleY: 2 });
    target.components.push({ ownerId: 'nixie.core', componentId: 'spatial-transform', version: 1,
        definitionAvailable: true, data: { elevation: 100, rotationX: 0.2, rotationY: -0.15, scaleZ: 1.3 } });
    moving.components.push({ ownerId: 'nixie.core', componentId: 'spatial-transform', version: 1,
        definitionAvailable: true, data: { elevation: 49, scaleZ: 2 } });
    const data = spline(moving) as unknown as FoxholeSceneV2SplineConnectorData;
    Object.assign(data, { startAttachmentNodeId: target.entityId, startAttachmentSocketName: 'FrontSocket_GEN_VARIABLE' });
    const context = { contractVersion: 1 as const, entities: [target, moving] };
    const projection = createFoxholeSpatialProjection(context.entities);
    const expected = projection.toLocal(moving, projection.toWorld(target, [240, -192, 0]));
    const actual = resolveFoxholeSpatialSplineAttachments(moving, data, context, assets);
    [actual.startX, actual.startY, actual.startZ].forEach((value, axis) => close(value, expected[axis]!));
    assert.deepEqual(actual.endpointBindings.start?.point, [240, -192, 0]);
});

test('attached spline ends face into the next span in both projections', () => {
    for (const key of ['barbedwirespline', 'barbedwirewallspline', 'sandbaghalfspline', 'sandbagfullspline',
        'facilityroad', 'facilitypipe', 'facilitypipeoverhead', 'facilitypipeunderground']) {
        const moving = connector('moving', 0, 0, key), target = connector('target', 160, 0, key);
        const data = spline(moving) as unknown as FoxholeSceneV2SplineConnectorData;
        Object.assign(spline(target), { startX: 0, startY: 0, startRotation: 0, endX: 160, endY: 0 });
        Object.assign(data, { startX: 0, startY: 0, startRotation: 0, endX: 150, endY: 0, endRotation: 0.4,
            endAttachmentNodeId: target.entityId, endAttachmentSocketName: 'BackSocket' });
        const context = { contractVersion: 1 as const, entities: [target, moving] };
        const saved = structuredClone(data);
        for (const resolved of [resolveFoxholeSceneV2SplineAttachments(moving, data, context, assets),
            resolveFoxholeSpatialSplineAttachments(moving, data, context, assets)]) {
            close(resolved.endX, 160);
            close(resolved.endY, 0);
            const socketFacing = key === 'facilitypipe' || key === 'facilitypipeoverhead';
            assert.ok(Math.abs(Math.cos(resolved.endRotation) - (socketFacing ? -1 : 1)) < 1e-8, key);
            const front = resolveFoxholeConnectorDisplaySockets(resolved, assets[key]!).find(s => s.endpoint === 'end')!;
            close(Math.cos(front.rotation), 1);
        }
        assert.deepEqual(data, saved);
    }
});
