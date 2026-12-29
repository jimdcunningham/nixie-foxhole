import { listFoxholeSceneV2Products } from '../src/scene-v2-products.ts';
import { parseNixieComponentProductV1 } from '@nixiejs/extension-sdk';
import { splineJunctionAnchors } from '../src/scene-v2-attachment-sockets.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { parseNixieExtensionRenderPlanV1, SPLINE_PATH_INVALID_TINT } from '@nixiejs/extension-sdk/scene-v2';
import { FOXHOLE_SPATIAL_INVALID_COLOR } from '../src/scene-v2-tint.ts';
import type { NixieComponentEntitySnapshotV1 } from '@nixiejs/extension-sdk/scene-v2';
import { collectFoxholeInvalidPlacements } from '../src/structure-placement.ts';
import assets from '#foxhole-scene-v2-assets';
import { finalizeFoxholeSceneV2Transform } from '../src/scene-v2-transform-finalizer.ts';
import { isFoxholePowerSocketConnectionAvailable } from '../src/power-socket-capacity.ts';
import { withFoxholeSceneV2TransformProposal } from '../src/scene-v2-core-transforms.ts';
import { createFoxholeSpatialProjection } from '../src/scene-v2-spatial-transforms.ts';
import { renderFoxholeSceneV2Entity } from '../src/scene-v2-renderers.ts';
import { resolveFoxholeSceneV2SplineAttachments } from '../src/scene-v2-attachments.ts';
import { resolveFoxholeSpatialSplineAttachments } from '../src/scene-v2-spatial-attachments.ts';
import type { FoxholeSceneV2SplineConnectorData } from '../src/scene-v2-spline-connectors.ts';
import { createFoxholeSceneV2SplineProductData } from '../src/scene-v2-connector-products.ts';
import { isFoxholeSplineConnectorInvalid } from '../src/scene-v2-spline-connectors.ts';
import { sampleFoxholeSceneV2Connector } from '../src/scene-v2-connector-path.ts';
import { FOXHOLE_HEIGHT_RENDER_LANES, FOXHOLE_RAIL_SWITCH_RENDER_LANE } from '../src/render-lanes.ts';

test('power capacity counts endpoint records rather than distinct connector IDs and allows an endpoint to retain its slot', () => {
    const connections = ['line-a', 'line-b'].flatMap(connectorNodeId => ['BackSocket', 'FrontSocket'].map(connectorSocketName => ({
        connectorNodeId, connectorSocketName, attachment: { nodeId: 'switch', socketName: 'PowerSocket' },
    })));
    const options = { targetNodeId: 'switch', targetSocketName: 'PowerSocket', maxConnections: 4, connections,
        movingConnectorNodeId: 'new-line', movingConnectorSocketName: 'BackSocket' };
    assert.equal(isFoxholePowerSocketConnectionAvailable(options), false);
    assert.equal(isFoxholePowerSocketConnectionAvailable({ ...options, movingConnectorNodeId: 'line-a' }), true);
});

function pipe(id: string, startX: number): NixieComponentEntitySnapshotV1 {
    const entity = structure(id, 0);
    entity.components.splice(1, 2, { ownerId: 'nixie.foxhole-planner', componentId: 'spline-connector', version: 1, definitionAvailable: true,
        data: { foxholeKey: 'facilitypipe', startX, startY: 0, startRotation: 0, endX: 300, endY: 0, endRotation: Math.PI,
            startSocketName: 'BackSocket', endSocketName: 'FrontSocket', minLength: 48, maxLength: 1000, minRadius: 24, maxRadius: 24, maxBuffer: 0, curveT: 0, blueprint: false } });
    return entity;
}

test('a connector cannot create a new snap to another member of the moving group', () => {
    const moving = pipe('pipe', 95);
    const target = structure('target', 100);
    target.components[1]!.data.assetId = 'facilitypipe';
    const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: moving.entityId,
        movingEntityIds: ['pipe', 'target'], interaction: 'placement',
        transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }, context: { contractVersion: 1, entities: [moving, target] } });
    assert.equal(result.transaction?.operations.some(operation => operation.entityId === target.entityId) ?? false, false);
    assert.equal(result.transaction?.operations.some(operation => operation.op === 'patch' && operation.entityId === moving.entityId
        && operation.set?.startAttachmentNodeId === target.entityId) ?? false, false);
});

test('joining curved rail ends keeps the snapped headings in either drawing direction', () => {
    for (const reverse of [false, true]) {
        const lower = pipe('lower', 250), upper = pipe('upper', 750), join = pipe('join', 0);
        const foxholeKey = 'railtrackspline';
        Object.assign(lower.components[1]!.data, { foxholeKey, startY: 500, startRotation: 2 * Math.atan2(-500, -250) + Math.PI / 2,
            endX: 0, endY: 0, endRotation: -Math.PI / 2 });
        Object.assign(upper.components[1]!.data, { foxholeKey, startY: -600, endX: 1230, endY: -300, endRotation: Math.PI / 4 });
        const points = [{ x: 0, y: 0 }, { x: 750, y: -600 }];
        const [start, end] = reverse ? [points[1]!, points[0]!] : [points[0]!, points[1]!];
        const [startRail, endRail] = reverse ? [upper, lower] : [lower, upper];
        const joinData = join.components[1]!.data;
        Object.assign(joinData, { foxholeKey, startX: start.x, startY: start.y, endX: end.x, endY: end.y,
            endRotation: 0, curveT: 1, maxLength: 2048 });
        const context = { contractVersion: 1 as const, entities: [join, lower, upper] };
        const connect = (role: 'start' | 'end', point: typeof start, target: typeof join) => {
            const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: join.entityId, interaction: 'placement',
                transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }, context,
                geometryGesture: { phase: 'commit', handleId: role, snappingEnabled: true, worldPoint: point, hoveredEntityIds: [target.entityId] } });
            const patch = result.transaction?.operations.find(operation => operation.entityId === join.entityId && operation.componentId === 'spline-connector');
            assert.ok(patch?.op === 'patch');
            Object.assign(joinData, patch.set);
            assert.equal(joinData[`${role}AttachmentNodeId`], target.entityId);
            const reciprocal = result.transaction?.operations.find(operation => operation.entityId === target.entityId && operation.componentId === 'socket-attachments');
            assert.ok(reciprocal?.op === 'add');
            target.components.push({ ownerId: 'nixie.foxhole-planner', componentId: reciprocal.componentId, version: 1,
                definitionAvailable: true, data: reciprocal.data });
        };
        connect('start', start, startRail);
        Object.assign(joinData, { endX: end.x, endY: end.y });
        connect('end', end, endRail);
        const spline = joinData as unknown as FoxholeSceneV2SplineConnectorData;
        const expectedEnd = reverse ? Math.PI / 2 : 0;
        for (const resolved of [resolveFoxholeSceneV2SplineAttachments(join, spline, context, assets),
            resolveFoxholeSpatialSplineAttachments(join, spline, context, assets)]) {
            assert.ok(Math.cos(resolved.endRotation - expectedEnd) > 0.999999);
        }
        for (const entity of context.entities) {
            assert.doesNotThrow(() => parseNixieExtensionRenderPlanV1(renderFoxholeSceneV2Entity(entity, context)));
        }
    }
});

test('Biarc gestures clamp handle distance and preview radius violations', () => {
    const branch = pipe('biarc', 0);
    const sweep = 145 * Math.PI / 180;
    const point = (radius: number) => ({ x: 64 * radius * Math.sin(sweep), y: 64 * radius * (1 - Math.cos(sweep)) });
    const valid = point(5);
    const key = 'smallrailtracksplinebiarc';
    Object.assign(branch.components[1]!.data, createFoxholeSceneV2SplineProductData(key, assets[key]!.connector!),
        { endX: valid.x, endY: valid.y, endRotation: 0 });
    const finalize = (phase: 'preview' | 'commit', worldPoint: { x: number; y: number }, handleId = 'end',
        interaction: 'placement' | 'planar-translation' = 'placement') => finalizeFoxholeSceneV2Transform({
        contractVersion: 1, entityId: branch.entityId, interaction,
        transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        context: { contractVersion: 1, entities: [branch] },
        geometryGesture: { phase, handleId, snappingEnabled: false, hoveredEntityIds: [], worldPoint },
    });
    for (const interaction of ['placement', 'planar-translation'] as const) {
        for (const [requested, expected] of [
            [{ x: 1, y: 0 }, { x: 160, y: 0 }],
            [{ x: -5000, y: 0 }, { x: 160, y: 0 }],
            [{ x: -5000, y: 640 }, { x: 0, y: 640 }],
            [{ x: 0, y: 640 }, { x: 0, y: 640 }],
        ] as const) {
            const preview = finalize('preview', requested, 'end', interaction).transaction?.operations;
            const commit = finalize('commit', requested, 'end', interaction).transaction?.operations;
            assert.deepEqual(commit, preview);
            const patch = commit?.find(operation => operation.op === 'patch');
            const data = { ...branch.components[1]!.data, ...patch?.set } as unknown as FoxholeSceneV2SplineConnectorData;
            assert.equal(isFoxholeSplineConnectorInvalid(data, assets[data.foxholeKey]), false);
            assert.deepEqual({ x: data.endX, y: data.endY }, expected);
        }
        const requested = point(9);
        const farPreview = finalize('preview', requested, 'end', interaction).transaction?.operations;
        assert.deepEqual(finalize('commit', requested, 'end', interaction).transaction?.operations, farPreview);
        const far = farPreview?.find(operation => operation.op === 'patch')?.set;
        assert.ok(Math.abs(Math.hypot(Number(far?.endX), Number(far?.endY)) - Number(branch.components[1]!.data.maxLength)) < 1e-6);
        assert.ok(Math.abs(Math.atan2(Number(far?.endY), Number(far?.endX)) - Math.atan2(requested.y, requested.x)) < 1e-9);
        for (const [requested, expected] of [[point(4.1), point(4.1)], [{ x: -10, y: 200 }, { x: 0, y: 200 }]] as const) {
            const preview = finalize('preview', requested, 'end', interaction).transaction?.operations;
            const patch = preview?.find(operation => operation.op === 'patch');
            assert.ok(patch);
            const data = { ...branch.components[1]!.data, ...patch.set };
            assert.deepEqual({ x: data.endX, y: data.endY }, expected);
            assert.deepEqual(finalize('commit', requested, 'end', interaction).transaction?.operations, preview);
            const entity = { ...branch, components: [branch.components[0]!, { ...branch.components[1]!, data }] };
            const plan = parseNixieExtensionRenderPlanV1(renderFoxholeSceneV2Entity(entity));
            assert.ok(plan.root.kind === 'group' && plan.root.children.some(node => node.id === 'spline-connector-invalid-sleepers'));
            assert.deepEqual(plan.spatial?.nodes.map(node => node.id), ['rail-sleepers']);
        }
    }
    const rotate = (phase: 'preview' | 'commit') =>
        finalize(phase, { x: -30, y: 0 }, 'start-rotation', 'planar-translation').transaction?.operations;
    const preview = rotate('preview');
    assert.deepEqual(rotate('commit'), preview);
    const angle = Number(preview?.find(operation => operation.op === 'patch')?.set?.startRotation);
    assert.ok(Math.abs(valid.x * Math.cos(angle) + valid.y * Math.sin(angle)) < 1e-6);
});

test('rail U bends clamp both handles at the forward boundary and keep their requested side', () => {
    for (const key of ['smallrailtrackspline', 'smallrailtracksplinebiarc', 'smallrailtracksplinefoundation',
        'railtrackspline', 'railtracksplinebiarc', 'railtracksplinefoundation', 'railtracksplinetown']) {
        const rail = pipe(key, 0);
        const template = createFoxholeSceneV2SplineProductData(key, assets[key]!.connector!);
        const diameter = 2 * Number(template.minRadius);
        const heading = Math.PI / 3;
        const u = { x: Math.cos(heading), y: Math.sin(heading) };
        const point = (forward: number, side: number) => ({ x: forward * u.x - side * u.y, y: forward * u.y + side * u.x });
        for (const turn of [Math.PI - 0.01, Math.PI, Math.PI + 0.01]) {
            for (const side of [-1, 1]) {
                for (const handleId of ['start', 'end'] as const) {
                    const sign = handleId === 'end' ? 1 : -1;
                    const existing = point(40 * sign, (diameter + 40) * side * sign);
                    const saved = { ...template, startRotation: heading, endRotation: heading + turn, endX: 0,
                        [handleId + 'X']: existing.x, [handleId + 'Y']: existing.y };
                    rail.components[1]!.data = saved;
                    const finalize = (phase: 'preview' | 'commit') => finalizeFoxholeSceneV2Transform({
                        contractVersion: 1, entityId: rail.entityId, interaction: 'planar-translation',
                        transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
                        context: { contractVersion: 1, entities: [rail] },
                        geometryGesture: { phase, handleId, snappingEnabled: false, hoveredEntityIds: [],
                            worldPoint: point(-12 * sign, (diameter + 40) * side * sign) },
                    });
                    const preview = finalize('preview').transaction?.operations;
                    const patch = preview?.find(operation => operation.op === 'patch');
                    assert.ok(patch);
                    const data = { ...saved, ...patch.set } as unknown as FoxholeSceneV2SplineConnectorData;
                    const dx = data.endX - data.startX, dy = data.endY - data.startY;
                    assert.ok(Math.abs(dx * u.x + dy * u.y) < 1e-6);
                    assert.ok(Math.abs((dy * u.x - dx * u.y) * side - (diameter + 40)) < 1e-6);
                    assert.equal(isFoxholeSplineConnectorInvalid(data, assets[key]), false, key);
                    assert.deepEqual(finalize('commit').transaction?.operations, preview);
                }
            }
        }
    }
});

test('free rail endpoints snap exactly straight only when the cursor and headings are aligned', () => {
    const heading = Math.PI / 4;
    const axis = { x: Math.cos(heading), y: Math.sin(heading) };
    const point = (side: number) => ({ x: 400 * axis.x - side * axis.y, y: 400 * axis.y + side * axis.x });
    for (const foxholeKey of ['smallrailtrackspline', 'smallrailtracksplinebiarc', 'smallrailtracksplinefoundation',
        'railtrackspline', 'railtracksplinebiarc', 'railtracksplinefoundation', 'railtracksplinetown']) {
        const rail = pipe(foxholeKey, 0);
        const data = rail.components[1]!.data;
        Object.assign(data, createFoxholeSceneV2SplineProductData(foxholeKey, assets[foxholeKey]!.connector!),
            { startRotation: heading, endRotation: heading + 0.01 });
        const finalize = (phase: 'preview' | 'commit', worldPoint: { x: number; y: number }, snappingEnabled = true) => {
            const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: rail.entityId, interaction: 'placement',
                transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
                context: { contractVersion: 1, entities: [rail] },
                geometryGesture: { phase, handleId: 'end', worldPoint, snappingEnabled, hoveredEntityIds: [] } });
            const patch = result.transaction?.operations.find(operation => operation.op === 'patch');
            return { ...data, ...patch?.set };
        };
        const snapped = finalize('preview', point(4));
        assert.deepEqual(finalize('commit', point(4)), snapped);
        assert.ok(Math.hypot(Number(snapped.endX) - point(0).x, Number(snapped.endY) - point(0).y) < 1e-9);
        if (data.railPathMode === 'biarc') assert.equal(snapped.endRotation, heading);
        for (const [side, snapping] of [[8, true], [4, false]] as const) {
            const free = finalize('preview', point(side), snapping);
            assert.ok(Math.hypot(Number(free.endX) - point(side).x, Number(free.endY) - point(side).y) < 1e-9);
        }
    }
});

test('crane rail clamps the distance between its handles using its catalog limits', () => {
    const key = 'cranerailtrackspline', asset = assets[key]!;
    const rail = pipe(key, 0);
    const template = createFoxholeSceneV2SplineProductData(key, asset.connector!);
    Object.assign(rail.components[1]!.data, template);
    for (const [distance, expected] of [[1, Number(template.minLength)], [1500, Number(template.maxLength)]] as const) {
        const worldPoint = { x: 0, y: distance };
        const finalize = (phase: 'preview' | 'commit') => finalizeFoxholeSceneV2Transform({
            contractVersion: 1, entityId: rail.entityId, interaction: 'placement',
            transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
            context: { contractVersion: 1, entities: [rail] },
            geometryGesture: { phase, handleId: 'end', worldPoint, snappingEnabled: true, hoveredEntityIds: [] },
        }).transaction?.operations;
        const commit = finalize('commit');
        assert.deepEqual(commit, finalize('preview'));
        const patch = commit?.find(operation => operation.op === 'patch');
        const data = { ...template, ...patch?.set } as unknown as FoxholeSceneV2SplineConnectorData;
        assert.deepEqual(sampleFoxholeSceneV2Connector(data, asset).points,
            [{ x: 0, y: 0 }, { x: 0, y: expected }]);
    }
});

