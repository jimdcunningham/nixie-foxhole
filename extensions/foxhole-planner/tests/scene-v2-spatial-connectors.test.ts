import type { NixieSpatialNodeV1 } from '@nixiejs/extension-sdk/scene-v2';
import { parseNixieExtensionRenderPlanV1, parseNixieSpatialPlanV1, SPLINE_PATH_INVALID_TINT } from '@nixiejs/extension-sdk/scene-v2';
import { renderFoxholeSpatialConnector } from '../src/scene-v2-spatial-connectors.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { listFoxholeSceneV2Products } from '../src/scene-v2-products.ts';
import { renderFoxholeSceneV2Entity } from '../src/scene-v2-renderers.ts';
import assets from '../src/scene-v2-assets-node.ts';
import { createFoxholeSpatialProjection } from '../src/scene-v2-spatial-transforms.ts';
import { resolveFoxholeSpatialSplineAttachments } from '../src/scene-v2-spatial-attachments.ts';
import type { NixieComponentEntitySnapshotV1 as Entity } from '@nixiejs/extension-sdk/scene-v2';
import type { FoxholeSceneV2SplineConnectorData } from '../src/scene-v2-spline-connectors.ts';
import { FOXHOLE_POWERLINE_INVALID_COLOR } from '../src/powerline-stroke.ts';
import { FOXHOLE_SPATIAL_INVALID_COLOR } from '../src/scene-v2-tint.ts';
import { connectorSlopeLimit } from '../src/connector-slope.ts';
import { collectFoxholeInvalidPlacements } from '../src/structure-placement.ts';
import { createFoxholeSceneV2SplineProductData } from '../src/scene-v2-connector-products.ts';
import { isFoxholeReferenceRoad } from '../src/connector-behavior.ts';
import { isTrenchConnector, isTrenchConnectorBuildSite } from '../src/trench-connector.ts';

test('trench build-site slope follows the direct upgrade only when the site has no native limit', () => {
    const key = 'trenchconnectorbuildsite', site = assets[key]!;
    const target = site.statistics!.upgradeCodeName!.toLowerCase();
    const built = assets[target]!;
    const catalog = { [key]: site, [target]: { ...built, connector: { ...built.connector!, maxSlopeAngleDeg: 12 } } };
    assert.equal(connectorSlopeLimit(key, catalog), 12);
    assert.equal(connectorSlopeLimit(key, { [key]: site }), undefined);
    assert.equal(connectorSlopeLimit(key, { ...catalog, [key]: { ...site, connector: { ...site.connector!, maxSlopeAngleDeg: 0 } } }), 0);
});

test('authored connector slope limits apply uphill and downhill independently of horizontal reach', () => {
    const catalog = new Map(Object.entries(assets));
    for (const [id, asset] of Object.entries(assets)) {
        if (!asset.connector?.spline || asset.isDestroyed || asset.isBreached) continue;
        if (isFoxholeReferenceRoad(id)) {
            assert.equal(connectorSlopeLimit(id, assets), undefined);
            continue;
        }
        const limit = connectorSlopeLimit(id, assets);
        if (isTrenchConnector(id)) assert.equal(limit, 15, id);
        else assert.equal(limit, asset.connector.maxSlopeAngleDeg, id);
        const data = createFoxholeSceneV2SplineProductData(id, asset.connector);
        const span: Entity = { entityId: 'span', revision: 1, components: [
            { ownerId: 'nixie.foxhole-planner', componentId: 'spline-connector', version: 1, definitionAvailable: true, data },
            { ownerId: 'nixie.core', componentId: 'transform', version: 1, definitionAvailable: true,
                data: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 } },
        ] };
        const run = Number(data.maxLength);
        const invalid = (rise: number) => {
            Object.assign(data, { startZ: 32, endX: run, endZ: 32 + rise });
            const plan = renderFoxholeSceneV2Entity(span, { contractVersion: 1, entities: [span] });
            const spatial = plan.spatial?.modelMaterial?.color === FOXHOLE_SPATIAL_INVALID_COLOR;
            const diagnostic = collectFoxholeInvalidPlacements([span], catalog).diagnosticFor('span');
            assert.equal(diagnostic?.key === 'TooSteep', spatial, id + ' active-only slope warning agrees with tint');
            if (spatial) assert.ok(diagnostic?.detail?.includes('for this structure is ' + limit + ' deg.'), id);
            if (isTrenchConnectorBuildSite(id)) {
                const mesh = plan.root.children.find(node => node.id === 'trench-dig-site');
                assert.ok(mesh?.kind === 'mesh');
                assert.equal(mesh.tint === 0xff4444, spatial, 'planar and spatial dig-site warnings agree');
            }
            return spatial;
        };
        if (limit === undefined) {
            assert.equal(invalid(run), false, id + ' has no authored slope');
            continue;
        }
        const boundary = run * Math.tan(limit * Math.PI / 180);
        for (const sign of [-1, 1]) {
            assert.equal(invalid(sign * boundary), false, id + ' exactly at limit');
            assert.equal(invalid(sign * (boundary + 1)), true, id + ' over limit');
        }
    }
});

