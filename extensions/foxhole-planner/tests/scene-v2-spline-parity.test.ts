import assert from 'node:assert/strict';
import test from 'node:test';
import assets from '#foxhole-scene-v2-assets';
import { parseNixieExtensionRenderPlanV1, SPLINE_PATH_INVALID_TINT } from '@nixiejs/extension-sdk/scene-v2';
import { createFoxholeSceneV2SplineProductData } from '../src/scene-v2-connector-products.ts';
import { isFoxholeRailCurveInvalid, sampleFoxholeSceneV2Connector } from '../src/scene-v2-connector-path.ts';
import { renderFoxholeSceneV2SplineConnector } from '../src/scene-v2-spline-connectors.ts';
import { renderFoxholeSceneV2Entity } from '../src/scene-v2-renderers.ts';
import { collectFoxholeInvalidPlacements } from '../src/structure-placement.ts';
import type { FoxholeSceneV2SplineConnectorData } from '../src/scene-v2-spline-connectors.ts';

const connector = (foxholeKey: string, patch: Partial<FoxholeSceneV2SplineConnectorData> = {}): FoxholeSceneV2SplineConnectorData => ({
    foxholeKey, startX: 0, startY: 0, startRotation: 0, endX: 500, endY: 0, endRotation: 0,
    minLength: 48, maxLength: 100000, minRadius: 24, maxRadius: 24, maxBuffer: 0, curveT: 1, blueprint: false, ...patch,
});

test('regular rails draw a circular U from the first heading using the catalog radius', () => {
    for (const key of ['smallrailtrackspline', 'railtrackspline']) {
        const asset = assets[key]!;
        const template = createFoxholeSceneV2SplineProductData(key, asset.connector!);
        const radius = Number(template.minRadius);
        const data = connector(key, { ...template, endX: 0, endY: 2 * radius, endRotation: 0 });
        const path = sampleFoxholeSceneV2Connector(data, asset);
        assert.deepEqual(path, sampleFoxholeSceneV2Connector({ ...data, railPathMode: undefined }, asset));
        assert.deepEqual(path, sampleFoxholeSceneV2Connector({ ...data, endRotation: Math.PI }, asset));
        assert.ok(path.points.every(point => Math.abs(Math.hypot(point.x, point.y - radius) - radius) < 1e-8), key);
        assert.ok(Math.abs(path.totalLength - Math.PI * radius) < 0.03, key);
        assert.equal(isFoxholeRailCurveInvalid(data, asset, path), false, key);
    }
});

test('new Biarc rails draw the two round lobes of an S and use both headings', () => {
    const key = 'smallrailtracksplinebiarc', asset = assets[key]!;
    const template = createFoxholeSceneV2SplineProductData(key, asset.connector!);
    const radius = 160;
    const data = connector(key, { ...template, endX: 0, endY: 4 * radius, endRotation: 0 });
    const path = sampleFoxholeSceneV2Connector(data, asset);
    assert.deepEqual(path, sampleFoxholeSceneV2Connector({ ...data, railPathMode: undefined }, asset));
    const half = (path.points.length - 1) / 2;
    assert.ok(path.points.slice(0, half + 1).every(point => point.x >= -1e-8
        && Math.abs(Math.hypot(point.x, point.y - radius) - radius) < 1e-8));
    assert.ok(path.points.slice(half).every(point => point.x <= 1e-8
        && Math.abs(Math.hypot(point.x, point.y - 3 * radius) - radius) < 1e-8));
    assert.notDeepEqual(path, sampleFoxholeSceneV2Connector({ ...data, endRotation: Math.PI }, asset));
    assert.equal(isFoxholeRailCurveInvalid(data, asset, path), false);
});

test('Foundation and Town tracks use Biarc even when saved with the old arc mode', () => {
    for (const key of ['railtracksplinefoundation', 'smallrailtracksplinefoundation', 'railtracksplinetown']) {
        const asset = assets[key]!;
        const template = createFoxholeSceneV2SplineProductData(key, asset.connector!);
        assert.equal(template.railPathMode, 'biarc');
        const data = connector(key, { ...template, endX: 800, endY: 450, endRotation: 0 });
        const path = sampleFoxholeSceneV2Connector(data, asset);
        assert.deepEqual(path, sampleFoxholeSceneV2Connector({ ...data, railPathMode: undefined }, asset));
        assert.deepEqual(path, sampleFoxholeSceneV2Connector({ ...data, railPathMode: 'arc' }, asset));
        assert.notDeepEqual(path, sampleFoxholeSceneV2Connector({ ...data, endRotation: Math.PI / 2 }, asset));
    }
});