test('curved pipes and walls clamp handle distance in preview and commit', () => {
    for (const key of ['facilitypipe', 'barbedwirewallspline']) {
        const asset = assets[key]!;
        const branch = pipe(key, 0);
        const template = createFoxholeSceneV2SplineProductData(key, asset.connector!);
        Object.assign(branch.components[1]!.data, template);
        const limit = Number(template.maxLength);
        const worldPoint = { x: limit * 0.76, y: limit * 0.64 };
        const requested = { ...template, endX: worldPoint.x, endY: worldPoint.y } as unknown as FoxholeSceneV2SplineConnectorData;
        assert.ok(Math.hypot(worldPoint.x, worldPoint.y) < limit);
        assert.ok(sampleFoxholeSceneV2Connector(requested, asset).totalLength > limit, key);
        const finalize = (phase: 'preview' | 'commit', pointer: typeof worldPoint) => finalizeFoxholeSceneV2Transform({
            contractVersion: 1, entityId: branch.entityId, interaction: 'placement',
            transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
            context: { contractVersion: 1, entities: [branch] },
            geometryGesture: { phase, handleId: 'end', snappingEnabled: false, hoveredEntityIds: [], worldPoint: pointer },
        }).transaction?.operations;
        for (const scale of [1, 1.2]) {
            const pointer = { x: worldPoint.x * scale, y: worldPoint.y * scale };
            const committed = finalize('commit', pointer);
            assert.deepEqual(committed, finalize('preview', pointer));
            const patch = committed?.find(operation => operation.op === 'patch');
            const data = { ...template, ...patch?.set } as unknown as FoxholeSceneV2SplineConnectorData;
            assert.equal(isFoxholeSplineConnectorInvalid(data, asset), false);
            const chord = Math.hypot(pointer.x, pointer.y);
            const ratio = Math.min(1, limit / chord);
            assert.ok(Math.hypot(data.endX - pointer.x * ratio, data.endY - pointer.y * ratio) < 1e-6, key);
            assert.ok(sampleFoxholeSceneV2Connector(data, asset).totalLength > limit, key);
        }
    }
});

test('pipeline drags clamp the blueprint span and retain invalid bends in place', () => {
    const key = 'facilitypipe', asset = assets[key]!;
    const entity = pipe('pipeline', 0);
    const component = entity.components[1]!;
    const template = createFoxholeSceneV2SplineProductData(key, asset.connector!);
    const finalize = (phase: 'preview' | 'commit', handleId: string, worldPoint: { x: number; y: number }) =>
        finalizeFoxholeSceneV2Transform({
            contractVersion: 1, entityId: entity.entityId, interaction: 'planar-translation',
            transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
            context: { contractVersion: 1, entities: [entity] },
            geometryGesture: { phase, handleId, worldPoint, snappingEnabled: false, hoveredEntityIds: [] },
        }).transaction?.operations;
    const drag = (worldPoint: { x: number; y: number }, expected: { x: number; y: number }, invalid = false) => {
        const preview = finalize('preview', 'end', worldPoint);
        const next = { ...component.data, ...preview?.find(operation => operation.op === 'patch')?.set };
        const data = next as unknown as FoxholeSceneV2SplineConnectorData;
        assert.ok(Math.hypot(data.endX - expected.x, data.endY - expected.y) < 1e-6);
        assert.equal(isFoxholeSplineConnectorInvalid(data, asset), invalid);
        assert.deepEqual(finalize('commit', 'end', worldPoint), preview);
        if (invalid) {
            const plan = parseNixieExtensionRenderPlanV1(renderFoxholeSceneV2Entity({
                ...entity, components: [entity.components[0]!, { ...component, data: next }],
            }));
            assert.equal(plan.spatial?.modelMaterial?.color, 0x641b27);
        }
    };
    component.data = { ...template, minLength: 10, maxLength: 1000, minRadius: 1, endX: 384 };
    drag({ x: 12, y: 0 }, { x: 96, y: 0 });
    drag({ x: 800, y: 0 }, { x: 640, y: 0 });

    component.data.endRotation = -Math.PI / 2;
    drag({ x: 32, y: 320 }, { x: 32, y: 320 });
    drag({ x: 16, y: 320 }, { x: 16, y: 320 });

    component.data.endRotation = Math.PI;
    const scenePipeEnd = { x: -205.81275286904977, y: -606.0042167810909 };
    drag(scenePipeEnd, scenePipeEnd);
    const tightBend = { x: -200, y: 120 };
    drag(tightBend, tightBend, true);
    const doubledBack = { x: -384, y: 2.351321854362918e-14 };
    drag(doubledBack, doubledBack, true);
    const reverseTangent = { x: -36, y: 0 };
    assert.ok(finalize('preview', 'start-rotation', reverseTangent)?.length);
    assert.deepEqual(finalize('commit', 'start-rotation', reverseTangent), finalize('preview', 'start-rotation', reverseTangent));
});

test('a small rail endpoint joins the interior of a compatible rail in preview and commit', () => {
    const host = pipe('main-track', 0);
    const branch = pipe('branch', 200);
    const key = 'smallrailtracksplinefoundation';
    Object.assign(host.components[1]!.data, { foxholeKey: key, endX: 400, endRotation: 0 });
    Object.assign(branch.components[1]!.data, { foxholeKey: key, startY: 8, endX: 520, endY: 130, endRotation: 0 });
    const request = {
        contractVersion: 1 as const, entityId: branch.entityId, interaction: 'placement' as const,
        transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        context: { contractVersion: 1 as const, entities: [branch, host] },
    };
    const socketName = 'RailPath-5000-f';
    for (const phase of ['preview', 'commit'] as const) {
        const result = finalizeFoxholeSceneV2Transform({ ...request, geometryGesture: {
            phase, handleId: 'start', snappingEnabled: true, worldPoint: { x: 200, y: 8, z: 0 }, hoveredEntityIds: [host.entityId],
        } });
        const endpoint = result.transaction?.operations.find(operation => operation.entityId === branch.entityId);
        assert.ok(endpoint?.op === 'patch');
        assert.equal(endpoint.set?.startAttachmentNodeId, host.entityId);
        assert.equal(endpoint.set?.startAttachmentSocketName, socketName);
        const reciprocal = result.transaction?.operations.find(operation => operation.entityId === host.entityId);
        assert.ok(reciprocal?.op === 'patch' || reciprocal?.op === 'add');
        const occupancy = reciprocal.op === 'patch' ? reciprocal.set?.attachments : reciprocal.data.attachments;
        assert.deepEqual(occupancy, [{ localSocketName: socketName, targetEntityId: branch.entityId,
            targetSocketName: 'BackSocket' }]);
        if (phase === 'commit') {
            Object.assign(branch.components[1]!.data, endpoint.set);
            branch.components = withFoxholeSceneV2TransformProposal(branch, { ...request.transform, ...result.transform }).components;
            host.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'socket-attachments', version: 1,
                definitionAvailable: true, data: { attachments: occupancy } });
        }
    }
    const plan = renderFoxholeSceneV2Entity(host, request.context);
    const sprite = plan.root.children.find(node => node.id === socketName);
    assert.ok(sprite?.kind === 'sprite');
    assert.equal(sprite.x, 200);
    assert.equal(sprite.y, 0);
    assert.equal(sprite.laneId, FOXHOLE_RAIL_SWITCH_RENDER_LANE.laneId);
    assert.ok(sprite.laneOrder! < FOXHOLE_HEIGHT_RENDER_LANES.rail.laneOrder);
    const branchPlan = renderFoxholeSceneV2Entity(branch, request.context);
    for (const trackPlan of [plan, branchPlan]) {
        const track = trackPlan.root.children.find(node => node.id === 'spline-connector-span');
        assert.ok(track?.laneOrder !== undefined && track.laneOrder > sprite.laneOrder!);
    }
    const switches = plan.spatial?.nodes.find(node => node.id === 'rail-switches');
    assert.ok(switches?.kind === 'model-path');
    assert.equal(switches.meshIndex, 0);
    assert.deepEqual(switches.instances, [{ distance: 200 }]);
    const detached = renderFoxholeSceneV2Entity(host);
    assert.ok(!detached.root.children.some(node => node.id === socketName));
    assert.ok(!detached.spatial?.nodes.some(node => node.id === 'rail-switches'));

    const occupancy = host.components.at(-1)!.data;
    occupancy.attachments = [];
    delete branch.components[1]!.data.startAttachmentNodeId;
    delete branch.components[1]!.data.startAttachmentSocketName;
    const otherBranch = pipe('other-branch', 192);
    Object.assign(otherBranch.components[1]!.data, { foxholeKey: key, endAttachmentNodeId: host.entityId,
        endAttachmentSocketName: 'RailPath-4800-b' });
    request.context.entities.push(otherBranch);
    const blocked = () => finalizeFoxholeSceneV2Transform({ ...request, geometryGesture: {
        phase: 'commit', handleId: 'start', snappingEnabled: true, worldPoint: { x: 200, y: 8, z: 0 }, hoveredEntityIds: [host.entityId],
    } }).transaction?.operations.find(operation => operation.entityId === host.entityId);
    host.components[1]!.data.foxholeKey = 'railtracksplinefoundation';
    assert.equal(blocked(), undefined, 'different gauge');
    host.components[1]!.data.foxholeKey = key;
    occupancy.attachments = [{ localSocketName: 'RailPath-4800-b', targetEntityId: otherBranch.entityId,
        targetSocketName: 'FrontSocket' }];
    assert.equal(blocked(), undefined, 'near an existing switch');
});

test('a rail branch tests height at the junction and binds its end facing into the host tangent', () => {
    const host = pipe('elevated-rail', 0);
    const branch = pipe('branch', 350);
    const key = 'railtracksplinefoundation';
    Object.assign(host.components[1]!.data, { foxholeKey: key, endX: 500, endRotation: 0 });
    Object.assign(branch.components[1]!.data, { foxholeKey: key, startX: 750, startY: 180, startRotation: Math.PI,
        endX: 250, endY: 5, endRotation: 0 });
    host.components.push({ ownerId: 'nixie.core', componentId: 'spatial-transform', version: 1,
        definitionAvailable: true, data: { elevation: 64 } });
    const finalize = (y: number, z: number, phase: 'preview' | 'commit' = 'commit', renderScale = 1, previousSnapId?: string, x = 250) =>
        finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: branch.entityId, previousSnapId,
        transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }, context: { contractVersion: 1, entities: [host, branch], viewport: { renderScale },
            settings: { 'nixie.scene.snapFeedback': true } },
        geometryGesture: { phase, handleId: 'end', snappingEnabled: true, worldPoint: { x, y, z },
            hoveredEntityIds: [host.entityId] },
    });
    const attaches = (result: ReturnType<typeof finalize>) => result.transaction?.operations.some(operation => operation.entityId === host.entityId) ?? false;
    assert.equal(attaches(finalize(40, 24, 'preview')), false, 'combined XY and height exceed the shared radius');
    assert.equal(attaches(finalize(5, 23, 'preview')), true, 'height uses the same radius as XY');
    assert.equal(attaches(finalize(57, 64, 'preview')), false, 'hovering the rail does not bypass the shared range');
    assert.equal(attaches(finalize(57, 64, 'preview', 3)), true, 'the same pointer location can capture when zoomed out');
    const captured = finalize(5, 64, 'preview');
    assert.ok(captured.snap);
    assert.equal(finalize(69, 64, 'commit', 1, captured.snap.id, 260).snap?.id, captured.snap.id);
    assert.equal(finalize(71, 64, 'preview', 1, captured.snap.id).snap, undefined);
    const operations = finalize(5, 64).transaction?.operations;
    const endpoint = operations?.find(operation => operation.entityId === branch.entityId);
    const reciprocal = operations?.find(operation => operation.entityId === host.entityId);
    assert.ok(endpoint?.op === 'patch' && reciprocal?.op === 'add');
    assert.equal(endpoint.set?.endAttachmentSocketName, 'RailPath-5000-f');
    assert.equal(Math.abs(Number(endpoint.set?.endRotation)), Math.PI);
    Object.assign(branch.components[1]!.data, endpoint.set);
    host.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'socket-attachments', version: 1,
        definitionAvailable: true, data: reciprocal.data });
    const plan = renderFoxholeSceneV2Entity(branch, { contractVersion: 1, entities: [host, branch] });
    assert.ok(!plan.selectionGeometry?.geometryHandles?.some(handle => handle.id === 'end-rotation'));
    const span = plan.spatial?.nodes.find(node => node.id === 'rail-span');
    assert.ok(span?.kind === 'model-path');
    assert.deepEqual(span.points.slice(-3).map(value => value + 0), [250, 0, 64]);
    assert.deepEqual(span.endpointBindings?.end, { entityId: host.entityId, point: [250, 0, 0] });
});

test('a rigid group preserves a connector endpoint and reciprocal attachment', () => {
    const moving = pipe('pipe', 100);
    const target = structure('target', 100);
    target.components[1]!.data.assetId = 'facilitypipe';
    Object.assign(moving.components[1]!.data, { startAttachmentNodeId: target.entityId, startAttachmentSocketName: 'BackSocket' });
    target.components[2]!.data.attachments = [{ localSocketName: 'BackSocket', targetEntityId: moving.entityId, targetSocketName: 'BackSocket' }];
    const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: moving.entityId,
        movingEntityIds: ['pipe', 'target'], interaction: 'placement',
        transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }, context: { contractVersion: 1, entities: [moving, target] } });
    assert.equal(result.transaction?.operations.some(operation => operation.entityId === target.entityId) ?? false, false);
    assert.equal(result.transaction?.operations.some(operation => operation.op === 'patch' && operation.entityId === moving.entityId
        && operation.unset?.includes('startAttachmentNodeId')) ?? false, false);
});

test('connector-primary group snaps by translating the group without reshaping the pipe', () => {
    const moving = pipe('pipe', 95), internal = structure('internal', 300), target = structure('target', 100);
    internal.components[1]!.data.assetId = target.components[1]!.data.assetId = 'facilitypipe';
    Object.assign(moving.components[1]!.data, { endAttachmentNodeId: 'internal', endAttachmentSocketName: 'BackSocket' });
    internal.components[2]!.data.attachments = [{ localSocketName: 'BackSocket', targetEntityId: 'pipe', targetSocketName: 'FrontSocket' }];
    const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: 'pipe', movingEntityIds: ['pipe', 'internal'],
        interaction: 'placement', transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        context: { contractVersion: 1, entities: [moving, internal, target] } });
    assert.deepEqual(result.transform, { x: 5, y: 0 });
    const pipePatch = result.transaction!.operations.find(operation => operation.entityId === 'pipe');
    assert.ok(pipePatch?.op === 'patch');
    assert.equal(pipePatch.set?.startAttachmentNodeId, 'target');
    assert.equal(pipePatch.set?.startX, undefined);
    assert.equal(pipePatch.set?.endX, undefined);
    assert.equal(pipePatch.unset?.includes('endAttachmentNodeId') ?? false, false);
    assert.equal(result.transaction!.operations.some(operation => operation.entityId === 'internal'), false);
    const reciprocal = result.transaction!.operations.find(operation => operation.entityId === 'target');
    assert.ok(reciprocal?.op === 'patch');
    assert.deepEqual(reciprocal.set?.attachments, [{ localSocketName: 'BackSocket', targetEntityId: 'pipe', targetSocketName: 'BackSocket' }]);
});

test('an internally occupied structure socket cannot attract the group to a stationary socket', () => {
    const moving = structure('moving', 0), linked = structure('linked', 160), stationary = structure('stationary', 165);
    moving.components[2]!.data.attachments = [{ localSocketName: 'FortCommon:FrontFortSocket',
        targetEntityId: linked.entityId, targetSocketName: 'FortCommon:BackFortSocket' }];
    linked.components[2]!.data.attachments = [{ localSocketName: 'FortCommon:BackFortSocket',
        targetEntityId: moving.entityId, targetSocketName: 'FortCommon:FrontFortSocket' }];
    const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: moving.entityId,
        movingEntityIds: [moving.entityId, linked.entityId], interaction: 'placement',
        transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        context: { contractVersion: 1, entities: [moving, linked, stationary] } });
    assert.deepEqual(result.transform, { x: 0, y: 0 });
    assert.equal(result.transaction?.operations.some(operation => operation.entityId === stationary.entityId) ?? false, false);
});