test('one active trench reports geometry, road crossing reach and slope without a committed invalid ID', () => {
    const catalog = new Map(Object.entries(assets));
    const key = 'trenchconnectorbuildsite';
    const data = createFoxholeSceneV2SplineProductData(key, assets[key]!.connector!);
    const span: Entity = { entityId: 'preview', revision: 1, components: [
        { ownerId: 'nixie.foxhole-planner', componentId: 'spline-connector', version: 1, definitionAvailable: true, data },
        { ownerId: 'nixie.core', componentId: 'transform', version: 1, definitionAvailable: true,
            data: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 } },
    ] };
    const placed = collectFoxholeInvalidPlacements([], catalog);
    const preview = (x: number, endRotation = 0, z = 0) => {
        Object.assign(data, { startX: 0, startY: 0, startZ: 0, startRotation: 0, endX: x, endY: 0, endZ: z, endRotation });
        const result = collectFoxholeInvalidPlacements([span], catalog, undefined, undefined, undefined,
            { entityId: span.entityId, entities: [], invalid: placed });
        assert.equal(result.size, 0, 'geometry alone does not change ordinary overlap membership');
        return result;
    };
    assert.equal(preview(79).diagnosticFor('preview')?.key, 'ConnectorTooShort');
    assert.equal(preview(80).diagnosticFor('preview'), undefined);
    assert.equal(preview(128, Math.PI).diagnosticFor('preview')?.key, 'ConnectorConfigurationInvalid');
    const long = preview(300);
    assert.equal(long.diagnosticFor('preview')?.key, 'ConnectorTooLong');
    assert.equal(long.diagnosticFor('preview', true), undefined);
    assert.equal(preview(641).diagnosticFor('preview', true)?.key, 'ConnectorTooLong');
    assert.equal(preview(128, 0, 128).diagnosticFor('preview')?.detail,
        'Slope is 45.00 deg. (Max allowed for this structure is 15 deg.)');
    data.startAttachmentNodeId = 'snap';
    assert.equal(preview(128, 0, -128).diagnosticFor('preview')?.detail,
        'Slope is 45.00 deg. (Max allowed for this connection is 15 deg.)');
    delete data.startAttachmentNodeId;
    assert.equal(preview(128).diagnosticFor('preview'), undefined);
    delete data.foxholeKey;
    assert.equal(preview(128).diagnosticFor('preview'), undefined, 'ignore incomplete components');
});

