import assert from 'node:assert/strict';
import test from 'node:test';
import assets from '#foxhole-scene-v2-assets';
import { parseNixieExtensionRenderPlanV1, SPLINE_PATH_INVALID_TINT } from '@nixiejs/extension-sdk/scene-v2';
import { createFoxholeSceneV2SplineProductData } from '../src/scene-v2-connector-products.ts';
import { sampleFoxholeSceneV2Connector } from '../src/scene-v2-connector-path.ts';
import { renderFoxholeSceneV2SplineConnector } from '../src/scene-v2-spline-connectors.ts';
import { renderFoxholeSceneV2Entity } from '../src/scene-v2-renderers.ts';
import type { FoxholeSceneV2SplineConnectorData } from '../src/scene-v2-spline-connectors.ts';

const connector = (foxholeKey: string, patch: Partial<FoxholeSceneV2SplineConnectorData> = {}): FoxholeSceneV2SplineConnectorData => ({
    foxholeKey, startX: 0, startY: 0, startRotation: 0, endX: 500, endY: 0, endRotation: 0,
    minLength: 48, maxLength: 100000, minRadius: 24, maxRadius: 24, maxBuffer: 0, curveT: 1, blueprint: false, ...patch,
});

test('rail curves tighter than the catalog radius are red in the planar and spatial render plans', () => {
    for (const key of ['railtrackspline', 'railtracksplinefoundation', 'smallrailtrackspline', 'smallrailtracksplinefoundation']) {
        const asset = assets[key]!;
        const template = createFoxholeSceneV2SplineProductData(key, asset.connector!);
        const limit = Number(template.minRadius);
        for (const invalid of [true, false]) {
            const radius = limit * (invalid ? 0.65 : 1.75);
            const handle = radius * 4 * (Math.SQRT2 - 1) / 3;
            const data = { ...template, endX: radius, endY: radius, endRotation: Math.PI / 2,
                startHandleLength: handle, endHandleLength: handle, blueprint: invalid && key.endsWith('foundation') };
            const entity = { entityId: key, revision: 1, components: [{ ownerId: 'nixie.foxhole-planner',
                componentId: 'spline-connector', version: 1, definitionAvailable: true, data }] };
            const plan = parseNixieExtensionRenderPlanV1(renderFoxholeSceneV2Entity(entity));
            assert.ok(plan.root.kind === 'group');
            const span = plan.root.children.find(node => node.id === 'spline-connector-span');
            assert.ok(span?.kind === 'mesh', key);
            assert.equal(span.tint, invalid ? SPLINE_PATH_INVALID_TINT : undefined, `${key} planar radius ${radius}`);
            assert.ok(plan.spatial?.nodes.some(node => node.id === 'rail-span'), key);
            assert.equal(plan.spatial?.modelMaterial?.color, invalid ? SPLINE_PATH_INVALID_TINT : undefined, `${key} spatial radius ${radius}`);
        }
    }
});

test('rail beds draw below switches from other tracks and foundation rails remain bedless', () => {
    for (const gauge of ['', 'small']) {
        const groundKey = `${gauge}railtrackspline`;
        const foundationKey = `${groundKey}foundation`;
        const groundAsset = assets[groundKey]!;
        const ground = renderFoxholeSceneV2SplineConnector(connector(groundKey), groundAsset);
        const foundation = renderFoxholeSceneV2SplineConnector(
            connector(foundationKey, { socketAttachments: { 'RailPath-5000-f': {} } }), assets[foundationKey],
        );
        const bed = ground.find(node => node.id === 'spline-connector-underlay');
        const sw = foundation.find(node => node.id === 'RailPath-5000-f');
        assert.ok(bed?.kind === 'mesh' && bed.laneOrder !== undefined);
        assert.equal(bed.resourceId, groundAsset.renderLayers.underlay!.resourceId);
        assert.ok(sw?.kind === 'sprite' && sw.laneOrder !== undefined);
        assert.ok(bed.laneOrder < sw.laneOrder);
        assert.ok(!foundation.some(node => node.id === 'spline-connector-underlay'));
        for (const trackNodes of [ground, foundation]) {
            const span = trackNodes.find(node => node.id === 'spline-connector-span');
            assert.ok(span?.laneOrder !== undefined && span.laneOrder > sw.laneOrder);
        }
    }
});