test('moving a curved pipe rotates the asset and writes occupancy without editing its handles', () => {
    const moving = pipe('pipe', 95);
    const target = structure('target', 100);
    target.components[1]!.data.assetId = 'facilitypipe';
    Object.assign(moving.components[1]!.data, { startRotation: Math.PI / 4, endY: 60, endRotation: 2.4 });
    const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: 'pipe', transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }, context: { contractVersion: 1, entities: [moving, target] } });
    const geometry = result.transaction!.operations.find(operation => operation.entityId === 'pipe');
    assert.ok(geometry?.op === 'patch');
    assert.ok(Math.abs(result.transform.rotation! + Math.PI / 4) < 1e-8);
    assert.ok(Math.abs(result.transform.x + 95 * Math.cos(result.transform.rotation!) - 100) < 1e-8);
    assert.ok(Math.abs(result.transform.y + 95 * Math.sin(result.transform.rotation!)) < 1e-8);
    assert.deepEqual(geometry.set, { startAttachmentNodeId: 'target', startAttachmentSocketName: 'BackSocket' });
    assert.equal(geometry.set?.startAttachmentNodeId, 'target');
    const reciprocal = result.transaction!.operations.find(operation => operation.entityId === 'target');
    assert.ok(reciprocal?.op === 'patch');
    assert.deepEqual(reciprocal.set?.attachments, [{ localSocketName: 'BackSocket', targetEntityId: 'pipe', targetSocketName: 'BackSocket' }]);
    assert.equal(moving.components[1]!.data.startX, 95);
});

test('saved defense splines without endpoint names still snap and record reciprocal occupancy', () => {
    for (const assetId of ['barbedwirespline', 'barbedwirewallspline', 'sandbaghalfspline', 'sandbagfullspline', 'waterwallsplinet1']) {
        const moving = pipe(`moving-${assetId}`, 0);
        const target = pipe(`target-${assetId}`, 0);
        const movingData = moving.components[1]!.data;
        const targetData = target.components[1]!.data;
        Object.assign(movingData, { foxholeKey: assetId, endX: 160, endRotation: 0 });
        Object.assign(targetData, { foxholeKey: assetId, endX: 160, endRotation: 0 });
        delete movingData.startSocketName;
        delete movingData.endSocketName;
        delete targetData.startSocketName;
        delete targetData.endSocketName;
        target.components[0]!.data.x = 160;

        const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: moving.entityId,
            transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
            context: { contractVersion: 1, entities: [moving, target] } });
        const geometry = result.transaction?.operations.find(operation => operation.entityId === moving.entityId);
        assert.ok(geometry?.op === 'patch', assetId);
        assert.equal(geometry.set?.endAttachmentNodeId, target.entityId, assetId);
        assert.equal(geometry.set?.endAttachmentSocketName, 'BackSocket', assetId);
        const reciprocal = result.transaction?.operations.find(operation => operation.entityId === target.entityId);
        assert.ok(reciprocal?.op === 'add', assetId);
        assert.deepEqual(reciprocal.data.attachments, [{ localSocketName: 'BackSocket',
            targetEntityId: moving.entityId, targetSocketName: 'FrontSocket' }], assetId);
    }
});

test('pipe-to-pipe side attachment survives finalization with reciprocal occupancy', () => {
    const target = pipe('target-pipe', 0);
    Object.assign(target.components[0]!.data, { x: 104.9168, y: 100.04 });
    Object.assign(target.components[1]!.data, { startX: 0, startY: 0, startRotation: -Math.PI / 2,
        endX: 0, endY: -200.08, endRotation: Math.PI / 2, minLength: 96, maxLength: 640, minRadius: 16, maxRadius: 96, maxBuffer: 96 });
    const moving = pipe('branch-pipe', 0);
    Object.assign(moving.components[0]!.data, { x: 95.4168 });
    Object.assign(moving.components[1]!.data, { startRotation: -Math.PI, endX: -159.9168, endRotation: 0,
        startAttachmentNodeId: target.entityId, startAttachmentSocketName: 'LeftSocket' });
    const original = structuredClone([moving, target]);
    const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: moving.entityId,
        transform: { x: 95.4168, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }, context: { contractVersion: 1, entities: [moving, target] } });
    const geometry = result.transaction!.operations.find(operation => operation.entityId === moving.entityId);
    assert.ok(!geometry || geometry.op === 'patch');
    if (geometry?.op === 'patch') {
        assert.ok(!geometry.unset?.includes('startAttachmentNodeId'));
    }
    const reciprocal = result.transaction!.operations.find(operation => operation.entityId === target.entityId);
    assert.ok(reciprocal?.op === 'add');
    assert.deepEqual(reciprocal.data.attachments, [{ localSocketName: 'LeftSocket', targetEntityId: moving.entityId, targetSocketName: 'BackSocket' }]);
    assert.deepEqual([moving, target], original);
});

test('moving a pipeline carries its side-connected branch in authored geometry while preserving the free end', () => {
    const target = pipe('target-pipe', 0);
    Object.assign(target.components[0]!.data, { x: 6000, y: 0 });
    Object.assign(target.components[1]!.data, { startX: 0, startY: 0, startRotation: Math.PI / 2,
        endX: 0, endY: 225, endRotation: -Math.PI / 2, minLength: 96, maxLength: 640, minRadius: 16, maxRadius: 96, maxBuffer: 96 });
    target.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'socket-attachments', version: 1, definitionAvailable: true,
        data: { attachments: [{ localSocketName: 'LeftSocket', targetEntityId: 'branch', targetSocketName: 'BackSocket' }] } });
    const branch = pipe('branch', 0);
    Object.assign(branch.components[0]!.data, { x: 6000 + 15 * 0.32, y: 112.5 });
    Object.assign(branch.components[1]!.data, { startX: 0, startY: 0, startRotation: 0, endX: 135, endY: 0,
        endRotation: Math.PI, startAttachmentNodeId: target.entityId, startAttachmentSocketName: 'LeftSocket' });
    const before = structuredClone([target, branch]);
    const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: target.entityId,
        transform: { x: 6064, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }, context: { contractVersion: 1, entities: [target, branch] } });
    const patch = result.transaction?.operations.find(operation => operation.entityId === branch.entityId);
    assert.ok(patch?.op === 'patch');
    assert.ok(Math.abs(Number(patch.set?.startX) - 64) < 1e-8);
    assert.equal(patch.set?.startY, undefined, 'the unchanged local Y coordinate is preserved');
    assert.equal(patch.set?.endX, undefined);
    assert.equal(patch.set?.startAttachmentNodeId, undefined);
    assert.deepEqual([target, branch], before);
});

test('moving a connector carries both endpoints of a point connector without losing its interior points', () => {
    const target = pipe('target', 0);
    target.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'socket-attachments', version: 1, definitionAvailable: true,
        data: { attachments: [{ localSocketName: 'FrontSocket', targetEntityId: 'points', targetSocketName: 'BackSocket' },
            { localSocketName: 'BackSocket', targetEntityId: 'points', targetSocketName: 'FrontSocket' }] } });
    const points = pipe('points', 0);
    points.components[1] = { ownerId: 'nixie.foxhole-planner', componentId: 'connector', version: 1, definitionAvailable: true,
        data: { foxholeKey: 'facilitypipe', points: [300, 0, 150, 40, 0, 0], startSocketName: 'BackSocket', endSocketName: 'FrontSocket',
            startAttachment: { nodeId: target.entityId, socketName: 'FrontSocket' }, endAttachment: { nodeId: target.entityId, socketName: 'BackSocket' } } };
    const before = structuredClone([target, points]);
    const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: target.entityId,
        transform: { x: 64, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }, context: { contractVersion: 1, entities: [target, points] } });
    const patch = result.transaction?.operations.find(operation => operation.entityId === points.entityId);
    assert.ok(patch?.op === 'patch');
    assert.deepEqual(patch.set?.points, [364, 0, 150, 40, 64, 0]);
    assert.deepEqual([target, points], before);
});

test('stale reciprocal rows do not move a branch whose endpoint belongs to another host', () => {
    const target = pipe('target', 0);
    target.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'socket-attachments', version: 1, definitionAvailable: true,
        data: { attachments: [{ localSocketName: 'FrontSocket', targetEntityId: 'branch', targetSocketName: 'BackSocket' }] } });
    const branch = pipe('branch', 300);
    Object.assign(branch.components[1]!.data, { startAttachmentNodeId: 'different-host', startAttachmentSocketName: 'FrontSocket' });
    const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: target.entityId,
        transform: { x: 1000, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }, context: { contractVersion: 1, entities: [target, branch] } });
    assert.ok(!result.transaction?.operations.some(operation => operation.entityId === branch.entityId && operation.componentId === 'spline-connector'));
});

test('power socket capacity counts every endpoint and preserves reciprocal connections', () => {
    const target = structure('switch', 0);
    target.components[1]!.data.assetId = 'powerbox';
    const moving = pipe('new-line', 38.4);
    Object.assign(moving.components[1]!.data, { foxholeKey: 'powerline', startY: 0.0128, endX: 500, endY: 0 });
    const elevation = (assets.powerbox!.buildSockets.find(socket => socket.name === 'PowerSocket')?.z ?? 0)
        - (assets.powerline!.buildSockets.find(socket => socket.name === 'BackSocket')?.z ?? 0);
    const existing = Array.from({ length: 4 }, (_, index) => {
        const line = pipe(`existing-${index}`, -1000 - index * 100);
        Object.assign(line.components[1]!.data, { foxholeKey: 'powerline', endAttachmentNodeId: target.entityId, endAttachmentSocketName: 'PowerSocket' });
        return line;
    });
    target.components[2]!.data.attachments = [{ localSocketName: 'PowerSocket', targetEntityId: existing[0]!.entityId, targetSocketName: 'FrontSocket' }];
    const elevated = withFoxholeSceneV2TransformProposal(moving, {}, elevation);
    const run = (lines: typeof existing) => finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: moving.entityId,
        transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }, context: { contractVersion: 1, entities: [elevated, target, ...lines] } });
    const free = run(existing.slice(0, 1));
    const geometry = free.transaction!.operations.find(operation => operation.entityId === moving.entityId);
    assert.ok(geometry?.op === 'patch');
    assert.equal(geometry.set?.startAttachmentNodeId, target.entityId);
    const reciprocal = free.transaction!.operations.find(operation => operation.entityId === target.entityId);
    assert.ok(reciprocal?.op === 'patch');
    assert.deepEqual(reciprocal.set?.attachments, [
        { localSocketName: 'PowerSocket', targetEntityId: existing[0]!.entityId, targetSocketName: 'FrontSocket' },
        { localSocketName: 'PowerSocket', targetEntityId: moving.entityId, targetSocketName: 'BackSocket' },
    ]);
    const full = run(existing);
    assert.ok(!full.transaction?.operations.some(operation => operation.entityId === moving.entityId && operation.op === 'patch'
        && operation.set?.startAttachmentNodeId === target.entityId));
});

test('power endpoints already linked to a structure cannot be reused as a capacity bypass', () => {
    const target = structure('switch', 0);
    target.components[1]!.data.assetId = 'powerbox';
    const existing = pipe('existing-line', 38.4);
    Object.assign(existing.components[1]!.data, { foxholeKey: 'powerline', startY: 0.0128,
        startAttachmentNodeId: target.entityId, startAttachmentSocketName: 'PowerSocket' });
    target.components[2]!.data.attachments = [{ localSocketName: 'PowerSocket', targetEntityId: existing.entityId, targetSocketName: 'BackSocket' }];
    const moving = pipe('new-line', 38.4);
    Object.assign(moving.components[1]!.data, { foxholeKey: 'powerline', startY: 0.0128, endX: 600 });
    const elevation = (assets.powerbox!.buildSockets.find(socket => socket.name === 'PowerSocket')?.z ?? 0)
        - (assets.powerline!.buildSockets.find(socket => socket.name === 'BackSocket')?.z ?? 0);
    const elevated = withFoxholeSceneV2TransformProposal(moving, {}, elevation);
    const run = (others: typeof existing[]) => finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: moving.entityId,
        transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }, context: { contractVersion: 1, entities: [elevated, ...others, target] } });
    const free = run([existing]);
    const geometry = free.transaction!.operations.find(operation => operation.entityId === moving.entityId);
    assert.ok(geometry?.op === 'patch');
    assert.equal(geometry.set?.startAttachmentNodeId, target.entityId);
    const occupied = Array.from({ length: 4 }, (_, index) => ({ ...structuredClone(existing), entityId: `occupied-${index}` }));
    const full = run(occupied);
    assert.ok(!full.transaction?.operations.some(operation => operation.entityId === moving.entityId && operation.op === 'patch'
        && operation.set?.startAttachmentNodeId));
});

test('a moving structure cannot claim a connector endpoint whose typed link is already occupied', () => {
    const moving = structure('new-switch', 0);
    moving.components[1]!.data.assetId = 'powerbox';
    const linked = pipe('existing-line', 38.4);
    Object.assign(linked.components[1]!.data, { foxholeKey: 'powerline', startY: 0.0128,
        startAttachmentNodeId: 'occupied-switch', startAttachmentSocketName: 'PowerSocket', endX: 600 });
    const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: moving.entityId,
        transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }, context: { contractVersion: 1, entities: [moving, linked] } });
    assert.equal(result.transaction, undefined);
});

test('moving a structure preserves its attached connector and carries the endpoint to the socket', () => {
    const moving = structure('target', 100);
    moving.components[1]!.data.assetId = 'facilitypipe';
    moving.components[2]!.data.attachments = [{ localSocketName: 'BackSocket', targetEntityId: 'pipe', targetSocketName: 'BackSocket' }];
    const connected = pipe('pipe', 100);
    connected.components[1]!.data.startAttachmentNodeId = 'target';
    connected.components[1]!.data.startAttachmentSocketName = 'BackSocket';
    const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: 'target', transform: { x: 140, y: 80, rotation: 0, scaleX: 1, scaleY: 1 }, context: { contractVersion: 1, entities: [moving, connected] } });
    const geometry = result.transaction!.operations.find(operation => operation.entityId === 'pipe');
    assert.ok(geometry?.op === 'patch');
    assert.equal(geometry.set?.startX, 140);
    assert.equal(geometry.set?.startY, 80);
    assert.equal(result.transaction!.operations.some(operation => operation.entityId === 'target'), false);
});

test('moving an anchor group detaches only its end of an unselected straight span', () => {
    for (const key of ['facilitycatwalkbridge', 'facilitypipeoverhead', 'cranerailtrackspline', 'wallsplinet2']) {
        const left = structure('left', -36.8), right = structure('right', 336.8);
        const deck = structure('deck', 320);
        const span = pipe('span', 0);
        left.components[1]!.data.assetId = right.components[1]!.data.assetId = 'facilitycatwalkplatform';
        deck.components[1]!.data.assetId = 'foundation012x2t3';
        const data = span.components[1]!.data;
        Object.assign(data, { foxholeKey: key, startZ: 40, endZ: 40,
            startAttachmentNodeId: left.entityId, startAttachmentSocketName: 'FrontSocket',
            endAttachmentNodeId: right.entityId, endAttachmentSocketName: 'BackSocket' });
        const leftLink = { localSocketName: 'FrontSocket', targetEntityId: span.entityId, targetSocketName: 'BackSocket' };
        const rightLink = { localSocketName: 'BackSocket', targetEntityId: span.entityId, targetSocketName: 'FrontSocket' };
        left.components[2]!.data.attachments = [leftLink];
        right.components[2]!.data.attachments = [rightLink];
        const entities = [left, right, span, deck];
        const request = { contractVersion: 1 as const, entityId: right.entityId, interaction: 'planar-translation' as const,
            movingEntityIds: [right.entityId, deck.entityId], transform: { x: 336.8, y: 8, rotation: 0, scaleX: 1, scaleY: 1 },
            context: { contractVersion: 1 as const, entities } };
        const before = structuredClone(entities);
        for (const snappingEnabled of [true, false]) {
            const result = finalizeFoxholeSceneV2Transform({ ...request, snappingEnabled });
            assert.deepEqual(result.transform, { x: 336.8, y: 8 }, key);
            const operations = result.transaction?.operations ?? [];
            assert.deepEqual(operations.filter(operation => operation.entityId === span.entityId), [
                { op: 'patch', entityId: span.entityId, componentId: 'spline-connector', unset: ['endAttachmentNodeId', 'endAttachmentSocketName'] },
            ], key);
            assert.deepEqual(operations.filter(operation => operation.entityId === right.entityId), [
                { op: 'patch', entityId: right.entityId, componentId: 'socket-attachments', set: { attachments: [] } },
            ], key);
            assert.equal(operations.some(operation => operation.entityId === left.entityId), false, key);
        }
        if (key === 'facilitycatwalkbridge') {
            const selected = finalizeFoxholeSceneV2Transform({ ...request, snappingEnabled: false,
                movingEntityIds: [...request.movingEntityIds, span.entityId] });
            assert.equal(selected.transaction?.operations.some(operation => operation.op === 'patch'
                && operation.entityId === span.entityId && operation.unset?.includes('endAttachmentNodeId')) ?? false, false);
        }
        assert.deepEqual(entities, before, key);
    }
});

