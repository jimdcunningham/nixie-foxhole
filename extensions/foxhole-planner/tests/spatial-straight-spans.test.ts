import assert from 'node:assert/strict';
import test from 'node:test';
import { parseNixieSpatialPlanV1 } from '@nixiejs/extension-sdk/scene-v2';
import orientations from '../src/connector-orientations.json' with { type: 'json' };
import { renderFoxholeStraightSpatialSpan } from '../src/scene-v2-straight-spans.ts';
import assets from '../src/scene-v2-assets-node.ts';
import { renderFoxholeSpatialConnector } from '../src/scene-v2-spatial-connectors.ts';
import { createFoxholeSceneV2SplineProductData } from '../src/scene-v2-connector-products.ts';
import type { FoxholeSceneV2SplineConnectorData } from '../src/scene-v2-spline-connectors.ts';

test('straight connector models follow the edited span in the shared spatial renderer', () => {
    const entity = { entityId: 'span', revision: 1, components: [] };
    for (const key of ['fieldbridge', 'fieldpier', 'facilitycatwalkbridge', 'wallsplinet1', 'wallsplinet2',
        'wallsplinet3', 'waterwallsplinet1', 'cranerailtrackspline']) {
        const asset = assets[key]!;
        const data = createFoxholeSceneV2SplineProductData(key, asset.connector!) as unknown as FoxholeSceneV2SplineConnectorData;
        const endpointBindings = { end: { entityId: 'support', point: [0, 0, 0] as [number, number, number] } };
        const moved = { ...data, startX: -20, startY: 35, startZ: 4, endX: 340, endY: -210, endZ: 48,
            endAttachmentNodeId: 'support', endpointBindings };
        const plan = parseNixieSpatialPlanV1(renderFoxholeSpatialConnector(entity, moved, asset));
        assert.ok(plan.nodes.length, key);
        for (const node of plan.nodes) {
            assert.equal(node.kind, 'model-path', key);
            assert.deepEqual(node.points, [-20, 35, 4, 340, -210, 48], key);
            assert.deepEqual(node.endpointBindings, endpointBindings, key);
        }
        if (key === 'fieldbridge' || key === 'fieldpier') {
            const ids = plan.nodes.map(node => node.id);
            assert.deepEqual(ids, ['deck', 'start-pillar', 'start-ramp', 'end-pillar']);
        }
    }
});

test('diagonal bridge end instances stay inside the SDK path while stretching', () => {
    const asset = assets.fieldbridge!;
    const data = createFoxholeSceneV2SplineProductData('fieldbridge', asset.connector!) as unknown as FoxholeSceneV2SplineConnectorData;
    for (const endX of [173.92000000000007, 780.32, 905.77]) {
        const plan = parseNixieSpatialPlanV1(renderFoxholeSpatialConnector({ entityId: 'bridge', revision: 1, components: [] },
            { ...data, startX: 0, startY: 0, startZ: 15, endX, endY: endX * 0.17, endZ: 22 }, asset));
        const ramp = plan.nodes.find(node => node.id === 'end-ramp');
        assert.ok(ramp?.kind === 'model-path');
        assert.equal(ramp.instances?.[0]?.distance, Math.hypot(endX, endX * 0.17, 7));
    }
});

test('fixed-pitch defenses preserve grade and attachment points while their copies stay upright', () => {
    const keys = new Set([...Object.keys(orientations), ...Object.keys(assets).filter(key =>
        assets[key]!.connector?.meshConfigs.some(mesh => mesh.orientation?.fixedPitchEnabled))]);
    assert.ok(keys.size >= 4);
    for (const key of keys) {
        const asset = assets[key]!;
        const data = createFoxholeSceneV2SplineProductData(key, asset.connector!) as unknown as FoxholeSceneV2SplineConnectorData;
        for (const rise of [-60, 60]) {
            const endpointBindings = { end: { entityId: 'support', point: [0, 0, 0] as [number, number, number] } };
            const plan = parseNixieSpatialPlanV1(renderFoxholeStraightSpatialSpan({ ...data,
                startX: 0, startY: 0, startZ: 5, endX: 162, endY: 216, endZ: 5 + rise, endpointBindings }, asset));
            const length = Math.hypot(270, rise);
            for (const node of plan.nodes) {
                assert.equal(node.kind, 'model-path');
                assert.deepEqual(node.endpointBindings, endpointBindings);
                assert.deepEqual(node.points, [0, 0, 5, 162, 216, 5 + rise]);
                assert.ok(node.instances?.length, node.id);
                if (node.id === 'barbed-wire') {
                    assert.equal(node.instanceAlignment, undefined);
                    const [axial, , vertical] = node.instances[0]!.offset!;
                    assert.ok(Math.abs(axial * 270 - vertical * rise) < 1e-6, 'wire stays directly over the wall');
                    assert.ok(Math.abs(Math.hypot(axial, vertical) - node.sourceOrigin![2]) < 1e-6);
                } else {
                    assert.equal(node.instanceAlignment, 'upright', node.id);
                }
                const stations = node.instances.map(instance => Math.round(instance.distance / length * 270 * 10) / 10);
                if (node.id === 'wall') {
                    assert.deepEqual(stations, [3.5, 39, 103, 167, 231, 266.5]);
                    assert.ok(node.clipPolygons?.length);
                }
                if (node.id === 'supports') assert.deepEqual(stations, [7, 71, 135, 199, 263]);
                if (node.id === 'end-pillar') assert.deepEqual(stations, [270]);
                if (node.id === 'net') assert.deepEqual(stations, [80]);
                if (node.id === 'buoys') assert.deepEqual(stations, [160]);
            }
            assert.ok(plan.nodes.some(node => node.id === 'wall' || node.id === 'net'), key);
        }
    }
});