test('powerline stroke turns red beyond its maximum length and recovers when shortened', () => {
    const strokeColor = (endX: number) => {
        const path = renderFoxholeSceneV2SplineConnector(connector('powerline', { endX, maxLength: 500 }))[0];
        if (!path || path.kind !== 'graphics') {
            throw new Error('Expected a powerline graphics path.');
        }
        return path.commands.find(command => command.op === 'stroke')?.color;
    };

    assert.equal(strokeColor(501), SPLINE_PATH_INVALID_TINT);
    assert.equal(strokeColor(500), 0x000000);
});

test('tank stop markers use V1 centered anchors without applying authored offsets twice', () => {
    const nodes = renderFoxholeSceneV2SplineConnector(connector('tankstopsplinet3'), assets.tankstopsplinet3);
    const markers = nodes.filter(node => node.id.startsWith('spline-connector-interval'));
    assert.ok(markers.length > 2);
    for (const node of markers) {
        assert.equal(node.kind, 'sprite');
        if (node.kind === 'sprite') {
            assert.equal(node.anchorX, 0.5);
            assert.equal(node.anchorY, 0.5);
            assert.equal(node.y, 0);
        }
    }
});

test('tank stops cycle every published native marker variant in mesh order', () => {
    const original = assets.tankstopsplinet3!;
    const span = original.renderLayers.span!;
    const expanded = {
        ...original,
        renderLayers: {
            ...original.renderLayers,
            spanalt3: { ...span, resourceId: 'native-marker-four' },
            spanalt2: { ...span, resourceId: 'native-marker-three' },
        },
    };
    const resources = (asset: typeof original) => renderFoxholeSceneV2SplineConnector(
        connector('tankstopsplinet3'), asset,
    ).filter(node => node.id.startsWith('spline-connector-interval'))
        .map(node => node.kind === 'sprite' ? node.resourceId : 'unexpected');
    assert.deepEqual(resources(expanded).slice(0, 5), [
        span.resourceId, original.renderLayers.spanalt!.resourceId,
        'native-marker-three', 'native-marker-four', span.resourceId,
    ]);
    const legacy = { ...original, renderLayers: { span, spanalt: original.renderLayers.spanalt! } };
    assert.deepEqual(resources(legacy).slice(0, 5), [
        span.resourceId, original.renderLayers.spanalt!.resourceId,
        span.resourceId, original.renderLayers.spanalt!.resourceId, span.resourceId,
    ]);
});

test('land walls include the shared centered middle pillars and barbed wire ribbon', () => {
    const nodes = renderFoxholeSceneV2SplineConnector(connector('wallsplinet1'), assets.wallsplinet1);
    assert.ok(nodes.some(node => node.id.startsWith('spline-connector-middle-pillar')));
    assert.ok(nodes.some(node => node.id === 'spline-connector-barbed-wire' && node.kind === 'mesh'));
});

test('attached bridge endpoints omit their approach ramps without hiding the opposite ramp', () => {
    const nodes = renderFoxholeSceneV2SplineConnector(connector('fieldbridge', { startAttachmentNodeId: 'bridge-host' }), assets.fieldbridge);
    assert.ok(!nodes.some(node => node.id === 'spline-connector-back-ramp'));
    assert.ok(nodes.some(node => node.id === 'spline-connector-front-ramp'));
});

