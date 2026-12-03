import assert from 'node:assert/strict';
import test from 'node:test';
import { parseNixieSpatialPlanV1, type NixieExtensionRenderSpriteV1 } from '@nixiejs/extension-sdk/scene-v2';
import assets from '../src/scene-v2-assets-node.ts';
import { sampleFoxholeSceneV2Connector } from '../src/scene-v2-connector-path.ts';
import { allowsFoxholeConnectorGuideRotation, renderFoxholeConnectorGuides } from '../src/scene-v2-connector-guides.ts';
import { renderFoxholeSceneV2Entity } from '../src/scene-v2-renderers.ts';
import { renderFoxholeSceneV2SplineConnector } from '../src/scene-v2-spline-connectors.ts';
import { renderFoxholeStraightSpatialSpan } from '../src/scene-v2-straight-spans.ts';
import { resolveWaterWallBuoys } from '../src/water-wall-spline.ts';

test('water walls stay straight with two endpoint handles even with saved curve tangents', () => {
    const asset = assets.waterwallsplinet1!;
    const data = {
        foxholeKey: 'waterwallsplinet1', startX: 20, startY: 30, startRotation: Math.PI / 2,
        endX: 340, endY: 150, endRotation: -Math.PI / 2,
        startHandleLength: 200, endHandleLength: 200,
        minLength: 160, maxLength: 640, minRadius: 24, maxRadius: 24,
        maxBuffer: 0, curveT: 1, blueprint: false,
    };
    assert.deepEqual(sampleFoxholeSceneV2Connector(data, asset).points, [{ x: 20, y: 30 }, { x: 340, y: 150 }]);
    assert.equal(allowsFoxholeConnectorGuideRotation(data, asset), false);
    const guide = renderFoxholeConnectorGuides(data, asset)[0];
    assert.ok(guide?.kind === 'group');
    const handles = guide.children.find(node => node.id === 'spline-guide-handles');
    assert.ok(handles?.kind === 'graphics');
    assert.equal(handles.commands.filter(command => command.op === 'circle').length, 2);
});

for (const [length, expected] of [[160, [0, 160]], [319, [0, 160]], [320, [0, 160, 320]],
    [480, [0, 160, 320, 480]], [530, [0, 160, 320, 480]], [639, [0, 160, 320, 480]],
    [640, [0, 160, 320, 480, 640]], [2000, [0, 160, 320, 480, 640]]] as const) {
    test(`water wall at ${length} units draws only complete net bays and their buoys in 2D`, () => {
        const asset = assets.waterwallsplinet1!;
        const nodes = renderFoxholeSceneV2SplineConnector({
            foxholeKey: 'waterwallsplinet1', startX: 0, startY: 0, startRotation: 1,
            endX: length, endY: 0, endRotation: -1,
            minLength: 160, maxLength: 640, minRadius: 24, maxRadius: 24, maxBuffer: 0, curveT: 1, blueprint: false,
        }, asset);
        const buoys = nodes.filter((node): node is NixieExtensionRenderSpriteV1 => node.kind === 'sprite' && node.id.startsWith('spline-connector-buoy'));
        assert.equal(buoys.length, expected.length);
        for (const [index, buoy] of buoys.entries()) {
            assert.ok(Math.abs(buoy.x! - expected[index]!) < 1e-5);
        }
        assert.ok(buoys.slice(0, -1).every(node => node.kind === 'sprite' && node.resourceId === asset.renderLayers.backtrim?.resourceId));
        assert.equal(buoys.at(-1)?.resourceId, asset.renderLayers.fronttrim?.resourceId);
        const net = nodes.find(node => node.id === 'spline-connector-span');
        assert.ok(net?.kind === 'mesh');
        assert.equal(Math.min(...net.positions.filter((_, index) => index % 2 === 0)), 0);
        assert.equal(Math.max(...net.positions.filter((_, index) => index % 2 === 0)), expected.at(-1));
        assert.equal(nodes.filter(node => /spline-connector-(back|front)-trim/.test(node.id)).length, 0);
        const netIndex = nodes.indexOf(net);
        assert.ok(nodes.every((node, index) => !node.id.includes('buoy') && !node.id.endsWith('-trim') || index < netIndex),
            'netting must draw above every buoy');
    });
}

test('water wall buoys follow fixed intervals along a diagonal chord', () => {
    const buoys = resolveWaterWallBuoys({ x: 30, y: 40 }, { x: 414, y: 552 });
    assert.deepEqual(buoys.map(({ x, y }) => ({ x, y })), [
        { x: 30, y: 40 }, { x: 126, y: 168 }, { x: 222, y: 296 }, { x: 318, y: 424 }, { x: 414, y: 552 },
    ]);
    assert.deepEqual(resolveWaterWallBuoys({ x: 0, y: 0 }, { x: 0, y: 0 }), []);
});