test('straight spans resolve their saved sockets without publishing live deformation bindings', () => {
    const anchor = structure('anchor', 96);
    anchor.components[1]!.data.assetId = 'facilitycatwalkplatform';
    const bridge = pipe('bridge', 0);
    Object.assign(bridge.components[1]!.data, { foxholeKey: 'facilitycatwalkbridge',
        startAttachmentNodeId: anchor.entityId, startAttachmentSocketName: 'FrontSocket' });
    const context = { contractVersion: 1 as const, entities: [anchor, bridge] };
    const data = bridge.components[1]!.data as unknown as FoxholeSceneV2SplineConnectorData;
    const resolved = resolveFoxholeSpatialSplineAttachments(bridge, data, context, assets);
    assert.notEqual(resolved.startX, data.startX);
    assert.deepEqual(resolved.endpointBindings, {});
});

function structure(entityId: string, x: number): NixieComponentEntitySnapshotV1 {
    return {
        entityId,
        revision: 0,
        components: [{
            ownerId: 'nixie.core',
            componentId: 'transform',
            version: 1,
            definitionAvailable: true,
            data: { x, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        }, {
            ownerId: 'nixie.foxhole-planner',
            componentId: 'asset',
            version: 1,
            definitionAvailable: true,
            data: { catalogId: 'foxhole.structures', assetId: 'artilleryait1' },
        }, {
            ownerId: 'nixie.foxhole-planner',
            componentId: 'socket-attachments',
            version: 1,
            definitionAvailable: true,
            data: { attachments: [] },
        }],
    };
}

test('snaps compatible Foxhole sockets and writes reciprocal owner-local attachments', () => {
    const moving = structure('moving', 0);
    const target = structure('target', 160);
    const result = finalizeFoxholeSceneV2Transform({
        contractVersion: 1,
        entityId: moving.entityId,
        transform: { x: 5, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        context: { contractVersion: 1, entities: [moving, target] },
    });
    assert.deepEqual(result.transform, { x: 0, y: 0 });
    assert.equal(result.transaction?.operations.length, 2);
    assert.deepEqual(result.transaction?.operations.map(operation => operation.entityId).sort(), ['moving', 'target']);
    assert.ok(result.transaction?.operations.every(operation => operation.componentId === 'socket-attachments'));
});

test('stationary snap targets follow parent poses, occupancy and asset edits even at the same revision', () => {
    const moving = structure('moving', 0);
    const target = structure('stationary', 160);
    target.components.push({ ownerId: 'nixie.core', componentId: 'hierarchy', version: 1,
        definitionAvailable: true, data: { parentId: 'root' } });
    const root = structure('root', 0);
    root.components.splice(1);
    const snap = () => finalizeFoxholeSceneV2Transform({
        contractVersion: 1, entityId: moving.entityId, interaction: 'placement',
        transform: { x: 5, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        context: { contractVersion: 1, entities: structuredClone([moving, target, root]) },
    }).transform.x;
    assert.equal(snap(), 0);
    assert.equal(snap(), 0);
    root.components[0]!.data.x = 10;
    assert.equal(snap(), 10);
    root.components.push({ ownerId: 'nixie.core', componentId: 'spatial-transform', version: 1,
        definitionAvailable: true, data: { elevation: 150 } });
    assert.equal(snap(), 5);
    root.components.pop();
    assert.equal(snap(), 10);
    target.components[2]!.data.attachments = [{ localSocketName: 'BackFortSocket_GEN_VARIABLE',
        targetEntityId: 'other', targetSocketName: 'FrontFortSocket' }];
    assert.equal(snap(), 5);
    target.components[2]!.data.attachments = [];
    assert.equal(snap(), 10);
    target.components[1]!.data.assetId = 'facilitytransferliquid';
    assert.equal(snap(), 5);
});

test('rigid sockets at the same map position cannot connect across different elevations', () => {
    const moving = structure('moving', 0), target = structure('target', 160);
    target.components.push({ ownerId: 'nixie.core', componentId: 'spatial-transform', version: 1,
        definitionAvailable: true, data: { elevation: 100 } });
    const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: moving.entityId,
        transform: { x: 5, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }, context: { contractVersion: 1, entities: [moving, target] } });
    assert.deepEqual(result.transform, { x: 5, y: 0 });
    assert.equal(result.transaction, undefined);
});

test('moving an attached structure clears the original sockets before it can snap back', () => {
    const moving = structure('moving', 0);
    const target = structure('target', 160);
    const transform = { x: 5, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
    const request = { contractVersion: 1 as const, interaction: 'planar-translation' as const,
        entityId: 'moving', transform, context: { contractVersion: 1 as const, entities: [moving, target],
            viewport: { renderScale: 1 }, settings: { 'nixie.scene.snapFeedback': true } } };
    const initial = finalizeFoxholeSceneV2Transform(request);
    for (const operation of initial.transaction!.operations) {
        assert.equal(operation.op, 'patch');
        const entity = operation.entityId === moving.entityId ? moving : target;
        entity.components[2]!.data.attachments = operation.set!.attachments;
    }
    const drag = (travel: number, x = transform.x) => finalizeFoxholeSceneV2Transform({ ...request, transform: { ...transform, x }, context: { ...request.context,
        settings: { ...request.context.settings,
            'nixie.scene.snapDebug': true,
            'nixie.scene.socketBreakawayTravel': String(travel), 'nixie.scene.socketBreakawayRenderScale': '3' } } });

    const pullingAway = drag(5);
    assert.deepEqual(pullingAway.transform, { x: 5, y: 0 });
    assert.equal(pullingAway.snap, undefined);
    const releaseRing = { x: 80, y: 0, z: 0, capture: 0, release: 86, planar: true };
    assert.deepEqual(pullingAway.snapDebug?.probes.find(probe => probe.capture === 0), releaseRing);
    assert.deepEqual(drag(35, -35).snapDebug?.probes.find(probe => probe.capture === 0), releaseRing,
        'the ring stays on the original seam and uses the drag-start zoom');
    assert.equal(pullingAway.transaction?.operations.length, 2);
    for (const operation of pullingAway.transaction!.operations) {
        assert.equal(operation.op, 'patch');
        assert.deepEqual(operation.set?.attachments, []);
    }
    assert.equal(drag(86).snap, undefined);
    const returning = drag(87);
    assert.deepEqual(returning.transform, { x: 0, y: 0 });
    assert.ok(returning.snap);
    assert.equal(returning.snapDebug?.probes.some(probe => probe.capture === 0), false);

    const other = structure('other', -160);
    request.context.entities.push(other);
    assert.equal(drag(5).snap, undefined, 'a different socket must not restore the original seam');

    other.components[0]!.data.x = -155;
    const newConnection = drag(5);
    assert.deepEqual(newConnection.transform, { x: 5, y: 0 });
    assert.ok(newConnection.snap);
    const movingUpdate = newConnection.transaction?.operations.find(operation => operation.entityId === moving.entityId);
    assert.equal(movingUpdate?.op, 'patch');
    assert.deepEqual((movingUpdate.set?.attachments as Array<{ targetEntityId: string }>).map(link => link.targetEntityId), ['other']);
});

test('concrete foundations align their authored edge sockets and record a connection', () => {
    for (const assetId of ['foundation012x2t1', 'foundation012x2t3']) {
        const moving = structure('moving-foundation', 0);
        const target = structure('target-foundation', 0);
        for (const entity of [moving, target]) {
            entity.components[1]!.data.assetId = assetId;
        }
        const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: moving.entityId,
            transform: { x: 326, y: 4, rotation: 0, scaleX: 1, scaleY: 1 },
            context: { contractVersion: 1, entities: [moving, target] } });
        assert.deepEqual(result.transform, { x: 320, y: 0 }, assetId);
        assert.equal(result.transaction?.operations.length, 2, assetId);
        assert.ok(result.transaction?.operations.every(operation => operation.componentId === 'socket-attachments'));
        for (const operation of result.transaction!.operations) {
            const attachments = operation.op === 'patch' ? operation.set?.attachments : operation.op === 'add' ? operation.data.attachments : undefined;
            assert.equal(Array.isArray(attachments) && attachments.length, 2, 'both aligned edge sockets must connect');
        }
    }
});

test('nearby rigid sockets align XYZ while distant vertical candidates stay detached', () => {
    const moving = structure('moving', 0), target = structure('target', 160);
    target.components.push({ ownerId: 'nixie.core', componentId: 'spatial-transform', version: 1,
        definitionAvailable: true, data: { elevation: 12 } });
    const before = structuredClone([moving, target]);
    const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: moving.entityId,
        transform: { x: 5, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }, context: { contractVersion: 1, entities: [moving, target] } });
    assert.deepEqual(result.transform, { x: 0, y: 0, elevation: 12 });
    assert.equal(result.transaction?.operations.length, 2);
    assert.deepEqual([moving, target], before, 'only Studio may commit the proposed elevation');
});

test('foundation placement holds the acquired edge beyond the capture radius and reports both joined sockets', () => {
    const moving = structure('moving', 0), target = structure('target', 0);
    for (const entity of [moving, target]) entity.components[1]!.data.assetId = 'foundation012x2t3';
    const context = { contractVersion: 1 as const, entities: [moving, target], settings: { 'nixie.scene.snapFeedback': true } };
    const place = (x: number, previousSnapId?: string, snappingEnabled = true) => finalizeFoxholeSceneV2Transform({
        contractVersion: 1, entityId: moving.entityId, interaction: 'placement',
        transform: { x, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }, context, previousSnapId, snappingEnabled,
    }) as ReturnType<typeof finalizeFoxholeSceneV2Transform> & { snap?: { id: string; points: { x: number; y: number; z: number; }[]; }; };
    const acquired = place(336);
    assert.equal(acquired.transform.x, 320);
    assert.equal(acquired.snap?.points.length, 2);
    assert.ok(acquired.snap);
    assert.equal(place(377).transform.x, 377, 'the gap exceeds capture');
    assert.deepEqual(place(377, acquired.snap.id).snap, acquired.snap);
    assert.equal(place(377, acquired.snap.id).transform.x, 320);
    assert.equal(place(391, acquired.snap.id).snap, undefined);
    assert.equal(place(336, acquired.snap.id, false).snap, undefined);
    context.entities = [moving];
    assert.equal(place(336, acquired.snap.id).snap, undefined, 'a removed neighbor cannot be retained');
});

