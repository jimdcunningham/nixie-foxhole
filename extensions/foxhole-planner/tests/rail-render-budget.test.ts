import type { FoxholeSceneV2SplineConnectorData } from '../src/scene-v2-spline-connectors.ts';
import { railPathSocket, railPathSocketPolicy } from '../src/rail-path-sockets.ts';
import { sampleFoxholeSceneV2Connector } from '../src/scene-v2-connector-path.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { NIXIE_EXTENSION_RENDER_PLAN_MAX_MESH_VERTICES, NIXIE_EXTENSION_RENDER_PLAN_MAX_MESH_INDICES,
    parseNixieExtensionRenderPlanV1, parseNixieSpatialPlanV1 } from '@nixiejs/extension-sdk/scene-v2';
import assets from '#foxhole-scene-v2-assets';
import { renderFoxholeSceneV2SplineConnector } from '../src/scene-v2-spline-connectors.ts';
import { renderFoxholeSpatialRepeats } from '../src/scene-v2-spatial-repeats.ts';
import { renderFoxholeSceneV2Entity } from '../src/scene-v2-renderers.ts';
import { createFoxholeSceneV2SplineProductData } from '../src/scene-v2-connector-products.ts';
import { buildSplineRibbonMeshData } from '../src/spline-ribbon-mesh.ts';

test('nearly closed rail loops fall back to the invalid span and retain their drag handles', () => {
    for (const foxholeKey of ['smallrailtrackspline', 'smallrailtracksplinefoundation', 'smallrailtracksplinebiarc']) {
        const template = createFoxholeSceneV2SplineProductData(foxholeKey, assets[foxholeKey]!.connector!);
        const render = (endX: number, endY: number) => parseNixieExtensionRenderPlanV1(renderFoxholeSceneV2Entity({
            entityId: 'rail', revision: 1, components: [{ ownerId: 'nixie.foxhole-planner',
                componentId: 'spline-connector', version: 1, definitionAvailable: true, data: { ...template, endX, endY } }],
        }, { contractVersion: 1, entities: [], settings: { 'nixie.scene.selectionOutline': true } }));
        for (const [endX, endY] of [[-640, 40], [-320, 1], [-320, 0.01]] as const) {
            const plan = render(endX, endY);
            assert.ok(plan.root.kind === 'group' && plan.root.children.some(node => node.id === 'spline-connector-path' && node.kind === 'graphics'));
            assert.deepEqual(plan.spatial?.nodes.map(node => node.id), ['invalid-connector-span']);
            assert.deepEqual(plan.selectionGeometry?.geometryHandles?.find(handle => handle.id === 'end')?.local, { x: endX, y: endY });
        }
        const restored = render(384, 64);
        assert.ok(restored.spatial?.nodes.some(node => node.id === 'rail-span'));
        assert.ok(restored.selectionGeometry?.localOutline);
    }
});

test('perpendicular small-gauge S bends can fill the handle span without falling back to a line', () => {
    for (const foxholeKey of ['smallrailtracksplinefoundation', 'smallrailtracksplinebiarc']) {
        const template = createFoxholeSceneV2SplineProductData(foxholeKey, assets[foxholeKey]!.connector!);
        for (const endY of [640, 960]) {
            const plan = parseNixieExtensionRenderPlanV1(renderFoxholeSceneV2Entity({
                entityId: foxholeKey, revision: 1, components: [{ ownerId: 'nixie.foxhole-planner',
                    componentId: 'spline-connector', version: 1, definitionAvailable: true, data: { ...template, endX: 0, endY } }],
            }));
            assert.ok(plan.root.kind === 'group');
            const span = plan.root.children.find(node => node.id === 'spline-connector-span');
            assert.ok(span?.kind === 'mesh' && span.tint === undefined);
            assert.ok(plan.spatial?.nodes.some(node => node.id === 'rail-span'));
            assert.deepEqual(plan.selectionGeometry?.geometryHandles?.find(handle => handle.id === 'end')?.local, { x: 0, y: endY });
        }
    }
});