function product(id: string, x = 0, y = 0): Entity {
    const template = listFoxholeSceneV2Products({ contractVersion: 1, query: id, offset: 0, limit: 100 }).items.find(item => item.product.id === `asset.${id}`)!.product;
    return { entityId: id, revision: 1, components: [...template.components.map(component => ({ ...component, definitionAvailable: true,
        data: structuredClone(component.data) })), { ownerId: 'nixie.core', componentId: 'transform', version: 1, definitionAvailable: true,
        data: { x, y, rotation: 0, scaleX: 1, scaleY: 1 } }] };
}
test('catalog power spans keep their gauge and scale the wind response with reach', () => {
    const cables = Object.entries(assets).filter(([, asset]) => asset.connector?.behavior?.powerline);
    assert.ok(cables.length);
    for (const [id] of cables) {
        const cable = product(id);
        const data = cable.components.find(component => component.componentId === 'spline-connector')!.data;
        const preview = (length: number) => {
            data.endX = length;
            const plan = parseNixieExtensionRenderPlanV1(renderFoxholeSceneV2Entity(cable));
            const tube = plan.spatial?.nodes[0];
            assert.ok(tube?.kind === 'tube' && tube.motion?.kind === 'spring-sway', id);
            assert.equal(tube.radius * 2 / 32, 0.05, 'BPPowerLine.Cable_GEN_VARIABLE.CableWidth is 5 cm');
            assert.ok(tube.motion.amplitude > 0 && tube.motion.amplitude / 32 <= 0.4);
            return tube.motion.amplitude;
        };
        const initial = preview(Number(data.endX));
        const short = preview(Number(data.minLength));
        const long = preview(Number(data.maxLength));
        assert.ok(long / 32 >= 0.3, 'long spans have room to move in a strong crosswind');
        assert.ok(short < initial && initial < long, id);
        assert.equal(preview(Number(data.maxLength) + 1), long, 'an invalid preview cannot inflate the cable');
    }
});

test('power cable follows real pole and facility sockets, retains heights and regenerates after moving the facility', () => {
    const pole = product('powerpole'), facility = product('facilitypowerdiesel', 500, 160), cable = product('powerline');
    const spline = cable.components.find(component => component.componentId === 'spline-connector')!.data;
    Object.assign(spline, { startAttachmentNodeId: pole.entityId, startAttachmentSocketName: 'PowerSocket',
        endAttachmentNodeId: facility.entityId, endAttachmentSocketName: 'PowerSocket' });
    const entities = [pole, facility, cable], before = structuredClone(entities);
    const render = () => renderFoxholeSceneV2Entity(cable, { contractVersion: 1, entities }).spatial!.nodes[0]!;
    const node = render(), start = assets.powerpole!.buildSockets.find(socket => socket.name.includes('PowerSocket'))!;
    const end = assets.facilitypowerdiesel!.buildSockets.find(socket => socket.name.includes('PowerSocket'))!;
    assert.equal(node.kind, 'tube');
    assert.equal(node.color, 0x191919, 'the two attached hosts do not invalidate their own cable');
    assert.equal(node.motion?.kind, 'spring-sway');
    assert.ok(node.motion);
    assert.deepEqual(node.points.slice(0, 3), [start.x, start.y, start.z]);
    assert.deepEqual(node.points.slice(-3), [500 + end.x, 160 + end.y, end.z]);
    assert.deepEqual(node.endpointBindings, {
        start: { entityId: pole.entityId, point: [start.x, start.y, start.z] },
        end: { entityId: facility.entityId, point: [end.x, end.y, end.z] },
    });
    assert.ok(node.points[50]! < (start.z! + end.z!) / 2, 'the midpoint sags below the endpoint interpolation');
    assert.deepEqual(entities, before, 'the render plan never persists derived or physics state');
    facility.components.find(component => component.componentId === 'transform')!.data.x = 700;
    const moved = render();
    assert.equal(moved.kind, 'tube');
    assert.equal(moved.points.at(-3), 700 + end.x);
    assert.equal(moved.radius, node.radius);
    assert.equal(moved.motion?.phase, node.motion.phase);
    assert.ok(moved.motion && moved.motion.amplitude >= node.motion.amplitude && moved.motion.amplitude / 32 <= 0.4);
    facility.components.find(component => component.componentId === 'transform')!.data.x = 500;
    const obstacle = product('facilitypowerdiesel', (start.x + 500 + end.x) / 2, (start.y + 160 + end.y) / 2);
    obstacle.entityId = 'obstacle';
    entities.push(obstacle);
    const blocked = render();
    assert.equal(blocked.kind, 'tube');
    assert.equal(blocked.kind === 'tube' && blocked.color, 0x641b27,
        'an unrelated authored footprint invalidates the 3D cable');
    const planar = renderFoxholeSceneV2Entity(cable, { contractVersion: 1, entities }).root.children
        .find(candidate => candidate.kind === 'graphics');
    assert.ok(planar?.kind === 'graphics');
    assert.equal(planar.commands.find(command => command.op === 'stroke')?.color, FOXHOLE_POWERLINE_INVALID_COLOR);
});