test('large foundation seams report every joined socket to a host that supports it', () => {
    const row = (prefix: string, x: number) => Array.from({ length: 64 }, (_, index) => {
        const entity = structure(`${prefix}-${index}`, x);
        entity.components[0]!.data.y = index * 160;
        return entity;
    });
    const moving = row('moving', 163);
    const fixed = row('fixed', 0);
    const request = {
        contractVersion: 1 as const, interaction: 'planar-translation' as const, entityId: moving[0]!.entityId,
        movingEntityIds: moving.map(entity => entity.entityId),
        transform: { x: 163, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
    };
    const resolve = (all: boolean) => finalizeFoxholeSceneV2Transform({ ...request, context: {
        contractVersion: 1, entities: [...moving, ...fixed],
        settings: { 'nixie.scene.snapFeedback': true, 'nixie.scene.snapFeedbackAll': all },
    } });
    const legacy = resolve(false);
    const full = resolve(true);
    assert.equal(legacy.snap?.points.length, 8);
    assert.equal(full.snap?.points.length, 64);
    assert.deepEqual(full.snap?.points.map(point => point.y).sort((a, b) => a - b), fixed.map(entity => entity.components[0]!.data.y));
    assert.equal(full.transaction?.operations.length, 128);
    assert.deepEqual(full.transaction?.operations, legacy.transaction?.operations);
});

test('one 3D socket capture radius grows with zoom-out', () => {
    const moving = structure('moving', 0), target = structure('target', 160);
    for (const interaction of ['placement', 'planar-translation'] as const) {
        for (const [renderScale, reach] of [[0.05, 56], [1, 56], [7 / 3, 56], [3, 72], [4, 96], [5, 120], [10, 120]] as const) {
            const resolve = (offset: number, previousSnapId?: string, y = 0) => finalizeFoxholeSceneV2Transform({
                contractVersion: 1, entityId: moving.entityId, interaction, previousSnapId,
                transform: { x: -offset, y, rotation: 0, scaleX: 1, scaleY: 1 },
                context: { contractVersion: 1, entities: [moving, target], viewport: { renderScale },
                    settings: { 'nixie.scene.snapFeedback': true } },
            });
            const captured = resolve(reach);
            assert.equal(captured.transform.x, 0);
            assert.ok(captured.snap?.id);
            assert.equal(resolve(reach + 1).snap, undefined);
            assert.equal(resolve(reach + 14, captured.snap.id).transform.x, 0);
            assert.equal(resolve(reach + 15, captured.snap.id).snap, undefined);
            assert.equal(resolve(0, undefined, reach).transform.y, 0);
            assert.equal(resolve(0, undefined, reach + 1).snap, undefined);
            assert.equal(resolve(-reach).transform.x, 0);
            target.components.push({ ownerId: 'nixie.core', componentId: 'spatial-transform', version: 1,
                definitionAvailable: true, data: { elevation: reach - 1 } });
            assert.ok(resolve(0).snap);
            assert.equal(resolve(reach / 2).snap, undefined);
            assert.equal(resolve(0, undefined, reach / 2).snap, undefined);
            target.components.pop();
        }
    }
});

test('whole-object capture chooses the closest socket before retaining a lock', () => {
    const moving = structure('moving', 0);
    const first = structure('first', 160), second = structure('second', 200);
    const move = (x: number, previousSnapId?: string) => finalizeFoxholeSceneV2Transform({
        contractVersion: 1, entityId: moving.entityId, interaction: 'planar-translation', previousSnapId,
        transform: { x, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        context: { contractVersion: 1, entities: [moving, first, second], settings: { 'nixie.scene.snapFeedback': true } },
    });
    const acquired = move(0);
    assert.ok(acquired.snap);
    assert.equal(move(-70, acquired.snap.id).snap?.id, acquired.snap.id, 'retain the lock outside capture');
    assert.equal(move(10, acquired.snap.id).snap?.id, acquired.snap.id, 'retain the closest socket');
    const switched = move(30, acquired.snap.id);
    assert.equal(switched.transform.x, 40);
    assert.ok(switched.snap && switched.snap.id !== acquired.snap.id);
});

test('numeric socket settings control capture and release distance', () => {
    const moving = structure('moving', 0), target = structure('target', 160);
    const move = (x: number, minimum: string, release: string, previousSnapId?: string, renderScale = 0.05, maximum = '90') => finalizeFoxholeSceneV2Transform({
        contractVersion: 1, entityId: moving.entityId, interaction: 'planar-translation', previousSnapId,
        transform: { x, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        context: { contractVersion: 1, entities: [moving, target], viewport: { renderScale }, settings: {
            'nixie.scene.snapFeedback': true, 'nixie.scene.snapDebug': true,
            'nixie.foxhole-planner.socket.minimum-capture': minimum, 'nixie.foxhole-planner.socket.release-buffer': release,
            'nixie.foxhole-planner.socket.maximum-capture': maximum,
        } },
    });
    assert.equal(move(-30, '25', '25').snap, undefined);
    assert.ok(move(-60, '72', '25').snap);
    const snapped = move(-55, '56', '8');
    assert.ok(snapped.snap);
    assert.equal(move(-65, '56', '8', snapped.snap.id).snap, undefined);
    assert.equal(move(-57, '56', '0', snapped.snap.id).snap, undefined);
    const held = move(-65, '56', '28', snapped.snap.id);
    assert.equal(held.snap?.id, snapped.snap.id);
    assert.ok(held.snapDebug?.probes.some(probe => probe.capture === 56 && probe.release === 84));
    assert.ok(move(-57, '25', '25', undefined, 11 / 3).snap);
    assert.equal(move(-58, '25', '25', undefined, 11 / 3).snap, undefined);
    assert.ok(move(-90, '25', '25', undefined, 10).snap);
    assert.equal(move(-91, '25', '25', undefined, 10).snap, undefined);
    assert.ok(move(-56, '56', '25', undefined, 10, '40').snap);
    assert.equal(move(-57, '56', '25', undefined, 10, '40').snap, undefined);
});

test('socket diagnostics report world probes and candidates even when no socket captures', () => {
    const moving = structure('moving', 0), target = structure('target', 160);
    const request = { contractVersion: 1 as const, entityId: moving.entityId, interaction: 'planar-translation' as const,
        transform: { x: -57, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        context: { contractVersion: 1 as const, entities: [moving, target], viewport: { renderScale: 0.05 },
            settings: { 'nixie.scene.snapFeedback': true, 'nixie.scene.snapDebug': true } } };
    const miss = finalizeFoxholeSceneV2Transform(request);
    assert.equal(miss.snap, undefined);
    assert.ok(miss.snapDebug?.probes.some(point => point.x === 23 && point.capture === 56 && !('verticalCapture' in point)));
    assert.ok(miss.snapDebug?.targets.some(point => point.x === 80));
    assert.deepEqual(miss.transform, { x: -57, y: 0 });
    assert.equal(miss.snapDebug?.probes.some(point => point.release !== undefined), false);
    const acquired = finalizeFoxholeSceneV2Transform({ ...request, transform: { ...request.transform, x: -55 } });
    assert.ok(acquired.snap?.id);
    const locked = acquired.snapDebug?.probes.filter(point => point.release !== undefined);
    assert.equal(locked?.length, 1);
    assert.equal(locked?.[0]?.release, 70);
    assert.ok(locked?.every(point => !('verticalRelease' in point)));
    const held = finalizeFoxholeSceneV2Transform({ ...request, previousSnapId: acquired.snap.id,
        transform: { ...request.transform, x: -69 } });
    assert.equal(held.snap?.id, acquired.snap.id);
    assert.ok(held.snapDebug?.probes.some(point => point.release === 70));
    const released = finalizeFoxholeSceneV2Transform({ ...request, previousSnapId: acquired.snap.id,
        transform: { ...request.transform, x: -71 } });
    assert.equal(released.snap, undefined);
    assert.equal(released.snapDebug?.probes.some(point => point.release !== undefined), false);
});

test('dragging a foundation omits incompatible bunker and pipe sockets from both snapping and diagnostics', () => {
    const moving = structure('moving-foundation', 0), peer = structure('other-foundation', 320);
    for (const entity of [moving, peer]) entity.components[1]!.data.assetId = 'foundation012x2t3';
    const bunker = structure('bunker', 160);
    bunker.components[1]!.data.assetId = 'fortt3';
    const pipeSegment = pipe('pipe', 160);
    const snap = (entities: NixieComponentEntitySnapshotV1[]) => finalizeFoxholeSceneV2Transform({
        contractVersion: 1, entityId: moving.entityId, interaction: 'planar-translation',
        transform: { x: 1, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        context: { contractVersion: 1, entities, settings: { 'nixie.scene.snapFeedback': true, 'nixie.scene.snapDebug': true } },
    });
    const incompatible = snap([moving, bunker, pipeSegment]);
    assert.equal(incompatible.snap, undefined);
    assert.equal(incompatible.transaction, undefined);
    assert.deepEqual(incompatible.snapDebug?.targets, []);
    const adjacent = snap([moving, peer]);
    assert.ok(adjacent.snapDebug?.targets.length);
    assert.ok(adjacent.snap);
    assert.deepEqual(snap([moving, bunker, pipeSegment, peer]).snapDebug?.targets, adjacent.snapDebug.targets);
});

test('a foundation connects every aligned neighbor and clears every reciprocal link on detach', () => {
    const moving = structure('moving', 320), left = structure('left', 0), above = structure('above', 320);
    const entities = [moving, left, above];
    for (const entity of entities) entity.components[1]!.data.assetId = 'foundation012x2t3';
    moving.components[0]!.data.y = 320;
    left.components[0]!.data.y = 320;
    const transform = { x: 325, y: 324, rotation: 0, scaleX: 1, scaleY: 1 };
    const connected = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: moving.entityId,
        transform, context: { contractVersion: 1, entities } });
    assert.deepEqual(connected.transform, { x: 320, y: 320 });
    for (const operation of connected.transaction!.operations) {
        if (operation.op !== 'patch' || operation.componentId !== 'socket-attachments') continue;
        const entity = entities.find(candidate => candidate.entityId === operation.entityId)!;
        entity.components[2]!.data.attachments = operation.set!.attachments!;
    }
    assert.equal((moving.components[2]!.data.attachments as unknown[]).length, 4);
    assert.equal((left.components[2]!.data.attachments as unknown[]).length, 2);
    assert.equal((above.components[2]!.data.attachments as unknown[]).length, 2);
    const detached = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: moving.entityId,
        transform: { ...transform, x: 1000 }, context: { contractVersion: 1, entities } });
    assert.equal(detached.transaction!.operations.length, 3);
    for (const operation of detached.transaction!.operations) {
        assert.ok(operation.op === 'patch');
        assert.deepEqual(operation.set!.attachments, []);
    }
});

// Follow FoxWatch's conversion list so new large structures inherit the same checks.
const foundation = assets.fortempt3!;
for (const codeName of [foundation.codeName, ...foundation.conversionStructureIds!]) {
    const assetId = codeName.toLowerCase();
    test(`${codeName} clears both sides of every seam and marks only overlapping bunker tiles on drag`, () => {
        const scene = [-1, 0, 1].flatMap(y => [-1, 0, 1].map(x => {
            const item = structure(x + ',' + y, x * 160);
            item.components[0]!.data.y = y * 160;
            item.components[1]!.data.assetId = x || y ? 'fortt3' : assetId;
            return item;
        }));
        const center = scene[4]!;
        const neighbors = [scene[1]!, scene[3]!, scene[5]!, scene[7]!];
        const directions = ['Left', 'Back', 'Front', 'Right'];
        center.components[2]!.data.attachments = neighbors.map((neighbor, i) => {
            const localSocketName = directions[i] + 'FortSocket';
            const targetSocketName = directions[3 - i] + 'FortSocket';
            neighbor.components[2]!.data.attachments = [{ localSocketName: targetSocketName, targetEntityId: center.entityId, targetSocketName: localSocketName }];
            return { localSocketName, targetEntityId: neighbor.entityId, targetSocketName };
        });
        const catalog = new Map(Object.entries(assets));
        assert.equal(collectFoxholeInvalidPlacements(scene, catalog).size, 0);
        const transform = { x: 60, y: 60, rotation: 0, scaleX: 1, scaleY: 1 };
        const moved = scene.map(item => item === center ? withFoxholeSceneV2TransformProposal(item, transform) : item);
        assert.deepEqual(collectFoxholeInvalidPlacements(moved, catalog), new Set(['0,0', '0,1', '1,0', '1,1']));
        for (const snappingEnabled of [true, false]) {
            const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: center.entityId,
                interaction: 'planar-translation', snappingEnabled, transform, context: { contractVersion: 1, entities: moved } });
            const cleared = result.transaction?.operations.filter(op => op.componentId === 'socket-attachments'
                && op.op === 'patch' && Array.isArray(op.set?.attachments) && !op.set.attachments.length);
            assert.deepEqual(new Set(cleared?.map(op => op.entityId)), new Set([center, ...neighbors].map(item => item.entityId)));
        }
    });
}

test('detaches reciprocal attachments when a structure is moved out of range', () => {
    const moving = structure('moving', 0);
    const target = structure('target', 160);
    moving.components[2]!.data.attachments = [{
        localSocketName: 'FortCommon:FrontFortSocket',
        targetEntityId: 'target',
        targetSocketName: 'FortCommon:BackFortSocket',
    }];
    target.components[2]!.data.attachments = [{
        localSocketName: 'FortCommon:BackFortSocket',
        targetEntityId: 'moving',
        targetSocketName: 'FortCommon:FrontFortSocket',
    }];
    const result = finalizeFoxholeSceneV2Transform({
        contractVersion: 1,
        entityId: moving.entityId,
        transform: { x: -100, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        context: { contractVersion: 1, entities: [moving, target] },
    });
    assert.deepEqual(result.transform, { x: -100, y: 0 });
    assert.deepEqual(result.transaction?.operations.map(operation => (
        'set' in operation ? operation.set?.attachments : undefined
    )), [[], []]);
});


test('moving foundation pairs ignore internal sockets and connect both stationary neighbors', () => {
    for (const assetId of ['foundation012x2t1', 'foundation012x2t3']) {
        const a = structure('moving-a', 326), b = structure('moving-b', 326);
        const left = structure('target-a', 0), right = structure('target-b', 0);
        const entities = [a, b, left, right];
        entities.forEach(entity => { entity.components[1]!.data.assetId = assetId; });
        a.components[0]!.data.y = 4;
        b.components[0]!.data.y = 324;
        right.components[0]!.data.y = 320;
        const internal = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: a.entityId,
            transform: { x: 326, y: 4, rotation: 0, scaleX: 1, scaleY: 1 }, context: { contractVersion: 1, entities: [a, b] } });
        for (const operation of internal.transaction!.operations) {
            if (operation.op === 'patch') entities.find(entity => entity.entityId === operation.entityId)!.components[2]!.data.attachments = operation.set!.attachments!;
        }
        for (const targets of [[left, right], [right]]) {
            const before = structuredClone(entities);
            const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: a.entityId,
                movingEntityIds: [a.entityId, b.entityId], transform: { x: 326, y: 4, rotation: 0, scaleX: 1, scaleY: 1 },
                context: { contractVersion: 1, entities: [a, b, ...targets] } });
            assert.deepEqual(result.transform, { x: 320, y: 0 }, assetId);
            const patches = result.transaction!.operations;
            for (const target of targets) assert.ok(patches.some(operation => operation.entityId === target.entityId));
            for (const member of [a, b]) {
                const patch = patches.find(operation => operation.entityId === member.entityId);
                if (patch?.op === 'patch') {
                    const attachments = patch.set!.attachments as Array<{ targetEntityId: string }>;
                    assert.ok(attachments.some(item => item.targetEntityId === (member === a ? b : a).entityId), 'internal links survive');
                }
            }
            assert.deepEqual(entities, before, 'finalization never mutates the supplied context');
        }
    }
});


test('a distant group member can meet a second socket after the winning snap rotates the selection', () => {
    const angle = .08, span = 1120;
    const anchor = structure('anchor', 163), distant = structure('distant', 163 - span * Math.sin(angle));
    const near = structure('near', 0), far = structure('far', 0);
    const entities = [anchor, distant, near, far];
    for (const entity of entities) entity.components[1]!.data.assetId = 'foundation01t1';
    Object.assign(anchor.components[0]!.data, { rotation: angle });
    Object.assign(distant.components[0]!.data, { rotation: angle, y: span * Math.cos(angle) });
    Object.assign(far.components[0]!.data, { y: span });
    const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: anchor.entityId,
        interaction: 'transform', movingEntityIds: [anchor.entityId, distant.entityId],
        transform: { x: 163, y: 0, rotation: angle, scaleX: 1, scaleY: 1 }, context: { contractVersion: 1, entities } });
    assert.ok(Math.abs(result.transform.x - 160) < 1e-6);
    assert.ok(Math.abs(result.transform.rotation!) < 1e-6);
    for (const [member, peer] of [[anchor, near], [distant, far]] as const) {
        const patch = result.transaction?.operations.find(operation => operation.entityId === member.entityId);
        assert.ok(patch?.op === 'patch');
        assert.deepEqual(patch.set?.attachments, [{ localSocketName: 'BackSocket', targetEntityId: peer.entityId, targetSocketName: 'FrontSocket' }]);
    }
});

test('a foundation group shares height correction and detaches external links without losing internal links', () => {
    const entities = [structure('a', 326), structure('b', 326), structure('left', 0), structure('right', 0)];
    entities.forEach(entity => { entity.components[1].data.assetId = 'foundation012x2t3'; });
    entities[0].components[0].data.y = 4;
    entities[1].components[0].data.y = 324;
    entities[3].components[0].data.y = 320;
    for (const target of entities.slice(2)) target.components.push({ ownerId: 'nixie.core', componentId: 'spatial-transform', version: 1,
        definitionAvailable: true, data: { elevation: 12 } });
    const apply = (result: ReturnType<typeof finalizeFoxholeSceneV2Transform>) => {
        for (const operation of result.transaction?.operations ?? []) {
            if (operation.op === 'patch') entities.find(entity => entity.entityId === operation.entityId)!.components[2].data.attachments = operation.set!.attachments!;
        }
    };
    apply(finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: 'a', transform: { x: 326, y: 4, rotation: 0, scaleX: 1, scaleY: 1 },
        context: { contractVersion: 1, entities: entities.slice(0, 2) } }));
    const snapped = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: 'a', movingEntityIds: ['a', 'b'],
        transform: { x: 326, y: 4, rotation: 0, scaleX: 1, scaleY: 1 }, context: { contractVersion: 1, entities } });
    assert.deepEqual(snapped.transform, { x: 320, y: 0, elevation: 12 });
    apply(snapped);
    for (const [index, member] of entities.slice(0, 2).entries()) {
        Object.assign(member.components[0].data, { x: 1000, y: index * 320 });
        member.components.push({ ownerId: 'nixie.core', componentId: 'spatial-transform', version: 1, definitionAvailable: true, data: { elevation: 12 } });
    }
    const detached = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: 'a', movingEntityIds: ['a', 'b'],
        transform: { x: 1000, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }, context: { contractVersion: 1, entities } });
    apply(detached);
    for (const [index, member] of entities.slice(0, 2).entries()) {
        const attachments = member.components[2].data.attachments as Array<{ targetEntityId: string }>;
        assert.equal(attachments.length, 2);
        assert.ok(attachments.every(item => item.targetEntityId === entities[1 - index].entityId));
    }
    for (const target of entities.slice(2)) assert.deepEqual(target.components[2].data.attachments, []);
});


test('power endpoints require proximity unless the port is explicitly targeted', () => {
    const line = pipe('line', 0), building = structure('building', 500);
    Object.assign(line.components[1]!.data, { foxholeKey: 'powerline', endX: 500, endY: 100 });
    building.components[1]!.data.assetId = 'facilityrefinery1';
    const move = (connectionTarget?: { entityId: string; portId: string }) => finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: line.entityId,
        transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        geometryGesture: { phase: 'preview', handleId: 'end', snappingEnabled: true, worldPoint: { x: 500, y: 100, z: 0 },
            hoveredEntityIds: [building.entityId], connectionTarget },
        context: { contractVersion: 1, entities: [line, building] } });
    assert.ok(!move().transaction?.operations.some(op => op.op === 'patch' && op.set?.endAttachmentNodeId));
    const result = move({ entityId: building.entityId, portId: 'powersocket' });
    const patch = result.transaction?.operations.find(op => op.entityId === line.entityId);
    assert.ok(patch?.op === 'patch');
    assert.equal(patch.set?.endAttachmentNodeId, building.entityId);
    assert.equal(patch.set?.endAttachmentSocketName, 'PowerSocket');
    assert.ok(Math.abs(Number(patch.set?.endX) - 490.73504) < 1e-6);
    assert.ok(Math.abs(Number(patch.set?.endY) - 156.71904) < 1e-6);
    assert.equal(line.components[1]!.data.endAttachmentNodeId, undefined, 'preview input stays immutable');
});

test('live connector edit only changes the dragged endpoint and disabled snapping detaches it reciprocally', () => {
    const line = pipe('line', 0), old = structure('old', 300), tempting = structure('tempting', 0);
    old.components[1]!.data.assetId = tempting.components[1]!.data.assetId = 'facilitypipe';
    Object.assign(line.components[1]!.data, { endAttachmentNodeId: 'old', endAttachmentSocketName: 'BackSocket' });
    old.components[2]!.data.attachments = [{ localSocketName: 'BackSocket', targetEntityId: 'line', targetSocketName: 'FrontSocket' }];
    const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: line.entityId,
        transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        geometryGesture: { phase: 'commit', handleId: 'end', snappingEnabled: false, worldPoint: { x: 300, y: 0 }, hoveredEntityIds: ['old'] },
        context: { contractVersion: 1, entities: [line, old, tempting] } });
    const patch = result.transaction?.operations.find(op => op.entityId === line.entityId);
    assert.ok(patch?.op === 'patch');
    assert.ok(patch.unset?.includes('endAttachmentNodeId'));
    assert.equal(patch.set?.startAttachmentNodeId, undefined, 'the untouched start must not snap to a nearby unrelated port');
    const reciprocal = result.transaction?.operations.find(op => op.entityId === old.entityId);
    assert.ok(reciprocal?.op === 'patch');
    assert.deepEqual(reciprocal.set?.attachments, []);
});