test('a sloped rail can place a sleeper at its exact endpoint', () => {
    const foxholeKey = 'railtracksplinebiarc';
    const asset = assets[foxholeKey]!;
    const plan = renderFoxholeSpatialRepeats({
        foxholeKey, startX: 0, startY: 0, startRotation: 0, startZ: 0,
        endX: 192, endY: 10, endRotation: 0.6, endZ: 10,
        minLength: 48, maxLength: 100000, minRadius: 24, maxRadius: 24, maxBuffer: 0, curveT: 1, blueprint: false,
    }, { ...asset, connector: { ...asset.connector!, meshConfigs: [{ mode: 'interval', interval: 0, startOffset: 0, endOffset: 0 }] } });
    assert.ok(plan);
    const sleepers = parseNixieSpatialPlanV1(plan).nodes.find(node => node.id === 'rail-sleepers');
    assert.ok(sleepers?.kind === 'model-path' && sleepers.instances?.length === 2);
});

for (const foxholeKey of ['railtrackspline', 'railtracksplinefoundation', 'smallrailtracksplinebiarc', 'smallrailtracksplinefoundation']) {
    for (const curved of [false, true]) {
        test(`${foxholeKey} keeps long ${curved ? 'curved' : 'straight'} ribbons within the render plan budget`, () => {
            const data = { foxholeKey, startX: 0, startY: 0, startRotation: 0,
                endX: 5000, endY: curved ? 1000 : 0, endRotation: curved ? Math.PI / 2 : 0,
                minLength: 48, maxLength: 100000, minRadius: 24, maxRadius: 24, maxBuffer: 0, curveT: 1, blueprint: false };
            const nodes = renderFoxholeSceneV2SplineConnector(data, assets[foxholeKey]);
            const plan = { schemaVersion: 1, root: { id: 'root', kind: 'group', children: nodes } };
            assert.doesNotThrow(() => parseNixieExtensionRenderPlanV1(plan));
            if (foxholeKey.endsWith('biarc')) {
                const spatial = renderFoxholeSpatialRepeats(data, assets[foxholeKey]);
                assert.ok(spatial);
                assert.doesNotThrow(() => parseNixieSpatialPlanV1(spatial));
            }
            if (assets[foxholeKey].renderLayers.underlay) {
                assert.ok(nodes.some(node => node.id === 'spline-connector-underlay' && node.kind === 'mesh'));
            }
            const mesh = nodes.find(node => node.id === 'spline-connector-span');
            assert.ok(mesh?.kind === 'mesh', 'the textured track remains visible');
            assert.ok(mesh.positions.length / 2 <= NIXIE_EXTENSION_RENDER_PLAN_MAX_MESH_VERTICES);
            assert.ok(mesh.indices.length <= NIXIE_EXTENSION_RENDER_PLAN_MAX_MESH_INDICES);
            assert.ok(mesh.indices.every(index => index >= 0 && index < mesh.positions.length / 2));
            assert.ok([...mesh.positions, ...mesh.uvs].every(Number.isFinite));
            const midpoint = (index: number) => ({ x: (mesh.positions[index]! + mesh.positions[index + 2]!) / 2,
                y: (mesh.positions[index + 1]! + mesh.positions[index + 3]!) / 2 });
            const start = midpoint(0), end = midpoint(mesh.positions.length - 4);
            assert.ok(Math.hypot(start.x, start.y) < 0.001, 'start endpoint is preserved');
            assert.ok(Math.hypot(end.x - data.endX, end.y - data.endY) < 0.001, 'end endpoint is preserved');
            assert.equal(mesh.uvs[0], 0);
            assert.ok(mesh.uvs.at(-2)! > 1, 'the texture continues to repeat along the whole track');
        });
    }
}