test('single-arc rails with an invalid radius draw only red ties', () => {
    for (const key of ['railtrackspline', 'smallrailtrackspline']) {
        const asset = assets[key]!;
        const template = createFoxholeSceneV2SplineProductData(key, asset.connector!);
        const limit = Number(template.minRadius);
        for (const scale of [0.65, 0.8, 1.75]) {
            const invalid = scale < 1;
            const radius = limit * scale;
            const handle = radius * 4 * (Math.SQRT2 - 1) / 3;
            const data = { ...template, endX: radius, endY: radius, endRotation: Math.PI / 2,
                startHandleLength: handle, endHandleLength: handle };
            const entity = { entityId: key, revision: 1, components: [{ ownerId: 'nixie.foxhole-planner',
                componentId: 'spline-connector', version: 1, definitionAvailable: true, data }] };
            const diagnostic = collectFoxholeInvalidPlacements([entity], new Map(Object.entries(assets))).diagnosticFor(key);
            // The tightest narrow-gauge arc also fails horizontal reach, checked first.
            assert.equal(diagnostic?.key, Math.hypot(radius, radius) < Number(template.minLength) ? 'ConnectorTooShort'
                : invalid ? 'ConnectorRadiusInvalid' : undefined, key);
            const plan = parseNixieExtensionRenderPlanV1(renderFoxholeSceneV2Entity(entity));
            assert.ok(plan.root.kind === 'group');
            assert.equal(plan.root.children.some(node => node.id === 'spline-connector-span'), !invalid, key);
            assert.equal(plan.root.children.some(node => node.id === 'spline-connector-invalid-sleepers'), invalid, key);
            assert.equal(plan.spatial?.nodes.some(node => node.id === 'rail-span'), !invalid, key);
            assert.equal(plan.spatial?.modelMaterial?.color, invalid ? 0x641b27 : undefined, key);
        }
    }
});

test('Biarc, Foundation and Town tracks show only red ties below their extracted radii', () => {
    for (const key of ['smallrailtracksplinebiarc', 'smallrailtracksplinefoundation',
        'railtracksplinebiarc', 'railtracksplinefoundation', 'railtracksplinetown']) {
        const asset = assets[key]!;
        const template = createFoxholeSceneV2SplineProductData(key, asset.connector!);
        const sweep = (key.startsWith('small') ? 145 : 90) * Math.PI / 180;
        for (const ratio of [0.82, 0.98, 1, 1.02]) {
            const radius = Number(template.minRadius) * ratio;
            const savedData = { ...template, endX: 2 * radius * Math.sin(sweep),
                endY: 2 * radius * (1 - Math.cos(sweep)), blueprint: true };
            const data = connector(key, savedData);
            const path = sampleFoxholeSceneV2Connector(data, asset);
            assert.ok(Math.hypot(data.endX, data.endY) < data.maxLength, key);
            const invalid = ratio < 1;
            assert.equal(isFoxholeRailCurveInvalid(data, asset, path), invalid, key);
            const plan = parseNixieExtensionRenderPlanV1(renderFoxholeSceneV2Entity({ entityId: key, revision: 1,
                components: [{ ownerId: 'nixie.foxhole-planner', componentId: 'spline-connector', version: 1, definitionAvailable: true, data: savedData }] }));
            assert.ok(plan.root.kind === 'group');
            assert.equal(plan.root.children.some(node => node.id === 'spline-connector-span'), !invalid);
            const ties = plan.root.children.find(node => node.id === 'spline-connector-invalid-sleepers');
            assert.equal(ties?.kind, invalid ? 'graphics' : undefined);
            if (ties?.kind === 'graphics') {
                assert.ok(ties.commands.some(command => command.op === 'stroke' && command.color === SPLINE_PATH_INVALID_TINT));
            }
            if (invalid) assert.deepEqual(plan.spatial?.nodes.map(node => node.id), ['rail-sleepers']);
            assert.equal(plan.spatial?.modelMaterial?.color === 0x641b27, invalid);
        }
    }
});