test('connector proximity snapping respects socket world elevation', () => {
    const line = pipe('line', 95), target = structure('target', 100);
    target.components[1]!.data.assetId = 'facilitypipe';
    target.components.push({ ownerId: 'nixie.core', componentId: 'spatial-transform', version: 1, definitionAvailable: true, data: { elevation: 300 } });
    const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: line.entityId,
        transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        geometryGesture: { phase: 'preview', handleId: 'start', snappingEnabled: true, worldPoint: { x: 95, y: 0, z: 0 }, hoveredEntityIds: [] },
        context: { contractVersion: 1, entities: [line, target] } });
    assert.ok(!result.transaction?.operations.some(op => op.op === 'patch' && op.set?.startAttachmentNodeId));
});


test('editing the receiving endpoint clears an inbound peer link without erasing side branches', () => {
    const moved = pipe('moved', 0), peer = pipe('peer', 0), branch = pipe('branch', 0);
    Object.assign(peer.components[1]!.data, { endAttachmentNodeId: moved.entityId, endAttachmentSocketName: 'BackSocket' });
    moved.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'socket-attachments', version: 1, definitionAvailable: true,
        data: { attachments: [{ localSocketName: 'BackSocket', targetEntityId: peer.entityId, targetSocketName: 'FrontSocket' },
            { localSocketName: 'LeftSocket', targetEntityId: branch.entityId, targetSocketName: 'FrontSocket' }] } });
    Object.assign(branch.components[1]!.data, { endAttachmentNodeId: moved.entityId, endAttachmentSocketName: 'LeftSocket' });
    const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: moved.entityId,
        transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        geometryGesture: { phase: 'commit', handleId: 'start', snappingEnabled: false, worldPoint: { x: -100, y: -100 }, hoveredEntityIds: [] },
        context: { contractVersion: 1, entities: [moved, peer, branch] } });
    const peerPatch = result.transaction?.operations.find(op => op.entityId === peer.entityId && op.componentId === 'spline-connector');
    assert.ok(peerPatch?.op === 'patch');
    assert.ok(peerPatch.unset?.includes('endAttachmentNodeId'));
    assert.ok(!result.transaction?.operations.some(op => op.entityId === peer.entityId && op.op === 'patch' && (op.set?.startX !== undefined || op.set?.endX !== undefined)), 'detachment must leave the peer geometry in place');
    const occupancy = result.transaction?.operations.find(op => op.entityId === moved.entityId && op.componentId === 'socket-attachments');
    assert.ok(occupancy?.op === 'patch');
    assert.deepEqual(occupancy.set?.attachments, [{ localSocketName: 'LeftSocket', targetEntityId: branch.entityId, targetSocketName: 'FrontSocket' }]);
});


test('pipe, underground pipe, and rail endpoint previews use the same portable gesture path', () => {
    for (const foxholeKey of ['facilitypipe', 'facilitypipeunderground', 'railtrackspline', 'smallrailtrackspline']) {
        const moving = pipe('moving', -300), target = pipe('target', 0);
        Object.assign(moving.components[1]!.data, { foxholeKey, endX: 298 });
        target.components[1]!.data.foxholeKey = foxholeKey;
        target.components[0]!.data.x = 300;
        const request = { contractVersion: 1 as const, entityId: moving.entityId,
            transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
            geometryGesture: { phase: 'preview' as const, handleId: 'end', snappingEnabled: true, worldPoint: { x: 299, y: 0 }, hoveredEntityIds: [] },
            context: { contractVersion: 1 as const, entities: [moving, target] } };
        const result = finalizeFoxholeSceneV2Transform(request);
        const patch = result.transaction?.operations.find(op => op.entityId === moving.entityId && op.componentId === 'spline-connector');
        assert.ok(patch?.op === 'patch', foxholeKey);
        assert.equal(patch.set?.endAttachmentNodeId, target.entityId, foxholeKey);
        assert.equal(patch.set?.endX, 300, foxholeKey);
        assert.equal(patch.set?.startX, undefined, foxholeKey);
        assert.deepEqual(result.transform, { x: 0, y: 0 }, foxholeKey);
        const committed = finalizeFoxholeSceneV2Transform({ ...request, geometryGesture: { ...request.geometryGesture, phase: 'commit' } });
        assert.deepEqual(committed.transaction?.operations, result.transaction?.operations, foxholeKey);
    }
});


test('SDK exchange detaches retired sockets without moving either authored endpoint', () => {
    const target = structure('target', 0);
    target.components[1]!.data.assetId = 'trencht1';
    target.components[2]!.data.attachments = [{ localSocketName: 'PowerSocket', targetEntityId: 'line', targetSocketName: 'BackSocket' }];
    const line = pipe('line', 38.4);
    Object.assign(line.components[1]!.data, { foxholeKey: 'powerline', startAttachmentNodeId: 'target', startAttachmentSocketName: 'PowerSocket' });
    const before = structuredClone([target, line]);
    const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: 'target', interaction: 'exchange',
        transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }, context: { contractVersion: 1, entities: [target, line] } });
    assert.deepEqual(result.transform, { x: 0, y: 0 });
    const detached = result.transaction!.operations.find(operation => operation.entityId === 'line');
    assert.ok(detached?.op === 'patch');
    assert.deepEqual(detached.unset, ['startAttachmentNodeId', 'startAttachmentSocketName']);
    assert.equal(detached.set, undefined);
    const reciprocal = result.transaction!.operations.find(operation => operation.entityId === 'target');
    assert.ok(reciprocal?.op === 'patch');
    assert.deepEqual(reciprocal.set, { attachments: [] });
    assert.deepEqual([target, line], before);
});


test('SDK exchange retains unresolved peer relationships until its socket metadata is available', () => {
    const target = structure('target', 0);
    target.components[1]!.data.assetId = 'powerbox';
    target.components[2]!.data.attachments = [{ localSocketName: 'PowerSocket', targetEntityId: 'line', targetSocketName: 'BackSocket' }];
    const line = pipe('line', 38.4);
    Object.assign(line.components[1]!.data, { foxholeKey: 'unavailable-line', startAttachmentNodeId: 'target', startAttachmentSocketName: 'PowerSocket' });
    const before = structuredClone([target, line]);
    const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: 'target', interaction: 'exchange',
        transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }, context: { contractVersion: 1, entities: [target, line] } });
    assert.equal(result.transaction?.operations.some(operation => operation.op === 'patch' && operation.entityId === 'target'
        && Array.isArray(operation.set?.attachments) && operation.set.attachments.length === 0) ?? false, false);
    assert.deepEqual([target, line], before);
});

test('straight connector endpoint previews and commits lock to a real socket axis', () => {
    for (const key of ['facilitycatwalkbridge', 'fieldbridge', 'fieldpier', 'facilitypipeoverhead']) {
        const line = pipe('line', 0);
        const anchor = key === 'facilitycatwalkbridge' ? structure('anchor', -36.8) : pipe('anchor', -300);
        const anchorSocket = 'FrontSocket';
        if (key === 'facilitycatwalkbridge') {
            anchor.components[1]!.data.assetId = 'facilitycatwalkplatform';
        } else {
            Object.assign(anchor.components[1]!.data, { foxholeKey: key, endX: 0, startRotation: 0, endRotation: 0 });
        }
        Object.assign(line.components[1]!.data, { foxholeKey: key, startAttachmentNodeId: 'anchor', startAttachmentSocketName: anchorSocket });
        const run = (phase: 'preview' | 'commit', x: number, y: number, extra: NixieComponentEntitySnapshotV1[] = []) => {
            const result = finalizeFoxholeSceneV2Transform({
                contractVersion: 1, entityId: line.entityId,
                transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
                context: { contractVersion: 1, entities: [line, anchor, ...extra] },
                geometryGesture: { phase, handleId: 'end', snappingEnabled: true, worldPoint: { x, y }, hoveredEntityIds: [] },
            });
            const patch = result.transaction?.operations.find(op => op.entityId === line.entityId && op.op === 'patch' && op.componentId === 'spline-connector');
            return patch?.op === 'patch' ? patch.set : undefined;
        };
        for (const phase of ['preview', 'commit'] as const) {
            assert.equal(run(phase, 420, 100)?.endX, 420, key);
            assert.equal(run(phase, 420, 100)?.endY ?? 0, 0, key);
            assert.equal(run(phase, -10, 40)?.endX, 48, key);
        }
        if (key === 'facilitycatwalkbridge') {
            const target = structure('target', 456.8);
            target.components[1]!.data.assetId = 'facilitycatwalkplatform';
            assert.equal(run('preview', 417, 3, [target])?.endAttachmentNodeId, 'target');
            assert.ok(Math.abs(Number(run('commit', 417, 3, [target])?.endX) - 420) < 1e-6);
            target.components[0]!.data.y = 40;
            assert.equal(run('commit', 420, 40, [target])?.endAttachmentNodeId, undefined);
        }
    }
});

test('moving a straight catwalk snaps the whole span without skewing its ends', () => {
    const line = pipe('line', 0);
    const target = structure('platform', -36.8);
    target.components[1]!.data.assetId = 'facilitycatwalkplatform';
    Object.assign(line.components[1]!.data, { foxholeKey: 'facilitycatwalkbridge' });
    const result = finalizeFoxholeSceneV2Transform({
        contractVersion: 1, entityId: line.entityId,
        transform: { x: 4, y: 7, rotation: 0, scaleX: 1, scaleY: 1 },
        context: { contractVersion: 1, entities: [line, target] },
    });
    assert.ok(Math.abs(result.transform.x) < 1e-6);
    assert.equal(result.transform.y, 0);
    const patch = result.transaction?.operations.find(op => op.entityId === line.entityId && op.op === 'patch');
    assert.ok(patch?.op === 'patch');
    assert.equal(patch.set?.startAttachmentNodeId, 'platform');
    assert.equal(patch.set?.startY, undefined);
    assert.equal(patch.set?.endY, undefined);
});