for (const length of [1022.9999, 1023, 1023.0001, 10000]) {
    test(`bounded ribbon preserves its width, endpoints and material density at ${length}px`, () => {
        const data = buildSplineRibbonMeshData({ spanLayer: { width: 4, height: 16 }, maxSegments: 1023,
            pathSample: { points: [{ x: 0, y: 0 }, { x: length, y: 0 }], lengths: [0, length], totalLength: length } },
        { x: 0, y: 0, rotation: 0 }, { x: length, y: 0, rotation: 0 },
        { minLength: 0, maxLength: 100000, minRadius: 0, maxRadius: 0, maxBuffer: 0, curveT: 1 });
        assert.ok(data);
        assert.ok(data.positions.length / 2 <= NIXIE_EXTENSION_RENDER_PLAN_MAX_MESH_VERTICES);
        assert.ok(data.indices.length <= NIXIE_EXTENSION_RENDER_PLAN_MAX_MESH_INDICES);
        assert.equal(data.positions[0], 0);
        assert.ok(Math.abs(data.positions.at(-4)! - length) < 0.001);
        for (let i = 0; i < data.positions.length; i += 4) {
            assert.equal(data.positions[i + 1], 4);
            assert.equal(data.positions[i + 3], -4);
            assert.ok(Math.abs(data.uvs[i]! - data.positions[i]! / 8) < 0.0001);
        }
    });
}

test('the rail budget leaves an already small ribbon unchanged', () => {
    const options = { spanLayer: { width: 4, height: 16 } };
    const start = { x: 0, y: 0, rotation: 0 }, end = { x: 100, y: 20, rotation: 0.1 };
    const constraints = { minLength: 0, maxLength: 100000, minRadius: 0, maxRadius: 0, maxBuffer: 0, curveT: 1 };
    assert.deepEqual(buildSplineRibbonMeshData({ ...options, maxSegments: 1023 }, start, end, constraints),
        buildSplineRibbonMeshData(options, start, end, constraints));
});

test('every rail gauge and path variant meets level track and keeps switch distances on the grade', () => {
    const keys = Object.keys(assets).filter(railPathSocketPolicy);
    assert.ok(keys.length >= 7);
    for (const key of keys) {
        const asset = assets[key]!;
        for (const endZ of [52, -28]) {
            const template = createFoxholeSceneV2SplineProductData(key, asset.connector!);
            const data = { ...template as unknown as FoxholeSceneV2SplineConnectorData,
                startX: 0, startY: 0, endX: 384, endY: 0, startZ: 12, endZ,
                socketAttachments: { 'RailPath-1250-f': 'branch' } };
            const path = sampleFoxholeSceneV2Connector(data, asset);
            const nodes = parseNixieSpatialPlanV1(renderFoxholeSpatialRepeats(data, asset)!).nodes;
            const span = nodes.find(node => node.id === 'rail-span');
            assert.ok(span?.kind === 'model-path', key);
            const { points } = span;
            assert.deepEqual(points.slice(0, 3), [0, 0, 12]);
            assert.equal(points[5], 12);
            assert.deepEqual(points.slice(-3), [384, 0, endZ]);
            assert.equal(points.at(-4), endZ);
            const socket = railPathSocket(key, path, 'RailPath-1250-f', data)!;
            const switches = nodes.find(node => node.id === 'rail-switches');
            assert.ok(switches?.kind === 'model-path', key);
            let remaining = switches.instances![0]!.distance;
            for (let i = 3; i < points.length; i += 3) {
                const dx = points[i]! - points[i - 3]!, dz = points[i + 2]! - points[i - 1]!;
                const segment = Math.hypot(dx, dz);
                if (remaining > segment) { remaining -= segment; continue; }
                assert.ok(Math.abs(points[i - 3]! + dx * remaining / segment - socket.x) < 1e-5);
                assert.ok(Math.abs(points[i - 1]! + dz * remaining / segment - socket.z!) < .1);
                remaining = 0;
                break;
            }
            assert.equal(remaining, 0);
        }
    }
});