test('power structures only advertise sockets with free connection slots', () => {
    const subject = product('powerbox');
    const sockets = subject.components.find(component => component.componentId === 'socket-attachments')!;
    const ports = () => renderFoxholeSceneV2Entity(subject).selectionGeometry?.connectionPorts?.points ?? [];
    const freePort = ports().find(port => port.id === 'powersocket');
    assert.ok(freePort);
    const limit = assets.powerbox!.powerSocketMaxConnections!;
    const rows = Array.from({ length: limit }, (_, index) =>
        ({ localSocketName: 'PowerSocket', targetEntityId: `cable-${index}`, targetSocketName: 'BackSocket' }));
    sockets.data.attachments = rows.slice(1);
    assert.ok(ports().some(port => port.id === freePort.id));
    sockets.data.attachments = rows;
    assert.ok(!ports().some(port => port.id === freePort.id));
    sockets.data.attachments = rows.slice(1);
    assert.ok(ports().some(port => port.id === freePort.id), 'removing a cable reopens the port');
});

test('spatial socket projection handles parent elevation, tilt, and connector scale without changing 2D state', () => {
    const pole = product('powerpole'), cable = product('powerline');
    const parent: Entity = { entityId: 'parent', revision: 1, components: [
        { ownerId: 'nixie.core', componentId: 'spatial-transform', version: 1, definitionAvailable: true, data: { elevation: 100, rotationX: Math.PI / 2, scaleZ: 2 } },
    ] };
    pole.components.push({ ownerId: 'nixie.core', componentId: 'hierarchy', version: 1, definitionAvailable: true, data: { parentId: 'parent' } });
    cable.components.push({ ownerId: 'nixie.core', componentId: 'spatial-transform', version: 1, definitionAvailable: true, data: { elevation: 20, scaleZ: 2 } });
    const spline = { ...cable.components.find(component => component.componentId === 'spline-connector')!.data,
        startAttachmentNodeId: pole.entityId, startAttachmentSocketName: 'PowerSocket' } as unknown as FoxholeSceneV2SplineConnectorData;
    const resolved = resolveFoxholeSpatialSplineAttachments(cable, spline, { contractVersion: 1, entities: [parent, pole, cable] }, assets);
    const socket = assets.powerpole!.buildSockets.find(socket => socket.name.includes('PowerSocket'))!;
    assert.ok(Math.abs(resolved.startY - socket.z! * 2) < 1e-8);
    assert.ok(Math.abs(resolved.startZ - (100 - socket.y - 20) / 2) < 1e-8);
});