test('placing the first pipe endpoint points the draft straight out of the snapped socket', () => {
    const moving = pipe('pipe', 0);
    const target = structure('target', 100);
    target.components[1]!.data.assetId = 'facilitypipe';
    target.components[0]!.data.rotation = Math.PI / 2;
    const result = finalizeFoxholeSceneV2Transform({
        contractVersion: 1, entityId: moving.entityId, interaction: 'placement',
        transform: { x: 100, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        geometryGesture: { phase: 'preview', handleId: 'start', snappingEnabled: true, worldPoint: { x: 100, y: 0 }, hoveredEntityIds: [] },
        context: { contractVersion: 1, entities: [moving, target] },
    });
    const patch = result.transaction?.operations.find(op => op.entityId === moving.entityId && op.op === 'patch');
    assert.ok(patch?.op === 'patch');
    const geometry = { ...moving.components[1]!.data, ...patch.set };
    assert.equal(geometry.startAttachmentNodeId, 'target');
    assert.ok(Math.abs(Number(geometry.startRotation) - Math.PI / 2) < 1e-8);
    assert.ok(Math.abs(Number(geometry.endX) - Number(geometry.startX)) < 1e-8);
    assert.ok(Math.abs(Number(geometry.endY) - Number(geometry.startY) - 48) < 1e-8);
});

function* catalogSplineTargets() {
    for (const [id, asset] of Object.entries(assets)) {
        if (!asset.connector?.spline) continue;
        const connectable = asset.buildSockets.some(socket => socket.socketTags?.some(tag => tag.mask && tag.category));
        const template = createFoxholeSceneV2SplineProductData(id, asset.connector);
        const draft = pipe('draft', 0);
        Object.assign(draft.components[1]!.data, template);
        const hostKey = id === 'powerline' ? 'powerpole' : id.startsWith('trenchconnector') ? 'trencht3' : id;
        const host = hostKey === id ? pipe('host', 0) : structure('host', 0);
        if (hostKey === id) Object.assign(host.components[1]!.data, template);
        else host.components[1]!.data.assetId = hostKey;
        const socket = hostKey !== id ? assets[hostKey]!.buildSockets[0] : undefined;
        const x = socket?.x ?? 0, y = socket?.y ?? 0, height = 160 + (socket?.z ?? 0);
        const transform = { x, y, rotation: 0, scaleX: 1, scaleY: 1 };
        const target = withFoxholeSceneV2TransformProposal(host, {}, 160);
        const front = asset.buildSockets.find(s => s.name === template.endSocketName);
        yield { id, draft, target, height, x, y, transform, connectable, length: Number(template.endX),
            peerEnd: hostKey === id ? { x: Number(template.endX), height: 160 + (front?.z ?? 0) } : undefined };
    }
}

test('trench build-site slope gates second-end placement and either handle against the socket height', () => {
    const { draft, target, height, x, y, length } = [...catalogSplineTargets()].find(t => t.id === 'trenchconnectorbuildsite')!;
    const boundary = length * Math.tan(15 * Math.PI / 180);
    for (const [interaction, handleId] of [['placement', 'end'], ['transform', 'start'], ['transform', 'end']] as const) {
        const start = handleId === 'start';
        const transform = { x: x - (start ? 0 : length), y, rotation: 0, scaleX: 1, scaleY: 1 };
        for (const phase of ['preview', 'commit'] as const) {
            const probe = (rise: number) => {
                const line = withFoxholeSceneV2TransformProposal(draft, transform, 0);
                Object.assign(line.components[1]!.data, { startZ: start ? 0 : height + rise, endZ: start ? height + rise : 0 });
                return finalizeFoxholeSceneV2Transform({
                    contractVersion: 1, entityId: line.entityId, interaction, transform,
                    geometryGesture: { phase, handleId, snappingEnabled: true, worldPoint: { x, y, z: height }, hoveredEntityIds: ['host'] },
                    context: { contractVersion: 1, entities: [line, target], settings: { 'nixie.scene.snapFeedback': true } },
                });
            };
            for (const sign of [-1, 1]) {
                const label = [interaction, handleId, phase, sign].join(' ');
                for (const [rise, allowed] of [[boundary, true], [boundary + 1, false]] as const) {
                    const result = probe(sign * rise);
                    const patch = result.transaction?.operations.find(op => op.entityId === draft.entityId && op.op === 'patch');
                    assert.equal(result.snap?.points[0]?.z, allowed ? height : undefined, label);
                    assert.equal(patch?.op === 'patch' ? patch.set?.[handleId + 'AttachmentNodeId'] : undefined,
                        allowed ? 'host' : undefined, label);
                }
            }
        }
    }
});

test('catalog spline placement probes the original pointer and preserves the real socket height', () => {
    for (const { id, draft, target, height, x, y, transform, connectable } of catalogSplineTargets()) {
        for (const phase of ['preview', 'commit'] as const) {
            const probe = (worldPoint: { x: number; y: number; z?: number }, raw?: string) =>
                finalizeFoxholeSceneV2Transform({
                    contractVersion: 1, entityId: draft.entityId, interaction: 'placement', transform, groundElevation: worldPoint.z,
                    geometryGesture: { phase, handleId: 'start', snappingEnabled: true, worldPoint, hoveredEntityIds: ['host'] },
                    context: { contractVersion: 1, entities: [withFoxholeSceneV2TransformProposal(draft, transform, worldPoint.z ?? 0), target],
                        settings: { 'nixie.scene.snapFeedback': true, ...(raw ? { 'nixie.scene.rawAnchorPoint': raw } : {}) } },
                });
            for (const result of [
                probe({ x, y, z: height + 30 }),
                probe({ x, y: y + 100 }, `${x},${y}`),
                probe({ x, y, z: 0 }, `${x},${y},${height}`),
            ]) {
                assert.equal(!!result.snap, connectable, `${id} ${phase}`);
                if (connectable) assert.equal(result.transform.elevation, height, id);
            }
            assert.equal(probe({ x, y, z: height }, `${x},${y},0`).snap, undefined, id);
            assert.equal(probe({ x, y }, `${x},${y + 1000}`).snap, undefined, id);
        }
    }
});

test('catalog spline handles use the original pointer depth for capture and preserve the real socket height', () => {
    for (const { id, draft, target, height: baseHeight, x, y, length, peerEnd, connectable } of catalogSplineTargets()) {
        for (const handleId of ['start', 'end'] as const) {
            const start = handleId === 'start';
            const { x: socketX, height } = start && peerEnd ? peerEnd : { x, height: baseHeight };
            const transform = { x: socketX - (start ? 0 : length), y, rotation: 0, scaleX: 1, scaleY: 1 };
            // The opposite end is level with the target so slope checks still apply.
            const line = withFoxholeSceneV2TransformProposal(draft, transform, 0);
            Object.assign(line.components[1]!.data, { startZ: start ? 0 : height, endZ: start ? height : 0 });
            for (const phase of ['preview', 'commit'] as const) {
                const probe = (raw: string, z?: number, renderScale = 1) => finalizeFoxholeSceneV2Transform({
                    contractVersion: 1, entityId: line.entityId, interaction: 'transform', transform,
                    geometryGesture: { phase, handleId, snappingEnabled: true,
                        worldPoint: { x: socketX, y: y + 100, z }, hoveredEntityIds: ['host'] },
                    context: { contractVersion: 1, entities: [line, target], viewport: { renderScale },
                        settings: { 'nixie.scene.snapFeedback': true, 'nixie.scene.rawAnchorPoint': raw } },
                });
                const raw = `${socketX},${y}`;
                const label = `${id} ${handleId} ${phase}`;
                for (const result of [probe(raw), probe(raw, undefined, 5), probe(`${raw},${height}`, 0)]) {
                    assert.equal(!!result.snap, connectable, label);
                    if (!connectable) continue;
                    const patch = result.transaction?.operations.find(op => op.entityId === line.entityId && op.op === 'patch');
                    assert.ok(patch?.op === 'patch', label);
                    assert.equal(patch.set?.[handleId + 'AttachmentNodeId'], 'host', label);
                    assert.equal(result.snap?.points[0]?.z, height, label);
                }
                assert.equal(probe(`${raw},0`, height).snap, undefined, label);
                assert.equal(probe(`${socketX},${y + 1000}`).snap, undefined, label);
            }
        }
    }
});

test('a pipeline snapped to a pipe starts at the socket height even when the pointer hits the flange', () => {
    const target = withFoxholeSceneV2TransformProposal(pipe('target', 0), {}, 12);
    const transform = { x: 300, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
    for (const phase of ['preview', 'commit'] as const) {
        for (const z of [0, 12, 61]) {
            const draft = withFoxholeSceneV2TransformProposal(pipe('draft', 0), transform, z);
            const result = finalizeFoxholeSceneV2Transform({
                contractVersion: 1, entityId: draft.entityId, interaction: 'placement', transform, groundElevation: z,
                geometryGesture: { phase, handleId: 'start', snappingEnabled: true,
                    worldPoint: { x: 300, y: 0, z }, hoveredEntityIds: [target.entityId] },
                context: { contractVersion: 1, entities: [draft, target] },
            });
            const patch = result.transaction?.operations.find(op => op.entityId === draft.entityId);
            assert.ok(patch?.op === 'patch');
            assert.equal(patch.set?.startAttachmentSocketName, 'FrontSocket');
            assert.equal(result.transform.elevation ?? z, 12);
        }
    }
});

test('a pipe endpoint uses the shared zoom-scaled capture and release ranges', () => {
    const moving = pipe('pipe', 0);
    const facility = structure('facility', 100);
    facility.components[1]!.data.assetId = 'facilitytransferliquid';
    const input = assets.facilitytransferliquid!.buildSockets.find(socket => socket.name === 'PipeInput0')!;
    const [x, y, z] = createFoxholeSpatialProjection([facility]).toWorld(facility, [input.x, input.y, input.z ?? 0]);
    const move = (offset: number, previousSnapId?: string, phase: 'preview' | 'commit' = 'preview',
        neighbors: NixieComponentEntitySnapshotV1[] = [], renderScale = 0.05, dz = 0) => finalizeFoxholeSceneV2Transform({
        contractVersion: 1, entityId: moving.entityId, interaction: 'placement', previousSnapId,
        transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        geometryGesture: { phase, handleId: 'start', snappingEnabled: true, worldPoint: { x: x - offset, y, z: z + dz }, hoveredEntityIds: [] },
        context: { contractVersion: 1, entities: [moving, facility, ...neighbors], viewport: { renderScale },
            settings: { 'nixie.scene.snapFeedback': true, 'nixie.scene.snapDebug': true } },
    });
    for (const [scale, capture] of [[0.05, 56], [3, 72], [10, 120]] as const) {
        const release = capture + 14;
        assert.equal(move(capture + 1, undefined, 'preview', [], scale).snap, undefined);
        assert.ok(move(0, undefined, 'preview', [], scale, capture - 1).snap);
        assert.equal(move(0, undefined, 'preview', [], scale, capture + 1).snap, undefined);
        assert.equal(move(capture * 0.8, undefined, 'preview', [], scale, capture * 0.8).snap, undefined);
        const acquired = move(capture - 1, undefined, 'preview', [], scale);
        assert.ok(acquired.snap);
        assert.equal(acquired.snapDebug?.probes[0]?.capture, capture);
        assert.deepEqual(acquired.snapDebug?.probes.find(probe => probe.release !== undefined),
            { ...acquired.snap.points[0], capture: 0, release });
        const held = move(release - 1, acquired.snap.id, 'commit', [], scale);
        assert.deepEqual(held.snap, acquired.snap);
        const link = held.transaction?.operations.find(op => op.entityId === moving.entityId && op.op === 'patch');
        assert.ok(link?.op === 'patch');
        assert.equal(link.set?.startAttachmentSocketName, 'PipeInput0');
        const released = move(release + 1, acquired.snap.id, 'preview', [], scale);
        assert.equal(released.snap, undefined);
        assert.equal(released.snapDebug?.probes.some(probe => probe.release !== undefined), false);
        assert.deepEqual(move(0, acquired.snap.id, 'preview', [], scale, release - 1).snap, acquired.snap);
        assert.equal(move(0, acquired.snap.id, 'preview', [], scale, release + 1).snap, undefined);
    }
    const acquired = move(55);
    assert.ok(acquired.snap);
    const neighbor = structure('neighbor', 60);
    neighbor.components[1]!.data.assetId = 'facilitytransferliquid';
    assert.deepEqual(move(10, acquired.snap.id, 'preview', [neighbor]).snap, acquired.snap);
    const switched = move(31, acquired.snap.id, 'preview', [neighbor]);
    assert.ok(switched.snap && switched.snap.id !== acquired.snap.id, 'the closer capture beats a lock inside capture');
    assert.equal(move(62, acquired.snap.id, 'preview', [neighbor]).snap?.id, switched.snap.id,
        'capture also beats a lock in the outer release range');
});

test('whole connectors and endpoint handles break equal socket ties in the same stable order', () => {
    const moving = pipe('moving', 0), first = pipe('a', 0), second = pipe('b', 0);
    Object.assign(first.components[0]!.data, { x: 300, y: -16 });
    Object.assign(second.components[0]!.data, { x: 300, y: 16 });
    const snap = (targets: typeof moving[], handle: boolean) => finalizeFoxholeSceneV2Transform({
        contractVersion: 1, entityId: moving.entityId, interaction: handle ? 'transform' : 'planar-translation',
        transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        ...(handle ? { geometryGesture: { phase: 'preview' as const, handleId: 'end', snappingEnabled: true,
            worldPoint: { x: 300, y: 0 }, hoveredEntityIds: [] } } : {}),
        context: { contractVersion: 1, entities: [moving, ...targets], settings: { 'nixie.scene.snapFeedback': true } },
    }).snap?.id;
    const expected = snap([first], true);
    assert.ok(expected);
    for (const handle of [true, false]) {
        assert.equal(snap([first, second], handle), expected);
        assert.equal(snap([second, first], handle), expected);
    }
    second.components[0]!.data.y = 15;
    assert.equal(snap([first, second], false), snap([second], false));
});

test('rails, pipes, and walls share capture and release ranges for anchors and whole connectors', () => {
    for (const foxholeKey of ['railtracksplinefoundation', 'facilitypipe', 'barbedwirewallspline']) {
        const moving = pipe('moving', 0), target = pipe('target', 0);
        Object.assign(moving.components[1]!.data, { foxholeKey, endX: 500, endRotation: 0 });
        Object.assign(target.components[1]!.data, { foxholeKey, endX: 500, endRotation: 0 });
        target.components[0]!.data.x = 500;
        const move = (offset: number, anchor: boolean, previousSnapId?: string, phase: 'preview' | 'commit' = 'preview',
            snappingEnabled = true, retainInitialConnection = false) => finalizeFoxholeSceneV2Transform({
            contractVersion: 1, entityId: moving.entityId, previousSnapId, snappingEnabled,
            interaction: anchor ? 'transform' : 'planar-translation',
            transform: { x: anchor ? 0 : -offset, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
            ...(anchor ? { geometryGesture: { phase, handleId: 'end', snappingEnabled,
                worldPoint: { x: 500 - offset, y: 0, z: 0 }, hoveredEntityIds: [] } } : {}),
            context: { contractVersion: 1, entities: [moving, target], viewport: { renderScale: 3 }, settings: {
                'nixie.scene.snapFeedback': true, 'nixie.scene.snapDebug': true,
                'nixie.scene.retainInitialConnection': retainInitialConnection,
                'nixie.foxhole-planner.socket.minimum-capture': '30', 'nixie.foxhole-planner.socket.maximum-capture': '70',
                'nixie.foxhole-planner.socket.release-buffer': '10',
            } },
        });
        for (const anchor of [false, true]) {
            const acquired = move(39, anchor);
            assert.ok(acquired.snap, foxholeKey);
            const captureProbes = acquired.snapDebug?.probes.filter(probe => probe.capture > 0);
            assert.ok(captureProbes?.length && captureProbes.every(probe => probe.capture === 40), foxholeKey);
            assert.ok(acquired.snapDebug?.probes.some(probe => probe.release === 50), foxholeKey);
            assert.equal(move(41, anchor).snap, undefined, foxholeKey);
            assert.deepEqual(move(49, anchor, acquired.snap.id, 'commit').snap, acquired.snap, foxholeKey);
            assert.equal(move(51, anchor, acquired.snap.id).snap, undefined, foxholeKey);
            assert.equal(move(39, anchor, acquired.snap.id, 'commit', false).snap, undefined, foxholeKey);
        }
        Object.assign(moving.components[1]!.data, { endAttachmentNodeId: target.entityId, endAttachmentSocketName: 'BackSocket' });
        for (const phase of ['preview', 'commit'] as const) {
            assert.ok(move(49, true, undefined, phase, true, true).snap, foxholeKey);
            assert.equal(move(51, true, undefined, phase, true, true).snap, undefined, foxholeKey);
        }
        Object.assign(target.components[1]!.data, { startAttachmentNodeId: moving.entityId, startAttachmentSocketName: 'FrontSocket' });
        assert.equal(move(0, false).snap, undefined, `${foxholeKey} does not snap to an endpoint that follows it`);
    }
});

test('picking up a connected pipe anchor starts inside release tolerance before any new capture', () => {
    const moving = pipe('pipe', 0);
    const facility = structure('facility', 100);
    facility.components[1]!.data.assetId = 'facilitytransferliquid';
    const input = assets.facilitytransferliquid!.buildSockets.find(socket => socket.name === 'PipeInput0')!;
    const [x, y, z] = createFoxholeSpatialProjection([facility]).toWorld(facility, [input.x, input.y, input.z ?? 0]);
    Object.assign(moving.components[1]!.data, { startAttachmentNodeId: facility.entityId, startAttachmentSocketName: input.name,
        startX: x, startY: y, startZ: z, endX: x - 100, endY: y });
    const move = (offset: number, initial: boolean, phase: 'preview' | 'commit', snappingEnabled = true, rawOffset?: number) => finalizeFoxholeSceneV2Transform({
        contractVersion: 1, entityId: moving.entityId, interaction: 'transform',
        transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        geometryGesture: { phase, handleId: 'start', snappingEnabled, worldPoint: { x: x - offset, y, z }, hoveredEntityIds: [] },
        context: { contractVersion: 1, entities: [moving, facility], viewport: { renderScale: 0.05 },
            settings: { 'nixie.scene.snapFeedback': true, 'nixie.scene.snapDebug': true, 'nixie.scene.retainInitialConnection': initial,
                ...(rawOffset === undefined ? {} : { 'nixie.scene.rawAnchorPoint': `${x - rawOffset},${y}` }) } },
    });
    for (const phase of ['preview', 'commit'] as const) {
        const held = move(65, true, phase);
        assert.ok(held.snap);
        assert.deepEqual(held.snapDebug?.probes.find(probe => probe.release !== undefined),
            { ...held.snap.points[0], capture: 0, release: 70 });
        const released = move(71, true, phase);
        assert.equal(released.snap, undefined);
        const detach = released.transaction?.operations.find(op => op.entityId === moving.entityId && op.op === 'patch');
        assert.ok(detach?.op === 'patch' && detach.unset?.includes('startAttachmentNodeId'));
        assert.ok(move(73, true, phase, true, 65).snap, 'a grid point outside release cannot break the lock early');
        const rawReleased = move(65, true, phase, true, 73);
        assert.equal(rawReleased.snap, undefined, 'a grid point inside release cannot keep the lock past the ring');
        assert.deepEqual(rawReleased.transaction?.operations, move(65, false, phase).transaction?.operations,
            'after release, the endpoint falls back to grid placement');
        assert.equal(move(65, false, phase).snap, undefined, 'returning to the release-only range does not reacquire');
        assert.equal(move(65, true, phase, false).snap, undefined, 'Shift bypasses the pickup lock');
        assert.ok(move(40, false, phase).snap, 'returning to capture can reacquire');
    }
});

test('underground pipe snapping checks actual socket elevation in preview and commit', () => {
    const underground = pipe('underground', 0);
    const host = structure('host', 0);
    const target = structure('target', 0);
    const back = assets.facilitypipe!.buildSockets.find(s => s.name === 'BackSocket')!;
    const front = assets.facilitypipe!.buildSockets.find(s => s.name === 'FrontSocket')!;
    const run = 640;
    for (const [entity, socket, x] of [[host, front, 0], [target, back, run]] as const) {
        entity.components[1]!.data.assetId = 'facilitypipe';
        Object.assign(entity.components[0]!.data, { x: x - socket.x, y: -socket.y });
        entity.components.push({ ownerId: 'nixie.core', componentId: 'spatial-transform', version: 1,
            definitionAvailable: true, data: { elevation: -(socket.z ?? 0) } });
    }
    Object.assign(underground.components[1]!.data, { foxholeKey: 'facilitypipeunderground', startX: 0, endX: run,
        minLength: 160, maxLength: run, endRotation: 0, startAttachmentNodeId: host.entityId, startAttachmentSocketName: front.name });
    const context = { contractVersion: 1 as const, entities: [underground, host, target] };
    for (const rise of [128, 384, -384, 0]) {
        host.components.at(-1)!.data.elevation = -(front.z ?? 0) - rise;
        host.revision++;
        const expected = Math.abs(rise) <= 128;
        for (const phase of ['preview', 'commit'] as const) {
            const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: underground.entityId,
                interaction: 'placement', transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }, context,
                geometryGesture: { phase, handleId: 'end', snappingEnabled: true, worldPoint: { x: run, y: 0, z: 0 },
                    hoveredEntityIds: [target.entityId] } });
            const linked = result.transaction?.operations.some(op => op.op === 'patch'
                && op.entityId === underground.entityId && op.set?.endAttachmentNodeId === target.entityId);
            assert.equal(!!linked, expected, phase + ' rise ' + rise);
        }
        // An existing link must update in both views as its host moves.
        const spline = underground.components[1]!;
        const placed = { ...underground, components: [underground.components[0]!, { ...spline, data: {
            ...spline.data, endAttachmentNodeId: target.entityId, endAttachmentSocketName: back.name,
        } }] };
        const plan = renderFoxholeSceneV2Entity(placed, { contractVersion: 1, entities: [placed, host, target] });
        assert.ok(plan.root.kind === 'group');
        assert.equal(plan.root.children.some(node => (node.kind === 'mesh' || node.kind === 'sprite')
            && node.tint === SPLINE_PATH_INVALID_TINT), !expected, 'planar rise ' + rise);
        assert.equal(plan.spatial?.modelMaterial?.color === FOXHOLE_SPATIAL_INVALID_COLOR, !expected, 'spatial rise ' + rise);
    }
});