test('spatial water wall uses the FoxWatch interval stations and the baked origins for net and buoys', () => {
    const asset = assets.waterwallsplinet1!;
    const data = {
        foxholeKey: 'waterwallsplinet1', startX: 0, startY: 0, startRotation: 0,
        endX: 640, endY: 0, endRotation: 0,
        minLength: 160, maxLength: 640, minRadius: 0, maxRadius: 0, maxBuffer: 0,
        curveT: 0, blueprint: false,
    };
    const adjusted = structuredClone(asset);
    Object.assign(adjusted.connector!.meshConfigs[0]!, { interval: 128, startOffset: 64, endOffset: 80 });
    Object.assign(adjusted.connector!.meshConfigs[1]!, { interval: 128, startOffset: 128 });
    for (const [catalogAsset, length, expectedNet, expectedBuoys] of [
        [asset, 159, [], []],
        [asset, 160, [80], [160]],
        [asset, 319, [80], [160]],
        [asset, 320, [80, 240], [160, 320]],
        [asset, 639, [80, 240, 400], [160, 320, 480]],
        [asset, 640, [80, 240, 400, 560], [160, 320, 480, 640]],
        [asset, 2000, [80, 240, 400, 560], [160, 320, 480, 640]],
        [adjusted, 640, [64, 192, 320, 448], [128, 256, 384, 512]],
    ] as const) {
        const plan = parseNixieSpatialPlanV1(renderFoxholeStraightSpatialSpan({ ...data, endX: length }, catalogAsset));
        const net = plan.nodes.find(node => node.id === 'net');
        const buoys = plan.nodes.find(node => node.id === 'buoys');
        const start = plan.nodes.find(node => node.id === 'start-buoy');
        assert.deepEqual(start?.points, [0, 0, 0, length, 0, 0], 'the edited path keeps its full handle span');
        assert.equal(net?.kind, expectedNet.length ? 'model-path' : undefined);
        assert.equal(buoys?.kind, expectedBuoys.length ? 'model-path' : undefined);
        if (net?.kind === 'model-path' && buoys?.kind === 'model-path') {
            assert.deepEqual(net.sourceOrigin, [expectedNet[0], 0, 0]);
            assert.deepEqual(net.instances?.map(instance => instance.distance), expectedNet);
            assert.deepEqual(buoys.sourceOrigin, [expectedBuoys[0], 0, 0]);
            assert.deepEqual(buoys.instances?.map(instance => instance.distance), expectedBuoys);
        }
    }
});

test('saved subminimum water wall geometry draws only the starting buoy', () => {
    const nodes = renderFoxholeSceneV2SplineConnector({
        foxholeKey: 'waterwallsplinet1', startX: 0, startY: 0, startRotation: 0,
        endX: 159, endY: 0, endRotation: 0,
        minLength: 0, maxLength: 640, minRadius: 24, maxRadius: 24, maxBuffer: 0, curveT: 1, blueprint: false,
    }, assets.waterwallsplinet1!);
    assert.deepEqual(nodes.filter(node => node.id.startsWith('spline-connector-buoy')).map(node => node.x), [0]);
    assert.equal(nodes.some(node => node.kind === 'mesh'), false);
});

test('a diagonal water wall selection frame ends at the visible bay while the handle keeps its full span', () => {
    const asset = assets.waterwallsplinet1!;
    const data = { foxholeKey: 'waterwallsplinet1', startX: 0, startY: 0, startRotation: 0,
        endX: 231.5, endY: 33, endRotation: 0, minLength: 160, maxLength: 640,
        minRadius: 24, maxRadius: 24, maxBuffer: 0, curveT: 1, blueprint: false };
    const saved = structuredClone(data);
    const plan = renderFoxholeSceneV2Entity({ entityId: 'netting', revision: 1, components: [
        { ownerId: 'nixie.foxhole-planner', componentId: 'spline-connector', version: 1, definitionAvailable: true, data },
    ] });
    assert.ok(plan.root.kind === 'group');
    const nodes = plan.root.children;
    const buoys = nodes.filter((node): node is NixieExtensionRenderSpriteV1 => node.kind === 'sprite' && node.id.startsWith('spline-connector-buoy'));
    assert.equal(buoys.length, 2);
    assert.equal(buoys.at(-1)!.resourceId, asset.renderLayers.fronttrim!.resourceId);
    const net = nodes.find(node => node.id === 'spline-connector-span');
    assert.ok(net?.kind === 'mesh');
    const length = Math.hypot(data.endX, data.endY);
    const project = (x: number, y: number) => (x * data.endX + y * data.endY) / length;
    const projected = net.positions.filter((_, i) => i % 2 === 0)
        .map((x, i) => project(x, net.positions[i * 2 + 1]!));
    assert.ok(Math.abs(Math.max(...projected) - 160) < 1e-5);
    const boundary = plan.selectionGeometry?.localQuad;
    assert.ok(boundary);
    assert.ok(Math.abs(Math.max(...boundary.map(point => project(point.x, point.y))) - (160 + asset.renderLayers.fronttrim!.width / 2)) < 1e-5);
    assert.deepEqual(plan.selectionGeometry?.geometryHandles?.find(handle => handle.id === 'end')?.local,
        { x: data.endX, y: data.endY });
    const spatialBuoys = plan.spatial?.nodes.find(node => node.id === 'buoys');
    assert.ok(spatialBuoys?.kind === 'model-path');
    assert.equal(spatialBuoys.instances?.length, 1);
    assert.ok(Math.abs(spatialBuoys.instances![0]!.distance - 160) < 1e-5);
    assert.deepEqual(data, saved);
});