for (const id of ['engineroomt2', 'engineroomt3']) {
    test(id + ' renders the cable endpoint at the selected wall connector height', () => {
        const engine = product(id, 300, -100), cable = product('powerline');
        engine.components.find(c => c.componentId === 'modification')!.data.selections = [
            { slotId: 'RightModSlot', variantId: 'powerconnection' }];
        const spline = cable.components.find(c => c.componentId === 'spline-connector')!.data;
        Object.assign(spline, { endAttachmentNodeId: engine.entityId, endAttachmentSocketName: 'PowerSocket' });
        const entities = [engine, cable], before = structuredClone(entities);
        const node = renderFoxholeSceneV2Entity(cable, { contractVersion: 1, entities }).spatial!.nodes[0]!;
        assert.equal(node.kind, 'tube');
        if (node.kind !== 'tube') return;
        const expected = [-147.27136 * .32, 299.42903 * .32, 62.74524 * .32];
        node.points.slice(-3).forEach((value, i) => assert.ok(Math.abs(value - (expected[i]! + [300,-100,0][i]!)) < .002));
        assert.equal(node.endpointBindings?.end?.entityId, engine.entityId);
        assert.deepEqual(entities, before);
    });
}

test('underground pipe renders both rigid terminals at their authored endpoints during placement and after reload', () => {
    const pipe = product('facilitypipeunderground');
    const data = pipe.components.find(c => c.componentId === 'spline-connector')!.data;
    Object.assign(data, { startX: 35, startY: -20, startRotation: .4, endX: 500, endY: 160, endRotation: -.3 });
    const before = structuredClone(pipe);
    const render = (subject: Entity) => renderFoxholeSceneV2Entity(subject, { contractVersion: 1, entities: [subject] }).spatial;
    const plan = render(pipe);
    assert.ok(plan, 'a static single-model fallback cannot display the second terminal');
    assert.equal(plan.supplementModel, undefined, 'the static fallback must be replaced');
    assert.equal(plan.nodes.length, 2);
    assert.deepEqual(parseNixieSpatialPlanV1(plan), plan);
    for (const [i, prefix] of ['start', 'end'].entries()) {
        const node: NixieSpatialNodeV1 = plan.nodes[i]!;
        assert.equal(node.kind, 'model-path');
        if (node.kind !== 'model-path') continue;
        assert.equal(node.resourceId, assets.facilitypipeunderground!.model!.resourceId);
        assert.deepEqual(node.points.slice(0, 3), [data[prefix + 'X'], data[prefix + 'Y'], 0]);
        assert.deepEqual(node.instances, [{ distance: 0 }]);
        assert.deepEqual(node.sourceOrigin, [0,0,0]);
        const rotation = Number(data[prefix + 'Rotation']) + (prefix === 'end' ? Math.PI : 0);
        assert.ok(Math.abs(Math.atan2(node.points[4]! - node.points[1]!, node.points[3]! - node.points[0]!) - rotation) < 1e-8);
    }
    assert.deepEqual(render(JSON.parse(JSON.stringify(pipe))), plan);
    data.endX = 620;
    assert.equal(render(pipe)!.nodes[1]!.points[0], 620, 'the second terminal follows a live endpoint preview');
    data.endX = before.components.find(c => c.componentId === 'spline-connector')!.data.endX;
    assert.deepEqual(pipe, before);
});

test('underground terminals keep independent heights, upright poses and endpoint preview bindings', () => {
    const pipe = product('facilitypipeunderground');
    const data = pipe.components.find(c => c.componentId === 'spline-connector')!.data as unknown as FoxholeSceneV2SplineConnectorData;
    const bindings = { start: { entityId: 'source', point: [1,2,3] as [number,number,number] },
        end: { entityId: 'target', point: [4,5,6] as [number,number,number] } };
    const resolved = { ...data, startX: 10, startY: 20, startZ: 16, startRotation: .7,
        endX: 500, endY: 230, endZ: 96, endRotation: -.5, endpointBindings: bindings };
    const before = structuredClone(resolved);
    const plan = renderFoxholeSpatialConnector(pipe, resolved, assets.facilitypipeunderground)!;
    assert.deepEqual(parseNixieSpatialPlanV1(plan), plan);
    for (const [i, endpoint] of (['start', 'end'] as const).entries()) {
        const node: NixieSpatialNodeV1 = plan.nodes[i]!;
        assert.ok(node.kind === 'model-path');
        assert.deepEqual(node.points.slice(0,3), [resolved[`${endpoint}X`], resolved[`${endpoint}Y`], resolved[`${endpoint}Z`]]);
        assert.equal(node.points[2], node.points[5], 'terminal pose must not tilt along the buried route');
        assert.deepEqual(node.endpointBindings, { start: bindings[endpoint] });
    }
    const collapsed = renderFoxholeSpatialConnector(pipe, { ...resolved, endX: resolved.startX, endY: resolved.startY, endZ: resolved.startZ }, assets.facilitypipeunderground)!;
    assert.equal(collapsed.nodes.length, 1, 'overlapping pending endpoints must not double-render the same mesh');
    assert.deepEqual(resolved, before);
});