test('field bridge angle validation follows free ends and checks attached sockets', () => {
    const asset = assets.fieldbridge!;
    const template = createFoxholeSceneV2SplineProductData('fieldbridge', asset.connector!) as unknown as FoxholeSceneV2SplineConnectorData;
    const angled = { ...template, endX: 200, endY: 200 };
    const invalid = (patch: Partial<FoxholeSceneV2SplineConnectorData>) => {
        const nodes = renderFoxholeSceneV2SplineConnector({ ...angled, ...patch }, asset);
        const span = nodes.find(node => node.id === 'spline-connector-span');
        assert.ok(span?.kind === 'mesh');
        return span.tint === SPLINE_PATH_INVALID_TINT;
    };

    assert.equal(invalid({}), false, 'saved rotations do not constrain a disconnected bridge');
    assert.equal(invalid({ startAttachmentNodeId: 'host', startRotation: Math.PI / 4 }), false);
    assert.equal(invalid({ startAttachmentNodeId: 'host', startRotation: 0 }), true);
    assert.equal(invalid({ endAttachmentNodeId: 'host', endRotation: Math.PI / 4 }), false);
    assert.equal(invalid({ endAttachmentNodeId: 'host', endRotation: 0 }), true);
});

test('bridge pillars render above the approach ramps as in V1', () => {
    const nodes = renderFoxholeSceneV2SplineConnector(connector('fieldbridge'), assets.fieldbridge);
    const ramp = nodes.findIndex(node => node.id === 'spline-connector-front-ramp');
    const pillar = nodes.findIndex(node => node.id === 'spline-connector-front-trim');
    assert.ok(ramp >= 0 && pillar > ramp);
});

test('invalid pipe angles override custom and blueprint tints as in V1', () => {
    const nodes = renderFoxholeSceneV2SplineConnector(connector('facilitypipe', { maxTargetAngleDeg: 45, blueprint: true, tint: 0xFFFFFF }), assets.facilitypipe);
    const textured = nodes.filter(node => node.kind === 'sprite' || node.kind === 'mesh');
    assert.ok(textured.length > 0);
    assert.ok(textured.every(node => 'tint' in node && node.tint === SPLINE_PATH_INVALID_TINT));
});

test('ground pipe curvature rounds the ends while keeping a straight run between bends', () => {
    const asset = assets.facilitypipe!;
    const template = createFoxholeSceneV2SplineProductData('facilitypipe', asset.connector!) as unknown as FoxholeSceneV2SplineConnectorData;
    for (const direction of [-1, 1]) {
        const data = { ...template, endX: 0, endY: direction * 600, endRotation: 0 };
        const widths = [0, 0.5, 1].map(curveT => {
            const { points } = sampleFoxholeSceneV2Connector({ ...data, curveT }, asset);
            assert.deepEqual(points[0], { x: 0, y: 0 });
            assert.deepEqual(points.at(-1), { x: 0, y: data.endY });
            assert.ok(points[1]!.x > 0 && Math.abs(points[1]!.y) < 1e-6, 'starts along the first socket');
            assert.ok(points.at(-2)!.x > 0 && Math.abs(points.at(-2)!.y - data.endY) < 1e-6, 'ends along the second socket');
            const middle = points.filter(point => direction * point.y >= 150 && direction * point.y <= 450);
            assert.ok(middle.length > 10);
            assert.ok(middle.every(point => Math.abs(point.x - middle[0]!.x) < 1e-6), `straight middle at curvature ${curveT}`);
            return middle[0]!.x;
        });
        assert.ok(widths[0]! < widths[1]! && widths[1]! < widths[2]!, 'curvature still changes the pipe reach');
    }
    const short = sampleFoxholeSceneV2Connector({ ...template, endX: 120, curveT: 1 }, asset);
    assert.ok(short.points.every((point, index) => !index || point.x >= short.points[index - 1]!.x), 'a short span never doubles back');
});