test('an underground pipe keeps the snapped second endpoint facing in both render modes', () => {
    const underground = pipe('underground', 0);
    const target = structure('target', 400);
    target.components[1]!.data.assetId = 'facilitypipe';
    const socket = assets.facilitypipe!.buildSockets.find(socket => socket.name === 'BackSocket')!;
    const transform = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
    for (const rotation of [Math.PI / 2, -Math.PI / 2]) {
        target.components[0]!.data.rotation = rotation;
        const [x, y] = createFoxholeSpatialProjection([target]).toWorld(target, [socket.x, socket.y, socket.z ?? 0]);
        const facing = rotation + socket.rotation;
        const heading = facing + Math.PI;
        const component = underground.components[1]!;
        Object.assign(component.data, { foxholeKey: 'facilitypipeunderground', startX: x + 300 * Math.cos(facing),
            startY: y + 300 * Math.sin(facing), startRotation: heading, endX: x, endY: y, endRotation: 0 });
        for (const phase of ['preview', 'commit'] as const) {
            const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: underground.entityId,
                interaction: 'placement', transform, context: { contractVersion: 1, entities: [underground, target] },
                geometryGesture: { phase, handleId: 'end', snappingEnabled: true, worldPoint: { x, y }, hoveredEntityIds: [target.entityId],
                    connectionTarget: { entityId: target.entityId, portId: 'backsocket' } } });
            const patch = result.transaction?.operations.find(op => op.op === 'patch' && op.entityId === underground.entityId);
            assert.ok(patch?.op === 'patch');
            const data = { ...component.data, ...patch.set } as unknown as FoxholeSceneV2SplineConnectorData;
            assert.equal(data.endAttachmentNodeId, target.entityId);
            assert.ok(Math.cos(data.endRotation - heading) > 0.999999, `${phase} snap heading`);
            const placed = { ...underground, components: [underground.components[0]!, { ...component, data: { ...component.data, ...patch.set } }] };
            const context = { contractVersion: 1 as const, entities: [placed, target] };
            const flat = resolveFoxholeSceneV2SplineAttachments(placed, data, context, assets);
            const spatial = resolveFoxholeSpatialSplineAttachments(placed, data, context, assets);
            assert.ok(Math.cos(flat.endRotation - heading) > 0.999999, `${phase} flat heading`);
            assert.ok(Math.cos(spatial.endRotation - heading) > 0.999999, `${phase} spatial heading`);
        }
    }
});

test('first power-line snap points the 3-metre preview out of the selected socket', () => {
    const line = pipe('line', 0), building = structure('building', 500);
    Object.assign(line.components[1]!.data, { foxholeKey: 'powerline', minLength: 3.2, endX: 32, endY: 0 });
    building.components[1]!.data.assetId = 'facilityrefinery1';
    const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: line.entityId,
        interaction: 'placement', transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        geometryGesture: { phase: 'preview', handleId: 'start', snappingEnabled: true,
            worldPoint: { x: 500, y: 100 }, hoveredEntityIds: [building.entityId],
            connectionTarget: { entityId: building.entityId, portId: 'powersocket' } },
        context: { contractVersion: 1, entities: [line, building] } });
    const patch = result.transaction?.operations.find(op => op.entityId === line.entityId);
    assert.ok(patch?.op === 'patch');
    const { startX, startY, startRotation, endX, endY } = { ...line.components[1]!.data, ...patch.set };
    assert.equal(patch.set?.startAttachmentSocketName, 'PowerSocket');
    assert.ok(Math.abs(Number(endX) - Number(startX) - 96 * Math.cos(Number(startRotation))) < 1e-6);
    assert.ok(Math.abs(Number(endY) - Number(startY) - 96 * Math.sin(Number(startRotation))) < 1e-6);
    assert.equal(patch.set?.minLength, undefined);
});

test('moving within the same power socket capture range preserves both spatial preview endpoints', () => {
    const line = pipe('line', 0), building = structure('building', 500);
    Object.assign(line.components[1]!.data, { foxholeKey: 'powerline', minLength: 3.2, endX: 32 });
    building.components[1]!.data.assetId = 'facilityrefinery1';
    const terminal = assets.facilityrefinery1!.buildSockets.find(socket => socket.name === 'PowerSocket')!;
    const [portX, portY, portZ] = createFoxholeSpatialProjection([building]).toWorld(building, [terminal.x, terminal.y, terminal.z ?? 0]);
    function preview(x: number, y: number, z?: number) {
        const transform = { x, y, rotation: 0, scaleX: 1, scaleY: 1 };
        const draft = withFoxholeSceneV2TransformProposal(line, transform, z ?? portZ);
        const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: line.entityId,
            interaction: 'placement', transform,
            geometryGesture: { phase: 'preview', handleId: 'start', snappingEnabled: true, worldPoint: { x, y, z },
                hoveredEntityIds: [building.entityId] },
            context: { contractVersion: 1, entities: [draft, building] } });
        const patch = result.transaction?.operations.find(op => op.entityId === line.entityId && op.op === 'patch');
        assert.ok(patch?.op === 'patch');
        assert.equal(patch.set?.startAttachmentSocketName, 'PowerSocket');
        const placed = withFoxholeSceneV2TransformProposal(draft, result.transform, result.transform.elevation);
        const geometry = { ...draft.components[1]!.data, ...patch.set };
        const projection = createFoxholeSpatialProjection([placed, building]);
        return projection.toWorld(placed, [Number(geometry.endX), Number(geometry.endY), 0]);
    }
    const first = preview(portX - 10, portY - 10, portZ - 10);
    const second = preview(portX + 15, portY + 15, portZ + 10);
    assert.ok(first.every((value, axis) => Math.abs(value - second[axis]!) < 1e-6), `${first} moved to ${second}`);
    const withoutSurfaceHeight = preview(portX + 15, portY + 15);
    assert.ok(first.every((value, axis) => Math.abs(value - withoutSurfaceHeight[axis]!) < 1e-6),
        `missing surface height moved the free end from ${first} to ${withoutSurfaceHeight}`);
});

test('fire suppression retires the shared wall on both pieces but still accepts a pipeline', () => {
    for (const tier of [2, 3]) {
        const id = 'fortflamet' + tier;
        const room = structure('room', 0);
        room.components[1]!.data.assetId = id;
        const ramp = structure('ramp', 0);
        ramp.components[0]!.data.y = 160;
        ramp.components[1]!.data.assetId = 'fortrampt' + tier;
        const context = { contractVersion: 1 as const, entities: [room, ramp], settings: {} };
        const hidden = (entity: NixieComponentEntitySnapshotV1) =>
            renderFoxholeSceneV2Entity(entity, context).spatial?.hiddenModelNodes ?? [];
        const closed = [hidden(room), hidden(ramp)];
        const local = 'FortCommon:RightFortSocket', peer = 'FortCommon:LeftFortSocket';
        room.components[2]!.data.attachments = [{ localSocketName: local, targetEntityId: 'ramp', targetSocketName: peer }];
        ramp.components[2]!.data.attachments = [{ localSocketName: peer, targetEntityId: 'room', targetSocketName: local }];
        room.revision++;
        ramp.revision++;
        assert.deepEqual([hidden(room), hidden(ramp)], closed);
        const transform = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
        const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: 'room', interaction: 'exchange', transform, context });
        for (const entity of context.entities) {
            const patch = result.transaction?.operations.find(op => op.entityId === entity.entityId && op.componentId === 'socket-attachments');
            assert.ok(patch?.op === 'patch');
            assert.deepEqual(patch.set?.attachments, []);
        }
        assert.ok(!assets[id]!.buildSockets.some(s => s.name.endsWith('RightFortSocket')));
        for (const side of ['Front', 'Back', 'Left', 'Right']) {
            const hasSide = (key: string) => assets[key]!.buildSockets.some(s => s.name.endsWith(side + 'FortSocket'));
            assert.equal(hasSide('engineroomt' + tier), true);
            assert.equal(hasSide(id), side !== 'Right');
        }
        const input = assets[id]!.buildSockets.find(s => s.name.startsWith('PipeInput'))!;
        const moving = pipe('pipe', 0);
        const [x, y, z] = createFoxholeSpatialProjection([room]).toWorld(room, [input.x, input.y, input.z ?? 0]);
        const snap = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: 'pipe', interaction: 'placement', transform,
            geometryGesture: { phase: 'commit', handleId: 'start', snappingEnabled: true, worldPoint: { x, y, z }, hoveredEntityIds: [] },
            context: { contractVersion: 1, entities: [moving, room] } });
        const link = snap.transaction?.operations.find(op => op.entityId === 'pipe' && op.op === 'patch');
        assert.ok(link?.op === 'patch');
        assert.equal(link.set?.startAttachmentSocketName, input.name);
        assert.equal(link.set?.startAttachmentNodeId, room.entityId);
    }
});

test('pipe branches use both live host anchors for side snaps, bindings and subsequent moves', () => {
    const high = pipe('high', -300), low = pipe('low', 300);
    Object.assign(high.components[1]!.data, { endX: 0, endZ: 72 });
    Object.assign(low.components[1]!.data, { endX: 600 });
    const parent = withFoxholeSceneV2TransformProposal(pipe('parent', 0), {}, 121);
    const host = parent.components.find(c => c.componentId === 'spline-connector')!.data;
    Object.assign(host, { startAttachmentNodeId: 'high', startAttachmentSocketName: 'FrontSocket',
        endAttachmentNodeId: 'low', endAttachmentSocketName: 'BackSocket' });
    for (const sign of [-1, 1]) {
        const transform = { x: 150, y: sign * 10, rotation: 0, scaleX: 1, scaleY: 1 };
        const draft = withFoxholeSceneV2TransformProposal(pipe('branch', 0), transform, 48);
        const context = { contractVersion: 1 as const, entities: [high, low, parent, draft],
            settings: { 'nixie.scene.snapFeedback': true, 'foxhole.debug.structure.pipeSockets': true } };
        const name = sign < 0 ? 'LeftSocket' : 'RightSocket';
        for (const phase of ['preview', 'commit'] as const) {
            const result = finalizeFoxholeSceneV2Transform({
                contractVersion: 1, entityId: draft.entityId, interaction: 'placement', transform, groundElevation: 48,
                geometryGesture: { phase, handleId: 'start', snappingEnabled: true,
                    worldPoint: { x: 150, y: sign * 10, z: 48 }, hoveredEntityIds: [parent.entityId] }, context });
            const patch = result.transaction?.operations.find(op => op.entityId === draft.entityId);
            assert.ok(patch?.op === 'patch');
            assert.equal(patch.set?.startAttachmentSocketName, name);
            assert.equal(result.transform.elevation, 36);
            assert.equal(result.snap?.points[0]?.z, 36);
        }
        const branch = draft.components.find(c => c.componentId === 'spline-connector')!.data;
        Object.assign(branch, { startAttachmentNodeId: 'parent', startAttachmentSocketName: name,
            endX: 0, endY: sign * 180, endRotation: -sign * Math.PI / 2 });
        const byId = new Map(context.entities.map(entity => [entity.entityId, entity]));
        const anchors = splineJunctionAnchors(draft, byId);
        assert.deepEqual(anchors, ['high', 'low']);
        const inputs = [draft, parent, ...anchors.map(id => byId.get(id)!)];
        for (const endZ of [72, 96]) {
            Object.assign(high.components[1]!.data, { endZ, endX: endZ - 72 });
            const marker = renderFoxholeSceneV2Entity(parent, context).spatial?.markers?.find(m => m.point[1] * sign > 0);
            assert.ok(marker);
            const node = renderFoxholeSceneV2Entity(draft, { ...context, entities: inputs }).spatial?.nodes[0];
            assert.ok(node?.kind === 'model-path');
            assert.deepEqual(node.endpointBindings?.start?.point, marker.point);
            assert.equal(node.points[2]! + 48, endZ / 2);
        }
        Object.assign(high.components[1]!.data, { endZ: 72, endX: 0 });
    }
});

test('both rail gauges snap either branch end to the live grade between elevated anchors', () => {
    for (const key of ['railtracksplinebiarc', 'smallrailtracksplinebiarc']) {
        for (const role of ['start', 'end'] as const) {
            const track = (id: string, startX: number, endX: number) => {
                const entity = pipe(id, startX);
                Object.assign(entity.components[1]!.data, { foxholeKey: key, endX, endRotation: 0 });
                return entity;
            };
            const high = track('high', -300, 0), low = track('low', 500, 800);
            Object.assign(high.components[1]!.data, { endZ: 72 });
            Object.assign(low.components[1]!.data, { startZ: 32 });
            const host = withFoxholeSceneV2TransformProposal(track('host', 0, 500), {}, 121);
            Object.assign(host.components.find(c => c.componentId === 'spline-connector')!.data, {
                startAttachmentNodeId: 'high', startAttachmentSocketName: 'FrontSocket',
                endAttachmentNodeId: 'low', endAttachmentSocketName: 'BackSocket' });
            const branch = track('branch', 250, 750);
            const transform = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
            Object.assign(branch.components[1]!.data, role === 'start' ? { startY: 5, endY: 180 }
                : { startX: 750, startY: 180, startRotation: Math.PI, endX: 250, endY: 5, endRotation: Math.PI });
            const context = { contractVersion: 1 as const, entities: [high, low, host, branch],
                settings: { 'nixie.scene.snapFeedback': true } };
            for (const phase of ['preview', 'commit'] as const) {
                const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: branch.entityId,
                    transform, context,
                    geometryGesture: { phase, handleId: role, snappingEnabled: true,
                        worldPoint: { x: 250, y: 5, z: 52 }, hoveredEntityIds: [host.entityId] } });
                const endpoint = result.transaction?.operations.find(op => op.entityId === branch.entityId);
                const reciprocal = result.transaction?.operations.find(op => op.entityId === host.entityId);
                assert.ok(endpoint?.op === 'patch' && reciprocal?.op === 'add', key + ' ' + role);
                assert.equal(endpoint.set?.[role + 'AttachmentSocketName'], 'RailPath-5000-f');
                assert.equal(result.snap?.points[0]?.z, 52);
                if (phase === 'preview') continue;
                Object.assign(branch.components[1]!.data, endpoint.set);
                branch.components = withFoxholeSceneV2TransformProposal(branch, { ...transform, ...result.transform }, result.transform.elevation).components;
                host.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'socket-attachments', version: 1,
                    definitionAvailable: true, data: reciprocal.data });
            }
            const byId = new Map(context.entities.map(entity => [entity.entityId, entity]));
            const anchors = splineJunctionAnchors(branch, byId);
            assert.deepEqual(anchors, ['high', 'low']);
            const inputs = [branch, host, ...anchors.map(id => byId.get(id)!)];
            for (const endZ of [72, 96]) {
                Object.assign(high.components[1]!.data, { endZ });
                const span = renderFoxholeSceneV2Entity(branch, { ...context, entities: inputs }).spatial?.nodes.find(node => node.id === 'rail-span');
                assert.ok(span?.kind === 'model-path');
                const z = (endZ + 32) / 2;
                assert.deepEqual(span.endpointBindings?.[role], { entityId: host.entityId, point: [250, 0, z - 121] });
                const elevation = Number(branch.components.find(c => c.componentId === 'spatial-transform')?.data.elevation ?? 0);
                assert.equal((role === 'start' ? span.points[2] : span.points.at(-1))! + elevation, z);
            }
        }
    }
});

test('exchanging a rail keeps its authored ends and links without snapping to a nearby free end', () => {
    const tracks = Object.entries(assets).filter(([, asset]) => asset.connector?.behavior?.railTrack);
    assert.ok(tracks.length);
    for (const [foxholeKey, asset] of tracks) {
        const { items } = listFoxholeSceneV2Products({ contractVersion: 1, query: '', offset: 0, limit: 1,
            scope: { kind: 'product', id: 'asset.' + foxholeKey } });
        const product = parseNixieComponentProductV1(items[0]!.product);
        const preserve = product.exchange!.preserve!.find(c => c.componentId === 'spline-connector')!.propertyIds!;
        for (const field of ['startZ', 'endZ', 'startFixedRailEnd', 'endFixedRailEnd']) assert.ok(preserve.includes(field));
        const track = (id: string, x: number) => {
            const entity = pipe(id, x);
            Object.assign(entity.components[1]!.data, createFoxholeSceneV2SplineProductData(foxholeKey, asset.connector!),
                { startX: x, startY: 0, startRotation: 0, endX: x + 320, endY: 0, endRotation: 0 });
            return entity;
        };
        const left = track('left', -320), middle = track('middle', 0), near = track('near', 321);
        Object.assign(middle.components[1]!.data, { startAttachmentNodeId: 'left', startAttachmentSocketName: 'FrontSocket' });
        Object.assign(left.components[1]!.data, { endAttachmentNodeId: 'middle', endAttachmentSocketName: 'BackSocket' });
        const entities = [left, middle, near];
        const before = structuredClone(entities);
        for (const snappingEnabled of [true, false]) {
            const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: 'middle', interaction: 'exchange',
                transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }, snappingEnabled, context: { contractVersion: 1, entities } });
            assert.deepEqual(result.transform, { x: 0, y: 0 }, foxholeKey);
            assert.equal(result.transaction, undefined, foxholeKey);
            assert.deepEqual(entities, before);
        }
    }
});