test('elevated cables sag toward world gravity independently of their local origin and parent tilt', () => {
    const start = product('facilitypowerdiesel'), end = product('facilitypowerdiesel', 464, -400);
    const cable = product('powerline');
    Object.assign(cable.components.find(c => c.componentId === 'spline-connector')!.data, {
        startAttachmentNodeId: start.entityId, startAttachmentSocketName: 'PowerSocket',
        endAttachmentNodeId: end.entityId, endAttachmentSocketName: 'PowerSocket',
    });
    end.entityId = 'second-plant';
    cable.components.find(c => c.componentId === 'spline-connector')!.data.endAttachmentNodeId = end.entityId;
    const entities = [start, end, cable];
    const worldPath = () => {
        const node = renderFoxholeSceneV2Entity(cable, { contractVersion: 1, entities }).spatial!.nodes[0]!;
        const projection = createFoxholeSpatialProjection(entities);
        return Array.from({ length: node.points.length / 3 }, (_, i) => projection.toWorld(cable,
            [node.points[i * 3]!, node.points[i * 3 + 1]!, node.points[i * 3 + 2]!]));
    };
    const expected = worldPath();
    const socket = assets.facilitypowerdiesel!.buildSockets.find(socket => socket.name.includes('PowerSocket'))!;
    Object.assign(cable.components.find(c => c.componentId === 'transform')!.data, { x: socket.x, y: socket.y });
    cable.components.push({ ownerId: 'nixie.core', componentId: 'spatial-transform', version: 1, definitionAvailable: true,
        data: { elevation: socket.z! } });
    const assertGravity = (label: string) => {
        const actual = worldPath();
        const midpoint = actual[16]!;
        assert.ok(midpoint[2] < (actual[0]![2] + actual.at(-1)![2]) / 2 - 10,
            `${label}: the cable must hang below its sockets even when its local start height is zero`);
        actual.forEach((point, i) => point.forEach((value, axis) => assert.ok(Math.abs(value - expected[i]![axis]!) < 1e-7,
            `${label}: changing the cable frame must not change its world curve`)));
    };
    assertGravity('socket-rebased origin');
    const parent: Entity = { entityId: 'tilted-cable-parent', revision: 1, components: [
        { ownerId: 'nixie.core', componentId: 'transform', version: 1, definitionAvailable: true,
            data: { x: 50, y: -30, rotation: .2, scaleX: 1.2, scaleY: .8 } },
        { ownerId: 'nixie.core', componentId: 'spatial-transform', version: 1, definitionAvailable: true,
            data: { elevation: 80, rotationX: .4, rotationY: -.3, scaleZ: 1.4 } },
    ] };
    entities.push(parent);
    cable.components.push({ ownerId: 'nixie.core', componentId: 'hierarchy', version: 1, definitionAvailable: true,
        data: { parentId: parent.entityId } });
    assertGravity('tilted scaled parent');
});