test('ground pipe elbow reach uses the native buffer independently of the radius', () => {
    const asset = assets.facilitypipe!;
    const template = createFoxholeSceneV2SplineProductData('facilitypipe', asset.connector!) as unknown as FoxholeSceneV2SplineConnectorData;
    const singleElbow = { ...template, endX: 32, endY: 320, endRotation: -Math.PI / 2 };
    const pairedElbows = { ...template, startRotation: -Math.PI / 2, endRotation: -Math.PI / 2, endX: 320 };
    const farthest = (data: FoxholeSceneV2SplineConnectorData, axis: 'x' | 'y', metadata = asset) => Math.max(
        ...sampleFoxholeSceneV2Connector(data, metadata).points.map(point => Math.abs(point[axis])),
    );
    assert.ok(Math.abs(farthest(singleElbow, 'x') - 32) < 1e-6, 'single elbow stays within the target run');
    assert.ok(Math.abs(farthest(pairedElbows, 'y') - 32) < 1e-6, 'paired elbows fit against the adjacent structures');
    assert.ok(Math.abs(farthest({ ...pairedElbows, minRadius: 20 }, 'y') - 32) < 1e-6, 'a different radius keeps the inherited one-meter reach');
    const authored = { ...asset, connector: { ...asset.connector!, minBufferCm: 125 } };
    assert.ok(Math.abs(farthest(pairedElbows, 'y', authored) - 40) < 1e-6, 'an authored minimum buffer takes precedence');
    assert.ok(Math.abs(farthest({ ...pairedElbows, curveT: 0.06 }, 'y') - 35.84) < 1e-6, 'the comparison setting reaches 112 cm');
    assert.ok(Math.abs(farthest({ ...pairedElbows, curveT: 1 }, 'y') - 96) < 1e-6, 'the widest setting still reaches three meters');
});

test('nonzero pipe spans preserve native radius validation and underground exemptions', () => {
    const span = { startX: -120, startY: -20, startRotation: 0, endX: 120, endY: 20, endRotation: 0.25 };
    assert.equal(assets.facilitypipe?.connector?.enforceSplineModeCornerRadius, true);
    const pipe = renderFoxholeSceneV2SplineConnector(connector('facilitypipe', { ...span, minLength: 96, maxLength: 640,
        minRadius: 16, maxRadius: 96, maxBuffer: 96, curveT: 0 }), assets.facilitypipe);
    assert.ok(pipe.filter(node => node.kind === 'sprite' || node.kind === 'mesh').every(node => node.tint === SPLINE_PATH_INVALID_TINT));
    for (const key of ['facilitypipeunderground', 'facilitypipeoverhead']) {
        const nodes = renderFoxholeSceneV2SplineConnector(connector(key, { ...span, maxTargetAngleDeg: key.includes('underground') ? 1 : undefined }), assets[key]);
        assert.ok(nodes.filter(node => node.kind === 'sprite' || node.kind === 'mesh').every(node => node.tint !== SPLINE_PATH_INVALID_TINT));
    }
});

test('crane rail renders its continuous textured track from an interval catalog', () => {
    const asset = assets.cranerailtrackspline!;
    assert.ok(asset.renderLayers.span);
    assert.ok(asset.connector?.meshConfigs.some(config => config.mode.includes('spline')));
    // Preserve compatibility with the existing published catalog classification.
    const legacy = { ...asset, connector: { ...asset.connector!, pathStyle: 'interval' } };
    for (const endX of [160, 640, 960]) {
        const nodes = renderFoxholeSceneV2SplineConnector(connector('cranerailtrackspline', {
            endX, minLength: 160, maxLength: 960, minRadius: 0, maxRadius: 0,
        }), legacy);
        const span = nodes.find(node => node.id === 'spline-connector-span');
        assert.ok(span?.kind === 'mesh');
        assert.equal(span.resourceId, asset.renderLayers.span.resourceId);
        assert.ok(span.positions.length > 8);
        const xs = span.positions.filter((_, index) => index % 2 === 0);
        const ys = span.positions.filter((_, index) => index % 2 === 1);
        assert.ok(Math.max(...xs) - Math.min(...xs) >= endX - 1);
        assert.ok(Math.max(...ys) - Math.min(...ys) > 200);
        assert.equal(nodes.some(node => node.id.startsWith('spline-connector-interval')), false);
    }
});