test('level spans retain the continuous mesh and explicit catalog pitch wins over legacy flags', () => {
    const key = 'wallsplinet1', asset = assets[key]!;
    const data = createFoxholeSceneV2SplineProductData(key, asset.connector!) as unknown as FoxholeSceneV2SplineConnectorData;
    const span = { ...data, startX: 0, startY: 0, startZ: 6, endX: 192, endY: 0, endZ: 6 };
    for (const fixedPitchEnabled of [false, true]) {
        const override = { ...asset, connector: { ...asset.connector!, meshConfigs: asset.connector!.meshConfigs.map(mesh =>
            ({ ...mesh, orientation: { fixedPitchEnabled, fixedPitchDeg: 0 } })) } };
        for (const endZ of [6, 54]) {
            const plan = parseNixieSpatialPlanV1(renderFoxholeStraightSpatialSpan({ ...span, endZ }, override));
            const wall = plan.nodes.find(node => node.id === 'wall');
            assert.ok(wall?.kind === 'model-path');
            assert.equal(wall.instances?.length, fixedPitchEnabled && endZ !== 6 ? 3 : undefined);
        }
    }
});

test('field spans keep ramp and pillar frames upright while only the deck follows grade', () => {
    const entity = { entityId: 'crossing', revision: 1, components: [] };
    const spans = Object.entries(assets).filter(([, asset]) => asset.connector?.behavior?.fieldConnectorSpan);
    assert.ok(spans.some(([key]) => key === 'fieldbridge'));
    assert.ok(spans.some(([key]) => key === 'fieldpier'));
    for (const [key, asset] of spans) {
        const data = createFoxholeSceneV2SplineProductData(key, asset.connector!) as unknown as FoxholeSceneV2SplineConnectorData;
        for (const rise of [-96, 0, 96]) {
            for (const [startBound, endBound] of [[false, false], [false, true], [true, false], [true, true]]) {
                const endpointBindings = {
                    ...(startBound ? { start: { entityId: 'a', point: [0, 0, 0] as [number, number, number] } } : {}),
                    ...(endBound ? { end: { entityId: 'b', point: [0, 0, 0] as [number, number, number] } } : {}),
                };
                const moved = { ...data, startX: -20, startY: 15, startZ: 12, endX: 280, endY: -385, endZ: 12 + rise,
                    startAttachmentNodeId: startBound ? 'a' : undefined,
                    socketAttachments: endBound ? { [data.endSocketName!]: 'b' } : {}, endpointBindings };
                const { nodes } = parseNixieSpatialPlanV1(renderFoxholeSpatialConnector(entity, moved, asset));
                const deck = nodes.find(node => node.id === 'deck');
                assert.ok(deck?.kind === 'model-path', key);
                assert.deepEqual(deck.points, [-20, 15, 12, 280, -385, 12 + rise]);
                assert.equal(deck.instanceAlignment, undefined);
                assert.equal(deck.instances, undefined);
                if (key === 'facilitycatwalkbridge') {
                    assert.ok(nodes.every(node => node.kind === 'model-path' && !node.instanceAlignment));
                    continue;
                }
                assert.deepEqual(nodes.map(node => node.id), ['deck', 'start-pillar', ...(startBound ? [] : ['start-ramp']),
                    'end-pillar', ...(endBound ? [] : ['end-ramp'])], key);
                for (const node of nodes.slice(1)) {
                    assert.equal(node.kind, 'model-path');
                    assert.equal(node.instanceAlignment, 'upright', key + ' ' + node.id);
                    assert.deepEqual(node.points, deck.points);
                    assert.deepEqual(node.endpointBindings, startBound || endBound ? endpointBindings : undefined);
                    assert.deepEqual(node.instances, [{ distance: node.id.startsWith('start') ? 0 : Math.hypot(300, 400, rise) }]);
                }
            }
        }
    }
});