test('an attached ground pipe shares length feedback with both spatial views and stays renderable when overstretched', () => {
    const refinery = product('facilityrefineryoil'), pipe = product('facilitypipe');
    const spline = pipe.components.find(component => component.componentId === 'spline-connector')!.data;
    Object.assign(spline, { endAttachmentNodeId: refinery.entityId, endAttachmentSocketName: 'PipeInput0' });
    const context = { contractVersion: 1 as const, entities: [refinery, pipe] };
    const data = spline as unknown as FoxholeSceneV2SplineConnectorData;
    const { endX, endY, endRotation } = resolveFoxholeSpatialSplineAttachments(pipe, data, context, assets);
    const heading = endRotation + Math.PI;
    Object.assign(spline, { startX: endX - 300 * Math.cos(heading), startY: endY - 300 * Math.sin(heading), startRotation: heading });
    const transform = refinery.components.find(component => component.componentId === 'transform')!.data;
    const spatialInvalidTint = 0x641b27;
    for (const [length, invalid] of [[48, true], [300, false], [640, false], [641, true], [2300, true], [10000, true], [300, false]] as const) {
        Object.assign(transform, { x: (length - 300) * Math.cos(heading), y: (length - 300) * Math.sin(heading) });
        const plan = parseNixieExtensionRenderPlanV1(renderFoxholeSceneV2Entity(pipe, context));
        const planar = plan.root.children.some(node => (node.kind === 'mesh' || node.kind === 'sprite')
            ? node.tint === SPLINE_PATH_INVALID_TINT
            : node.kind === 'graphics' && node.commands.some(command => command.op === 'stroke' && command.color === SPLINE_PATH_INVALID_TINT));
        const path = plan.spatial?.nodes[0];
        assert.equal(planar, invalid, 'flat validity at ' + length);
        assert.equal(path?.kind === 'tube' ? path.color === spatialInvalidTint
            : plan.spatial?.modelMaterial?.color === spatialInvalidTint, invalid, 'spatial validity at ' + length);
        assert.ok(path?.kind !== 'line' && path?.endpointBindings?.end?.entityId === refinery.entityId);
    }
});

test('short overhead pipe previews remain valid plans when the two fittings overlap', () => {
    const pipe = product('facilitypipeoverhead');
    const spline = pipe.components.find(component => component.componentId === 'spline-connector')!.data;
    spline.endX = 128;
    const plan = parseNixieExtensionRenderPlanV1(renderFoxholeSceneV2Entity(pipe));
    const path = plan.spatial?.nodes[0];
    assert.equal(path?.kind === 'tube' && path.color, 0x641b27);
});

test('rising and falling pipes keep both flange frames level and reach the exact socket heights', () => {
    for (const key of ['facilitypipe', 'facilitypipeoverhead']) {
        const entity = product(key);
        const data = entity.components.find(c => c.componentId === 'spline-connector')!.data as unknown as FoxholeSceneV2SplineConnectorData;
        for (const rise of [-72, 72]) {
            const plan = renderFoxholeSpatialConnector(entity, { ...data, startX: 0, startY: 0, endX: 192, endY: 0,
                startRotation: 0, endRotation: Math.PI, startZ: 10, endZ: 10 + rise }, assets[key])!;
            const node = parseNixieSpatialPlanV1(plan).nodes[0]!;
            assert.ok(node.kind === 'model-path', key);
            const { points } = node;
            assert.deepEqual(points.slice(0, 3), [0, 0, 10]);
            assert.deepEqual(points.slice(-3), [192, 0, 10 + rise]);
            assert.equal(points[5], 10);
            assert.equal(points.at(-4), 10 + rise);
            for (let i = 3; i < points.length; i += 3) {
                assert.ok(points[i]! > points[i - 3]!);
                assert.ok((points[i + 2]! - points[i - 1]!) * rise >= 0);
                if (points[i]! <= (node.startInset ?? 0)) assert.equal(points[i + 2], 10);
                if (points[i]! >= 192 - (node.endInset ?? 0)) assert.equal(points[i + 2], 10 + rise);
            }
        }
    }
});