test('a Biarc endpoint behind its first heading is invalid in any orientation', () => {
    const key = 'smallrailtracksplinebiarc', asset = assets[key]!;
    for (const angle of [0, Math.PI / 2, Math.PI]) {
        const data = connector(key, { endX: -50 * Math.cos(angle) - 400 * Math.sin(angle),
            endY: -50 * Math.sin(angle) + 400 * Math.cos(angle), startRotation: angle, endRotation: angle + Math.PI });
        const path = sampleFoxholeSceneV2Connector(data, asset);
        const advisoryAsset = { ...asset, connector: { ...asset.connector!, minRadiusCm: 0 } };
        assert.equal(isFoxholeRailCurveInvalid(data, advisoryAsset, path), true);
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

test('invalid Pipeline angles retain the original 2D color over custom and blueprint tints', () => {
    const nodes = renderFoxholeSceneV2SplineConnector(connector('facilitypipe', { maxTargetAngleDeg: 45, blueprint: true, tint: 0xFFFFFF }), assets.facilitypipe);
    const textured = nodes.filter(node => node.kind === 'sprite' || node.kind === 'mesh');
    assert.ok(textured.length > 0);
    assert.ok(textured.every(node => 'tint' in node && node.tint === SPLINE_PATH_INVALID_TINT));
});

test('straight pipeline spans keep only the textured end sections while elbows retain their shape', () => {
    const asset = assets.facilitypipe!;
    const template = createFoxholeSceneV2SplineProductData('facilitypipe', asset.connector!);
    function span(endX: number, endY: number, endRotation: number) {
        const data = connector('facilitypipe', { ...template, endX, endY, endRotation });
        const mesh = renderFoxholeSceneV2SplineConnector(data, asset).find(node => node.id === 'spline-connector-span');
        assert.ok(mesh?.kind === 'mesh');
        return mesh;
    }
    const straight = span(500, 0, Math.PI);
    assert.equal(straight.positions.length, 8);
    assert.equal(straight.indices.length, 6);
    assert.ok(straight.uvs[4]! > straight.uvs[0]!);
    assert.ok(span(0, 500, 0).positions.length > 8);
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

test('catalog pipes approach their front socket without doubling back as curvature changes', () => {
    const pipes = Object.entries(assets).filter(([, asset]) => asset.connector?.behavior?.pipeExtension);
    assert.ok(pipes.some(([, asset]) => asset.connector?.behavior?.undergroundPipe));
    for (const [key, asset] of pipes) {
        const template = createFoxholeSceneV2SplineProductData(key, asset.connector!);
        for (const curveT of [0, 0.5, 1]) {
            const data = connector(key, { ...template, endX: 320, curveT });
            const { points, totalLength } = sampleFoxholeSceneV2Connector(data, asset);
            assert.ok(Math.abs(totalLength - data.endX) < 1e-6, key);
            assert.ok(points.at(-2)!.x < data.endX, key);
            if (asset.connector?.pathStyle === 'straight-telescoping') continue;
            const elbow = { ...data, endX: 220, endY: 220, endRotation: data.endRotation + Math.PI / 2 };
            const bend = sampleFoxholeSceneV2Connector(elbow, asset);
            assert.ok(bend.points.every(point => point.y <= elbow.endY + 1e-6), key);
            assert.ok(bend.points.at(-2)!.y < elbow.endY, key);
        }
    }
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
    const key = 'cranerailtrackspline', asset = assets[key]!;
    assert.ok(asset.renderLayers.span);
    assert.ok(asset.connector?.meshConfigs.some(config => config.mode.includes('spline')));
    // Preserve compatibility with the existing published catalog classification.
    const legacy = { ...asset, connector: { ...asset.connector!, pathStyle: 'interval' } };
    const template = createFoxholeSceneV2SplineProductData(key, asset.connector!);
    for (const endX of [Number(template.minLength), 640, Number(template.maxLength)]) {
        const nodes = renderFoxholeSceneV2SplineConnector(connector(key, {
            ...template, endX, startRotation: Math.PI / 3, endRotation: Math.PI / 2,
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
