import assert from 'node:assert/strict';
import test from 'node:test';
import { parseNixieExtensionRenderPlanV1, type NixieComponentEntitySnapshotV1 as Entity } from '@nixiejs/extension-sdk/scene-v2';
import { isFoxholeConnectorLengthInvalid } from '../src/scene-v2-connector-path.ts';
import assets from '../src/scene-v2-assets-node.ts';
import { foxholeFoundationBuildSurfaces } from '../src/foundation-build-surfaces.ts';
import { connectorSurfaceRule, RAIL_END_SURFACE_QUERY, railTerrainBlocked } from '../src/connector-surfaces.ts';
import { finalizeFoxholeSurfacePlacement, proposeFoxholeFoundationAlignment } from '../src/surface-placement.ts';
import { createFoxholeSceneV2SplineProductData } from '../src/scene-v2-connector-products.ts';
import { resolveFoxholeSpatialSplineAttachments } from '../src/scene-v2-spatial-attachments.ts';
import { resolveFoxholeEntityAttachmentSockets } from '../src/scene-v2-attachment-sockets.ts';
import { renderFoxholeSceneV2Entity } from '../src/scene-v2-renderers.ts';
import { FOXHOLE_SPATIAL_INVALID_COLOR } from '../src/scene-v2-tint.ts';
import { createFoxholeSpatialProjection } from '../src/scene-v2-spatial-transforms.ts';
import { withFoxholeSceneV2TransformProposal } from '../src/scene-v2-core-transforms.ts';
import type { FoxholeSceneV2SplineConnectorData } from '../src/scene-v2-spline-connectors.ts';
import { FOXHOLE_FOUNDATION_SUPPORT_SETTING_ID, FOXHOLE_PLACEMENT_WARNING_SETTING_ID, collectFoxholeInvalidPlacements, inspectFoxholeStructureFoundationSupport,
    bunkerSplineDependencyKey, prepareFoxholeFoundationSupportNeighbors } from '../src/structure-placement.ts';
import { FOXHOLE_BOARD_UNITS_PER_METRE as metre } from '../src/scene-v2-footprints.ts';

const floorHeight = foxholeFoundationBuildSurfaces(assets.foundation012x2t1!)[0]!.elevation;
function entity(id: string, assetId: string, x = 0, elevation = 0, parentId?: string): Entity {
    return { entityId: id, revision: 0, components: [
        { ownerId: 'nixie.foxhole-planner', componentId: 'asset', version: 1, definitionAvailable: true, data: { assetId, catalogId: 'foxhole.structures' } },
        { ownerId: 'nixie.core', componentId: 'transform', version: 1, definitionAvailable: true, data: { x, y: 0, rotation: 0, scaleX: 1, scaleY: 1 } },
        { ownerId: 'nixie.core', componentId: 'spatial-transform', version: 1, definitionAvailable: true, data: { elevation, rotationX: 0, rotationY: 0, scaleZ: 1 } },
        { ownerId: 'nixie.core', componentId: 'hierarchy', version: 1, definitionAvailable: true, data: { ...(parentId ? { parentId } : {}), order: 0 } },
    ] };
}
test('bunker visuals depend on attached spline type and blueprint state, not span shape', () => {
    const catalog = new Map(Object.entries(assets));
    const room = entity('room', 'fortflamet3');
    const pipe = entity('pipe', 'facilitypipe');
    const key = (endX: number, blueprint = false, foxholeKey = 'facilitypipe', subject = room) =>
        bunkerSplineDependencyKey(subject, { ...pipe, revision: endX, components: [
            { ...pipe.components[0]!, componentId: 'spline-connector', data: { foxholeKey, endX, blueprint } },
        ] }, catalog);
    assert.ok(key(100));
    assert.equal(key(100), key(200));
    assert.notEqual(key(100), key(100, true));
    assert.notEqual(key(100), key(100, false, 'trenchconnector'));
    assert.equal(key(100, false, 'facilitypipe', pipe), undefined);
});

const building = entity('building', 'facilitypowerdiesel');
function run(entities: Entity[], x = 0, interaction: 'placement' | 'planar-translation' | 'transform' = 'planar-translation', id = 'building') {
    return finalizeFoxholeSurfacePlacement({ contractVersion: 1, entityId: id, interaction,
        transform: { x, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }, context: { contractVersion: 1, entities } }).transform;
}

function foundationSupportPlan(subject: Entity, ...neighbors: Entity[]) {
    const entities = [subject, ...neighbors];
    const nearby = prepareFoxholeFoundationSupportNeighbors(entities, new Map(Object.entries(assets)))(subject.entityId);
    const context = { contractVersion: 1 as const, entities: [subject, ...neighbors.filter(neighbor => nearby.includes(neighbor.entityId))] };
    const hidden = renderFoxholeSceneV2Entity(subject, context);
    assert.equal(hidden.root.children.some(node => node.id === 'foundation-support-overlay'), false);
    assert.equal(hidden.spatial?.markers?.some(marker => marker.id.startsWith('foundation-support-')) ?? false, false);
    return parseNixieExtensionRenderPlanV1(renderFoxholeSceneV2Entity(subject, { ...context,
        settings: { [FOXHOLE_FOUNDATION_SUPPORT_SETTING_ID]: true } }));
}

function assertFoundationSupportSamples(plan: ReturnType<typeof foundationSupportPlan>, hasPassed: boolean, hasFailed: boolean) {
    const group = plan.root.children.find(node => node.id === 'foundation-support-overlay');
    assert.ok(group?.kind === 'group');
    const graphics = group.children.find(node => node.id === 'foundation-support-graphics');
    assert.ok(graphics?.kind === 'graphics');
    const samples = plan.spatial?.markers?.filter(marker => marker.id.startsWith('foundation-support-sample-')) ?? [];
    assert.ok(samples.length);
    assert.equal(samples.some(marker => marker.label === 'Supported'), hasPassed);
    assert.equal(samples.some(marker => marker.label === 'Unsupported'), hasFailed);
    for (const color of new Set(samples.map(marker => marker.color))) {
        assert.ok(graphics.commands.some(command => command.op === 'fill' && command.color === color));
    }
}

function splitGravelFoundation(gap: number, rightElevation = 0) {
    const left = entity('left', 'foundation011x2t1', -(5 + gap) * metre / 2);
    const right = entity('right', 'foundation011x2t1', (5 + gap) * metre / 2, rightElevation);
    for (const deck of [left, right]) deck.components[1]!.data.rotation = Math.PI / 2;
    return [left, right] as const;
}

function assertSeamMarkers(plan: ReturnType<typeof foundationSupportPlan>) {
    const label = plan.spatial?.markers?.find(marker => marker.id === 'foundation-support-summary')?.label;
    assert.match(label ?? '', /· [1-9]\d* Seam · 0 Fail/);
    assert.ok(plan.spatial?.markers?.some(marker => marker.label === 'Supported Across Narrow Gap'));
}

function assertSpacedMarkers(plan: ReturnType<typeof foundationSupportPlan>) {
    const points = plan.spatial?.markers?.filter(marker => marker.id.startsWith('foundation-support-sample-')).map(marker => marker.point) ?? [];
    assert.ok(points.length > 1);
    for (const [index, [x, y]] of points.entries()) {
        assert.ok(points.slice(0, index).every(([px, py]) => Math.hypot(x - px, y - py) >= metre - 1e-6));
    }
    assert.match(plan.spatial?.markers?.find(marker => marker.id === 'foundation-support-summary')?.label ?? '', / (Shown|Points)$/);
}

test('foundation support shows authored deck and station samples for the aligned, rotated and edge cases', () => {
    const deck = entity('deck', 'foundation012x2t1');
    const station = entity('station', 'facilitytransferresource', 0, floorHeight);
    const far = entity('far', 'foundation012x2t1', 3000);
    const level = foundationSupportPlan(station, deck, far);
    assertFoundationSupportSamples(level, true, false);
    const footprint = level.spatial?.nodes.find(node => node.id === 'foundation-support-footprint-0');
    assert.ok(footprint?.kind === 'line' && footprint.closed);
    assert.deepEqual(footprint.points.slice(0, 2).map(value => Math.round(value * 1000) / 1000), [-157.312, -105.632]);

    station.components[1]!.data.rotation = Math.PI / 6;
    assertFoundationSupportSamples(foundationSupportPlan(station, deck), true, true);
    station.components[1]!.data.rotation = 0;
    station.components[1]!.data.x = 10;
    assertFoundationSupportSamples(foundationSupportPlan(station, deck), true, true);

    station.components[1]!.data.x = 0;
    assertFoundationSupportSamples(foundationSupportPlan(station, entity('small', 'foundation01t1')), true, true);
    assertFoundationSupportSamples(foundationSupportPlan(station, far), false, true);

    const cornerPlan = foundationSupportPlan(entity('corner', 'foundation02t1'));
    const corner = cornerPlan.spatial?.nodes.find(node => node.id === 'foundation-support-deck-0');
    assert.ok(corner?.kind === 'line' && corner.closed);
    const authored = foxholeFoundationBuildSurfaces(assets.foundation02t1!)[0]!;
    assert.deepEqual(corner.points, authored.polygon.flatMap(({ x, y }) => [x, y, authored.elevation + 0.4]));
});

test('the Resource Transfer Station spans a narrow seam at both recorded headings', () => {
    const decks = splitGravelFoundation(0.75);
    const station = entity('station', 'facilitytransferresource', 0.05 * metre, floorHeight);
    const assetMap = new Map(Object.entries(assets));
    for (const rotation of [0, Math.PI / 2]) {
        station.components[1]!.data.rotation = rotation;
        const scene = [station, ...decks];
        assert.equal(collectFoxholeInvalidPlacements(scene, assetMap).has('station'), false);
        const supported = foundationSupportPlan(station, ...decks);
        assertFoundationSupportSamples(supported, true, false);
        assertSeamMarkers(supported);
    }
    station.components[1]!.data.rotation = 0;
    const tooWide = [station, ...splitGravelFoundation(1.5)];
    const { samples } = inspectFoxholeStructureFoundationSupport(station, { contractVersion: 1, entities: tooWide }, assets)!;
    assert.ok(samples.slice(0, 4).every(sample => sample.supported));
    assert.ok(samples.slice(4).some(sample => !sample.supported), 'passing corners alone cannot validate a wide gap');
    assert.equal(collectFoxholeInvalidPlacements(tooWide, assetMap).has('station'), true);
    assert.equal(collectFoxholeInvalidPlacements([station, ...splitGravelFoundation(0.75, 0.1 * metre)], assetMap).has('station'), true);
    assertFoundationSupportSamples(foundationSupportPlan(station, decks[0]), true, true);
    station.components[1]!.data.y = 2 * metre;
    assertFoundationSupportSamples(foundationSupportPlan(station, ...decks), true, true);
});

test('the Liquid Transfer Station shares the seam behavior at both recorded headings', () => {
    const decks = splitGravelFoundation(0.75);
    const station = entity('station', 'facilitytransferliquid', 0.05 * metre, floorHeight);
    const assetMap = new Map(Object.entries(assets));
    for (const rotation of [0, Math.PI / 2]) {
        station.components[1]!.data.rotation = rotation;
        assert.equal(collectFoxholeInvalidPlacements([station, ...decks], assetMap).has('station'), false);
        assertSeamMarkers(foundationSupportPlan(station, ...decks));
    }
    station.components[1]!.data.y = 3 * metre;
    assert.equal(collectFoxholeInvalidPlacements([station, ...decks], assetMap).has('station'), true);
    assertFoundationSupportSamples(foundationSupportPlan(station, ...decks), true, true);
});

test('the visible station grid requires the deck elevation on both slabs and the seam', () => {
    const decks = splitGravelFoundation(0.95);
    const deckHeight = Math.max(...foxholeFoundationBuildSurfaces(assets.foundation011x2t1!).map(deck => deck.elevation));
    const station = entity('station', 'facilitytransferliquid', 0, deckHeight);
    const entities = [station, ...decks];
    const assetMap = new Map(Object.entries(assets));
    const support = foundationSupportPlan(station, ...decks);
    assertSeamMarkers(support);
    assert.equal(collectFoxholeInvalidPlacements(entities, assetMap).has('station'), false);

    for (const height of [0, deckHeight + metre]) {
        station.components[2]!.data.elevation = height;
        assert.equal(collectFoxholeInvalidPlacements(entities, assetMap).has('station'), true);
        assertFoundationSupportSamples(foundationSupportPlan(station, ...decks), false, true);
    }
});

test('the staged Liquid Transfer Station verdict agrees with the visible grid', () => {
    const decks = splitGravelFoundation(1.33795);
    const leftX = Number(decks[0].components[1]!.data.x);
    const station = entity('station', 'facilitytransferliquid', leftX + 23.85226, floorHeight);
    station.components[1]!.data.y = 6.68309;
    station.components[1]!.data.rotation = -Math.PI / 2;
    const entities = [station, ...decks];
    const assetMap = new Map(Object.entries(assets));
    const supported = foundationSupportPlan(station, ...decks);
    assert.equal(collectFoxholeInvalidPlacements(entities, assetMap).has('station'), false);
    assertFoundationSupportSamples(supported, true, false);
    assert.match(supported.spatial!.markers!.find(marker => marker.id === 'foundation-support-summary')!.label!,
        /9 Pass · 0 Fail · 9 Points$/);

    // At the rejected heading and offset, only one interior probe lands in the seam.
    station.components[1]!.data.x = 67.80777;
    const offCenter = foundationSupportPlan(station, ...decks);
    assert.equal(collectFoxholeInvalidPlacements(entities, assetMap).has('station'), true);
    const failed = offCenter.spatial!.markers!.filter(marker => marker.label === 'Unsupported');
    assert.deepEqual(failed.map(({ point }) => point.slice(0, 2).map(value => +value.toFixed(3))), [[4.032, -50.72]]);

    // Center three probes in the gap without moving either slab.
    station.components[1]!.data.x = 0;
    const unsupported = foundationSupportPlan(station, ...decks);
    assert.equal(collectFoxholeInvalidPlacements(entities, assetMap).has('station'), true);
    assertFoundationSupportSamples(unsupported, true, true);
    assert.equal(unsupported.spatial!.markers!.filter(marker => marker.label === 'Unsupported').length, 3);
    const outline = unsupported.spatial!.nodes.find(node => node.id === 'foundation-support-footprint-0');
    assert.ok(outline?.kind === 'line');
    assert.equal(outline.color, 0xff606b);

    decks[1].components[1]!.data.x = leftX + 5.95 * metre;
    const narrow = foundationSupportPlan(station, ...decks);
    assert.equal(collectFoxholeInvalidPlacements(entities, assetMap).has('station'), false);
    assertSeamMarkers(narrow);
});

test('the earlier angled station clears all nine probes at the staged foundation gap', () => {
    const decks = splitGravelFoundation(1.33795);
    const station = entity('station', 'facilitytransferliquid', -31.82002, floorHeight);
    station.components[1]!.data.y = 3.85427;
    station.components[1]!.data.rotation = -1.692552;
    assert.equal(collectFoxholeInvalidPlacements([station, ...decks], new Map(Object.entries(assets))).has('station'), false);
    const label = foundationSupportPlan(station, ...decks).spatial!.markers!
        .find(marker => marker.id === 'foundation-support-summary')!.label;
    assert.match(label!, /9 Pass · 0 Fail · 9 Points$/);
});

test('facilities use their scaled procedural support footprints on rotated foundations', () => {
    const assetMap = new Map(Object.entries(assets));
    const deckId = 'foundation01t1';
    const elevation = Math.max(...foxholeFoundationBuildSurfaces(assets[deckId]!).map(surface => surface.elevation));
    const yaw = Math.PI / 3;
    for (const [id, bounds, offset] of [
        ['facilityvehiclefactory1', [-6.95, -4.25, 6.95, 4.25], 0],
        ['facilityvehiclefactory2', [-8.925, -4.6, 10.575, 4.6], 0],
        ['facilitymodificationcenter', [-7.75, -5.7, 7.75, 5.7], 0],
        ['facilitycatwalkstairs', [-11.1, -1.25, 0, 1.25], 0],
        ['facilitycatwalkplatform', [-1.29675, -1.29675, 1.29675, 1.29675], 1.23],
        ['facilitycrane', [-1.65, -1.65, 1.65, 1.65], 1],
        ['rocketsite', [-11.5, -11.5, 11.5, 11.5], 0],
        ['powerbox', [-0.89, -0.44, 0.89, 0.44], 1.8],
    ] as const) {
        const station = entity('station', id, offset * metre * Math.cos(yaw), elevation);
        const deck = entity('deck', deckId);
        station.components[1]!.data.y = offset * metre * Math.sin(yaw);
        station.components[1]!.data.rotation = yaw;
        deck.components[1]!.data.rotation = yaw;
        const entities = [station, deck];
        const inspection = inspectFoxholeStructureFoundationSupport(station, { contractVersion: 1, entities }, assets)!;
        const [polygon] = inspection.polygons;
        const actualBounds = [
            Math.min(...polygon!.map(point => point.x)), Math.min(...polygon!.map(point => point.y)),
            Math.max(...polygon!.map(point => point.x)), Math.max(...polygon!.map(point => point.y)),
        ];
        assert.ok(actualBounds.every((value, index) => Math.abs(value / metre - bounds[index]!) < 1e-6), id);
        assert.equal(inspection.samples.length, 9, id);
        assert.equal(collectFoxholeInvalidPlacements(entities, assetMap).has('station'), true, id);
        assertFoundationSupportSamples(foundationSupportPlan(station, deck), true, true);

        deck.components[1]!.data.scaleX = 6;
        deck.components[1]!.data.scaleY = 6;
        assert.equal(collectFoxholeInvalidPlacements(entities, assetMap).has('station'), false, id);
        assertFoundationSupportSamples(foundationSupportPlan(station, deck), true, false);
    }
});

test('the scaled Power Switch support fits when its full Use Area overhangs the foundation', () => {
    const deck = entity('deck', 'foundation01t1');
    const elevation = Math.max(...foxholeFoundationBuildSurfaces(assets.foundation01t1!).map(surface => surface.elevation));
    const station = entity('station', 'powerbox', 1.4 * metre, elevation);
    assert.equal(collectFoxholeInvalidPlacements([station, deck], new Map(Object.entries(assets))).has('station'), false);
    assertFoundationSupportSamples(foundationSupportPlan(station, deck), true, false);
});

test('a rotated Liquid Transfer Station checks the corners, center, and four interior points', () => {
    const decks = splitGravelFoundation(0.82);
    const station = entity('station', 'facilitytransferliquid', -0.2 * metre, floorHeight);
    const yaw = Math.PI / 2 - 7 * Math.PI / 180;
    const transform = station.components[1]!.data;
    transform.rotation = yaw;
    const entities = [station, ...decks];
    const context = { contractVersion: 1 as const, entities };
    const inspection = inspectFoxholeStructureFoundationSupport(station, context, assets)!;
    const [polygon] = inspection.polygons;
    const left = Math.min(...polygon!.map(({ x }) => x));
    const top = Math.min(...polygon!.map(({ y }) => y));
    const right = Math.max(...polygon!.map(({ x }) => x));
    const bottom = Math.max(...polygon!.map(({ y }) => y));
    const x = (left + right) / 2;
    const y = (top + bottom) / 2;
    const same = (a: number, b: number) => Math.abs(a - b) < 1e-6;
    assert.equal(inspection.samples.length, 9);
    const expected = [[left, top], [left, bottom], [right, top], [right, bottom], [x, y],
        [(left + x) / 2, y], [(right + x) / 2, y], [x, (top + y) / 2], [x, (bottom + y) / 2]] as const;
    for (const [sampleX, sampleY] of expected) {
        assert.ok(inspection.samples.some(({ point: [px, py] }) => same(px, sampleX) && same(py, sampleY)));
    }
    const rim = 5 * metre - Math.max(...polygon!.map(({ x, y }) => x * Math.sin(yaw) + y * Math.cos(yaw)));
    const assetMap = new Map(Object.entries(assets));
    transform.y = rim - 0.01 * metre;
    assert.equal(collectFoxholeInvalidPlacements(entities, assetMap).has('station'), false);
    const validPlan = foundationSupportPlan(station, ...decks);
    assertSeamMarkers(validPlan);
    transform.y = rim + 0.01 * metre;
    assert.equal(collectFoxholeInvalidPlacements(entities, assetMap).has('station'), true);
    const invalidPlan = foundationSupportPlan(station, ...decks);
    assertFoundationSupportSamples(invalidPlan, true, true);
    const gridPoints = (plan: ReturnType<typeof foundationSupportPlan>) => plan.spatial!.markers!
        .filter(marker => marker.id.startsWith('foundation-support-sample-'))
        .map(marker => marker.point.map(value => +value.toFixed(6)));
    assert.deepEqual(gridPoints(invalidPlan), gridPoints(validPlan));
    transform.scaleX = 0.5;
    transform.scaleY = 0.75;
    assert.deepEqual(gridPoints(foundationSupportPlan(station, ...decks)), gridPoints(validPlan));
});

test('only rail length checks absorb sub-millimetre socket rounding at both catalog limits', () => {
    const rails = Object.entries(assets).filter(([, asset]) => asset.connector?.behavior?.railTrack);
    assert.ok(rails.length);
    for (const [key, asset] of [...rails, ['facilitypipe', assets.facilitypipe!] as const]) {
        const spline = createFoxholeSceneV2SplineProductData(key, asset.connector!) as unknown as FoxholeSceneV2SplineConnectorData;
        const invalid = (length: number) => isFoxholeConnectorLengthInvalid({
            ...spline, startX: 0, startY: 0, endX: length, endY: 0,
        }, asset);
        for (const [limit, sign] of [[spline.minLength, -1], [spline.maxLength, 1]] as const) {
            assert.equal(invalid(limit), false, key);
            assert.equal(invalid(limit + sign * 0.031), !asset.connector?.behavior?.railTrack, key);
            assert.equal(invalid(limit + sign * 0.033), true, key);
            const branch = (offset: number) => isFoxholeConnectorLengthInvalid({
                ...spline, startX: 0, startY: 0, endX: limit + sign * offset, endY: 0,
                startAttachmentNodeId: 'host', startAttachmentSocketName: 'RailPath-7929-f',
            }, asset);
            assert.equal(branch(0.0465), !asset.connector?.behavior?.railTrack, key);
            assert.equal(branch(0.049), true, key);
        }
    }
});

test('placed foundation tracks warn when the rail path lacks support at its saved height', () => {
    for (const key of ['smallrailtracksplinefoundation', 'railtracksplinefoundation']) {
        const rail = entity('rail', key, -100);
        const deck = entity('deck', 'foundation012x2t1');
        const spline = createFoxholeSceneV2SplineProductData(key, assets[key]!.connector!);
        Object.assign(spline, { startX: 0, startY: 0, endX: 200, endY: 0 });
        rail.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'spline-connector', version: 1, definitionAvailable: true, data: spline });
        const plan = (entities: Entity[], enabled = true) => renderFoxholeSceneV2Entity(rail, {
            contractVersion: 1, entities, settings: { [FOXHOLE_PLACEMENT_WARNING_SETTING_ID]: enabled },
        });
        const invalidColor = (entities: Entity[], enabled = true) => plan(entities, enabled).spatial?.modelMaterial?.color;
        assert.equal(invalidColor([rail]), FOXHOLE_SPATIAL_INVALID_COLOR);
        const group = (invalid: boolean) => renderFoxholeSceneV2Entity(rail, {
            contractVersion: 1, entities: [rail], settings: { [FOXHOLE_PLACEMENT_WARNING_SETTING_ID]: true,
                'nixie.scene.deferPlacement': true, 'nixie.scene.invalidPlacement': invalid },
        }).spatial?.modelMaterial?.color;
        assert.equal(group(false), undefined, 'a group preview does not resample the missing deck');
        assert.equal(group(true), FOXHOLE_SPATIAL_INVALID_COLOR, 'committed overlap warnings survive a redraw');
        assert.equal(invalidColor([rail], false), undefined);
        assert.equal(invalidColor([rail, deck]), FOXHOLE_SPATIAL_INVALID_COLOR, 'a deck above the saved rail cannot support it');
        rail.components[2]!.data.elevation = floorHeight;
        assert.equal(invalidColor([rail, deck]), undefined);
        rail.components[1]!.data.y = 159;
        assert.equal(invalidColor([rail, deck]), undefined, 'artwork can overhang while the sampled rail path is supported');
        rail.components[1]!.data.x = -160.00036620378;
        assert.equal(invalidColor([rail, deck]), undefined, 'resolved rail socket barely outside the deck');
        rail.components[1]!.data.x = -160.033;
        assert.equal(invalidColor([rail, deck]), FOXHOLE_SPATIAL_INVALID_COLOR, 'over a millimetre outside');
        rail.components[1]!.data.x = -20;
        assert.equal(invalidColor([rail, deck]), FOXHOLE_SPATIAL_INVALID_COLOR, 'the end of the path extends outside the deck');
    }
});

test('foundation spline warnings require both crane rails and both bridge and overhead pipe ends', () => {
    const tint = (subject: Entity, decks: Entity[]) => renderFoxholeSceneV2Entity(subject, {
        contractVersion: 1, entities: [subject, ...decks], settings: { [FOXHOLE_PLACEMENT_WARNING_SETTING_ID]: true },
    }).spatial?.modelMaterial?.color;
    const makeSpline = (key: string, length: number) => {
        const subject = entity(key, key, -length / 2, floorHeight);
        subject.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'spline-connector', version: 1, definitionAvailable: true,
            data: { ...createFoxholeSceneV2SplineProductData(key, assets[key]!.connector!), startX: 0, startY: 0, endX: length, endY: 0 } });
        return subject;
    };
    const left = entity('left', 'foundation012x2t1', -224);
    const right = entity('right', 'foundation012x2t1', 224);
    const bridge = makeSpline('facilitycatwalkbridge', 448);
    const pipe = makeSpline('facilitypipeoverhead', 448);
    assert.equal(tint(bridge, []), FOXHOLE_SPATIAL_INVALID_COLOR);
    assert.equal(tint(bridge, [left]), FOXHOLE_SPATIAL_INVALID_COLOR);
    assert.equal(tint(bridge, [left, right]), undefined);
    assert.equal(tint(pipe, []), FOXHOLE_SPATIAL_INVALID_COLOR);
    assert.equal(tint(pipe, [left]), FOXHOLE_SPATIAL_INVALID_COLOR);
    assert.equal(tint(pipe, [right]), FOXHOLE_SPATIAL_INVALID_COLOR);
    assert.equal(tint(pipe, [left, right]), undefined, 'the span can bridge a gap between supported legs');
    const lowerDeck = entity('lower-deck', 'foundation012x2t1', 224, -32);
    assert.equal(tint(pipe, [left, lowerDeck]), FOXHOLE_SPATIAL_INVALID_COLOR, 'a deck below the right leg does not support it');

    const crane = makeSpline('cranerailtrackspline', 200);
    const upper = entity('upper', 'foundation012x2t1');
    const lower = entity('lower', 'foundation012x2t1');
    upper.components[1]!.data.y = 200;
    lower.components[1]!.data.y = -200;
    assert.equal(tint(crane, []), FOXHOLE_SPATIAL_INVALID_COLOR);
    assert.equal(tint(crane, [upper]), FOXHOLE_SPATIAL_INVALID_COLOR);
    assert.equal(tint(crane, [upper, lower]), undefined, 'the two rails can sit on separate decks');
    const seat = (span: Entity, decks: Entity[]) => finalizeFoxholeSurfacePlacement({ contractVersion: 1,
        entityId: span.entityId, interaction: 'placement', groundElevation: 0,
        transform: { x: Number(span.components[1]!.data.x), y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        context: { contractVersion: 1, entities: [span, ...decks] } }).transform.elevation;
    for (const span of [pipe, bridge, crane]) {
        const decks = span === crane ? [upper, lower] : [left, right];
        const catalog = new Map(Object.entries(assets));
        assert.equal(collectFoxholeInvalidPlacements([span], catalog).diagnosticFor(span.entityId)?.key,
            'TooFarFromFoundation', span.entityId);
        assert.equal(collectFoxholeInvalidPlacements([span, decks[0]!], catalog).diagnosticFor(span.entityId)?.key,
            'TooFarFromFoundation', span.entityId);
        const supported = collectFoxholeInvalidPlacements([span, ...decks], catalog);
        assert.equal(supported.has(span.entityId), false);
        assert.equal(supported.diagnosticFor(span.entityId), undefined, span.entityId);
        span.components[2]!.data.elevation = 0;
        assert.equal(seat(span, decks), floorHeight);
        assert.equal(seat(span, decks.slice(0, 1)), undefined);
    }
    for (const [cm, valid] of [[2, true], [2.1, false], [-40, true], [-40.1, false]] as const) {
        crane.components[2]!.data.elevation = floorHeight + cm * metre / 100;
        assert.equal(tint(crane, [upper, lower]) === FOXHOLE_SPATIAL_INVALID_COLOR, !valid, String(cm));
    }
    crane.components[2]!.data.elevation = floorHeight;
    upper.components[1]!.data.y = 280;
    assert.equal(tint(crane, [upper, lower]), FOXHOLE_SPATIAL_INVALID_COLOR, 'the centre fits but one footprint edge overhangs');
});

test('both gauges and path modes check each rail end on its own deck or known terrain', () => {
    const catalog = new Map(Object.entries(assets));
    const keys = Object.keys(assets).filter(key => assets[key]!.connector?.behavior?.railTrack && !assets[key]!.requiresFoundation);
    assert.ok(keys.length >= 4);
    for (const key of keys) {
        const asset = assets[key]!;
        const rule = connectorSurfaceRule(asset);
        assert.ok(rule?.kind === 'mixed-rail', key);
        const max = (key.startsWith('small') ? 60 : 70) * metre / 100;
        const rail = entity('rail', key, -224);
        const spline = { ...createFoxholeSceneV2SplineProductData(key, asset.connector!), startX: 0, startY: 0,
            startZ: 0, endX: 448, endY: 0, endZ: 0 };
        rail.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'spline-connector', version: 1,
            definitionAvailable: true, data: spline });
        const deck = entity('deck', 'foundation012x2t1', 224);
        const context = { contractVersion: 1 as const, entities: [rail, deck], settings: { [FOXHOLE_PLACEMENT_WARNING_SETTING_ID]: true } };
        const result = finalizeFoxholeSurfacePlacement({ contractVersion: 1, entityId: 'rail', interaction: 'placement',
            transform: { x: -224, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }, context });
        const patch = result.transaction?.operations[0];
        assert.ok(patch?.op === 'patch');
        assert.deepEqual(patch.set, { endZ: floorHeight });
        const warning = () => renderFoxholeSceneV2Entity(rail, context).spatial?.modelMaterial?.color === FOXHOLE_SPATIAL_INVALID_COLOR;
        for (const [delta, blocked] of [[max, false], [max + 0.01, true], [-0.4 * metre, false], [-0.41 * metre, true]] as const) {
            spline.endZ = floorHeight + delta;
            assert.equal(warning(), blocked, key + ' deck ' + delta);
        }
        spline.endZ = floorHeight;
        const invalid = (height: number | null) => {
            const seen: number[] = [];
            const ids = collectFoxholeInvalidPlacements(context.entities, catalog, (samples, kind) =>
                kind === RAIL_END_SURFACE_QUERY && railTerrainBlocked(samples, x => { seen.push(x); return height; }));
            assert.deepEqual(seen, [-224], 'only the uncovered end should query terrain');
            return ids.has('rail');
        };
        assert.equal(invalid(null), false);
        assert.equal(invalid(-max), false);
        assert.equal(invalid(-max - 0.01), true);
        assert.equal(invalid(0.41 * metre), true);
        const detailed = (height: number | null) => {
            const terrainElevation = () => height;
            const blocks = Object.assign((samples: readonly { x: number; y: number }[], kind?: string) =>
                kind === RAIL_END_SURFACE_QUERY && railTerrainBlocked(samples, terrainElevation), { terrainElevation });
            return collectFoxholeInvalidPlacements(context.entities, catalog, blocks).diagnostics.get('rail')?.key;
        };
        assert.equal(detailed(-max - 0.01), 'PlacementIsFloating');
        assert.equal(detailed(0.41 * metre), 'StructureUnderLandscape');
        assert.equal(detailed(-max), undefined);
        assert.equal(detailed(null), undefined);
    }
    for (const key of ['facilitypipeunderground', 'facilitypipe', 'railtracksplinetown', 'facilityroad']) {
        assert.equal(connectorSurfaceRule(assets[key]), undefined, key);
    }
});

test('foundation track shows path samples that agree with rail seating on a single authored deck', () => {
    const key = 'smallrailtracksplinefoundation';
    const rail = entity('rail', key, -100);
    const deck = entity('deck', 'foundation012x2t1');
    const spline = createFoxholeSceneV2SplineProductData(key, assets[key]!.connector!);
    Object.assign(spline, { startX: 0, startY: 0, endX: 200, endY: 0 });
    rail.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'spline-connector', version: 1, definitionAvailable: true, data: spline });
    const supported = foundationSupportPlan(rail, deck);
    assertFoundationSupportSamples(supported, true, false);
    assertSpacedMarkers(supported);
    assert.ok(supported.spatial?.nodes.some(node => node.id === 'foundation-support-rail-path' && node.kind === 'line' && !node.closed));
    assert.equal(run([rail, deck], -100, 'placement', 'rail').elevation, floorHeight);

    // The track can visually overhang the deck while its sampled path still sits on it.
    rail.components[1]!.data.y = 159;
    assertFoundationSupportSamples(foundationSupportPlan(rail, deck), true, false);
    rail.components[1]!.data.x = -20;
    assertFoundationSupportSamples(foundationSupportPlan(rail, deck), true, true);
    assert.equal(run([rail, deck], -20, 'placement', 'rail').elevation, undefined);
});

test('curved foundation track seats onto both slabs or the seam at its free tip', () => {
    const key = 'smallrailtracksplinefoundation';
    const rail = entity('rail', key, 4 * metre);
    rail.components[1]!.data.y = 4 * metre;
    const spline = createFoxholeSceneV2SplineProductData(key, assets[key]!.connector!);
    Object.assign(spline, { startX: 0, startY: 0, startRotation: -Math.PI / 2,
        endX: -4 * metre, endY: -8 * metre, endRotation: -3 * Math.PI / 4 });
    rail.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'spline-connector', version: 1, definitionAvailable: true, data: spline });
    const decks = splitGravelFoundation(0.75);
    const height = Math.max(...foxholeFoundationBuildSurfaces(assets.foundation011x2t1!).map(deck => deck.elevation));
    const seat = (floors: readonly Entity[], groundElevation = 0) => finalizeFoxholeSurfacePlacement({ contractVersion: 1,
        entityId: 'rail', interaction: 'placement', groundElevation,
        transform: { x: 4 * metre, y: 4 * metre, rotation: 0, scaleX: 1, scaleY: 1 },
        context: { contractVersion: 1, entities: [rail, ...floors] },
    }).transform.elevation;

    // The upper tip in the first clip reaches the seam while the lower span sits on the right slab.
    assert.equal(seat(decks), height);
    assertSeamMarkers(foundationSupportPlan(rail, ...decks));
    assert.equal(seat([decks[1]]), undefined);
    assert.equal(seat(splitGravelFoundation(1.5)), undefined);
    assert.equal(seat(splitGravelFoundation(0.75, 0.1 * metre)), undefined);
    assert.equal(seat(decks, height + metre), undefined, 'placement cannot lower the track from a higher terrain proposal');

    // The same curve can continue onto the opposite slab, but must stop within the supported span.
    spline.endX = -5.5 * metre;
    assert.equal(seat(decks), height);
    assertSeamMarkers(foundationSupportPlan(rail, ...decks));
    spline.endY = -10 * metre;
    assert.equal(seat(decks), undefined);
    assertFoundationSupportSamples(foundationSupportPlan(rail, ...decks), true, true);
});
test('ground height follows the authored BuildSurface collider', () => {
    assert.ok(Math.abs(floorHeight - 12.8) < 0.01);
    const foundation = entity('floor', 'foundation012x2t1');
    const before = structuredClone([building, foundation]);
    assert.equal(run([building, foundation], 0, 'placement').elevation, floorHeight);
    assert.equal(run([building, foundation]).elevation, floorHeight);
    assert.equal(run([building, foundation], 1000).elevation, 0);
    assert.deepEqual([building, foundation], before);
});
test('highest overlapping foundation surface includes elevation and scale', () => {
    const low = entity('low', 'foundation012x2t1', 0, 32);
    const high = entity('high', 'foundation012x2t1', 0, 80);
    high.components[2]!.data.scaleZ = 2;
    assert.equal(run([building, low, high]).elevation, 80 + floorHeight * 2);
});
test('placement uses the highest deck as its rotation origin and preserves fine adjustments', () => {
    const parent = entity('parent', '');
    parent.components[1]!.data.rotation = Math.PI / 6;
    const subject = entity('building', 'facilitypowerdiesel', 0, 0, parent.entityId);
    const low = entity('low', 'foundation012x2t1', 0, 16);
    const high = entity('high', 'foundation012x2t1', 0, 24);
    high.components[1]!.data.rotation = Math.PI / 4;
    const request = {
        contractVersion: 1 as const, interaction: 'placement' as const, entityId: subject.entityId,
        transform: { x: 0, y: 0, rotation: Math.PI / 12, scaleX: 1, scaleY: 1 },
        context: { contractVersion: 1 as const, entities: [subject, parent, low, high],
            settings: { 'nixie.foxhole-planner.foundation.snap-rotation': true } },
    };
    const placed = finalizeFoxholeSurfacePlacement(request).transform;
    assert.equal(placed.elevation, 24 + floorHeight);
    assert.ok(Math.abs(placed.rotation! - Math.PI / 6) < 1e-8);
    const unrotated = finalizeFoxholeSurfacePlacement({ ...request, transform: { ...request.transform, rotation: 0 } }).transform;
    assert.ok(Math.abs(unrotated.rotation! - Math.PI / 12) < 1e-8);
    const bypassed = finalizeFoxholeSurfacePlacement({ ...request, snappingEnabled: false }).transform;
    assert.equal(bypassed.rotation, undefined);
    assert.equal(bypassed.elevation, placed.elevation);
    assert.equal(finalizeFoxholeSurfacePlacement({ ...request, interaction: 'planar-translation' }).transform.rotation, undefined);
    assert.equal(finalizeFoxholeSurfacePlacement({ ...request, context: { ...request.context, settings: {} } }).transform.rotation, undefined);
    const enabledByShift = finalizeFoxholeSurfacePlacement({ ...request, snappingEnabled: false,
        context: { ...request.context, settings: { 'nixie.foxhole-planner.foundation.snap-rotation': false } } }).transform;
    assert.deepEqual(enabledByShift, placed);
    assert.equal(finalizeFoxholeSurfacePlacement({ ...request, transform: { ...request.transform, x: 1000 } }).transform.rotation, undefined);
    subject.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'socket-attachments', version: 1,
        definitionAvailable: true, data: { attachments: [{ localSocketName: 'A', targetEntityId: high.entityId, targetSocketName: 'B' }] } });
    assert.equal(finalizeFoxholeSurfacePlacement(request).transform.rotation, undefined);
});
test('dragging transfers a building’s angle between foundation frames without accumulating rotation', () => {
    const start = entity('start', 'foundation012x2t1');
    start.components[1]!.data.rotation = Math.PI / 6;
    const end = entity('end', 'foundation012x2t1', 600, 16);
    end.components[1]!.data.rotation = Math.PI / 3;
    const subject = entity('building', 'facilitypowerdiesel', 0, floorHeight);
    const rotation = Math.PI / 4;
    subject.components[1]!.data.rotation = rotation;
    const request = {
        contractVersion: 1 as const, entityId: subject.entityId, interaction: 'planar-translation' as const,
        transform: { x: 600, y: 0, rotation, scaleX: 1, scaleY: 1 },
        geometryGesture: { phase: 'preview' as const, handleId: 'object-translation', worldPoint: { x: 600, y: 0 },
            snappingEnabled: true, hoveredEntityIds: [] },
        context: { contractVersion: 1 as const, entities: [subject, start, end],
            settings: { 'nixie.foxhole-planner.foundation.snap-rotation': true,
                'nixie.scene.dragStartPosition': `0,0,${floorHeight}` } },
    };
    const preview = finalizeFoxholeSurfacePlacement(request).transform;
    assert.ok(Math.abs(preview.rotation! - (Math.PI / 3 + Math.PI / 12)) < 1e-8);
    assert.equal(preview.elevation, 16 + floorHeight);
    assert.deepEqual(finalizeFoxholeSurfacePlacement({ ...request,
        geometryGesture: { ...request.geometryGesture, phase: 'commit' } }).transform, preview);
    assert.ok(Math.abs(finalizeFoxholeSurfacePlacement({ ...request,
        transform: { ...request.transform, x: 25 } }).transform.rotation! - rotation) < 1e-8);
    assert.equal(finalizeFoxholeSurfacePlacement({ ...request, snappingEnabled: false }).transform.rotation, undefined);
    const disabled = { ...request,
        context: { ...request.context, settings: { ...request.context.settings, 'nixie.foxhole-planner.foundation.snap-rotation': false } } };
    assert.equal(finalizeFoxholeSurfacePlacement(disabled).transform.rotation, undefined);
    assert.deepEqual(finalizeFoxholeSurfacePlacement({ ...disabled, snappingEnabled: false }).transform, preview);
    const reference = { ...request, interaction: 'transform' as const, geometryGesture: undefined,
        context: { ...request.context, settings: { ...request.context.settings, 'nixie.scene.rotationReference': true } } };
    assert.ok(Math.abs(finalizeFoxholeSurfacePlacement(reference).transform.rotation! - Math.PI / 6) < 1e-8);
    assert.equal(finalizeFoxholeSurfacePlacement({ ...reference, snappingEnabled: false }).transform.rotation, undefined);
});
test('ground-to-foundation drags keep the nearest aligned heading and preserve deliberate rotation', () => {
    const foundation = entity('foundation', 'foundation012x2t1');
    const heading = Math.PI / 6;
    foundation.components[1]!.data.rotation = heading;
    const startRotation = heading - 12 * Math.PI;
    const subject = entity('building', 'facilitypowerdiesel', 600);
    subject.components[1]!.data.rotation = startRotation;
    const request = {
        contractVersion: 1 as const, entityId: subject.entityId, interaction: 'planar-translation' as const,
        transform: { x: 0, y: 0, rotation: startRotation, scaleX: 1, scaleY: 1 },
        geometryGesture: { phase: 'preview' as const, handleId: 'object-translation', worldPoint: { x: 0, y: 0 },
            snappingEnabled: true, hoveredEntityIds: [] },
        context: { contractVersion: 1 as const, entities: [subject, foundation],
            settings: { 'nixie.foxhole-planner.foundation.snap-rotation': true,
                'nixie.scene.dragStartPosition': '600,0,0', 'nixie.scene.dragStartRotation': String(startRotation) } },
    };
    const preview = finalizeFoxholeSurfacePlacement(request).transform;
    assert.ok(Math.abs(preview.rotation! - heading) < 1e-8);
    assert.equal(preview.elevation, floorHeight);
    assert.deepEqual(finalizeFoxholeSurfacePlacement({ ...request,
        geometryGesture: { ...request.geometryGesture, phase: 'commit' } }).transform, preview);
    const turned = finalizeFoxholeSurfacePlacement({ ...request,
        transform: { ...request.transform, rotation: startRotation + Math.PI / 4 } }).transform;
    assert.ok(Math.abs(turned.rotation! - (heading + Math.PI / 4)) < 1e-8);
    assert.equal(finalizeFoxholeSurfacePlacement({ ...request, snappingEnabled: false }).transform.rotation, undefined);

    for (const [startingDegrees, expectedDegrees] of [[74, 30], [76, 120], [-14, 30], [-16, -60]]) {
        const rotation = startingDegrees * Math.PI / 180;
        const snapped = finalizeFoxholeSurfacePlacement({ ...request,
            transform: { ...request.transform, rotation },
            context: { ...request.context,
                settings: { ...request.context.settings, 'nixie.scene.dragStartRotation': String(rotation) } } }).transform.rotation;
        assert.ok(Math.abs(snapped! * 180 / Math.PI - expectedDegrees) < 1e-8, `${startingDegrees}° should snap to ${expectedDegrees}°`);
    }
});
test('surface queries respect rotated, translated parents and convert back to local height', () => {
    const parent = entity('layer', '', 500, 100);
    parent.components[1]!.data.rotation = Math.PI / 2;
    const nested = entity('building', 'facilitypowerdiesel', 0, 0, 'layer');
    const foundation = entity('floor', 'foundation012x2t1', 500, 128);
    assert.ok(Math.abs(run([nested, parent, foundation]).elevation! - (28 + floorHeight)) < 1e-8);
});
test('explicit height edits, foundations and missing spline paths do not auto-ground', () => {
    const foundation = entity('floor', 'foundation012x2t1');
    assert.equal(run([building, foundation], 0, 'transform').elevation, undefined);
    assert.equal(run([foundation], 0, 'placement', 'floor').elevation, undefined);
    const pipe = entity('building', 'facilitypipe');
    assert.equal(run([pipe, foundation]).elevation, undefined);
});

test('rigid catwalk pieces follow deck and terrain heights without breaking stationary sockets', () => {
    const deck = entity('floor', 'foundation012x2t1');
    const stairs = entity('stairs', 'facilitycatwalkstairs');
    const platform = entity('platform', 'facilitycatwalkplatform', 36.8);
    for (const subject of [stairs, platform]) {
        const request = { contractVersion: 1 as const, entityId: subject.entityId, interaction: 'planar-translation' as const,
            groundElevation: 3, transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
            context: { contractVersion: 1 as const, entities: [stairs, platform, deck] } };
        assert.equal(finalizeFoxholeSurfacePlacement(request).transform.elevation, floorHeight);
        assert.equal(finalizeFoxholeSurfacePlacement({ ...request, transform: { ...request.transform, x: 1000 } }).transform.elevation, 3);
    }
    stairs.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'socket-attachments', version: 1,
        definitionAvailable: true, data: { attachments: [{ localSocketName: 'FrontSocket', targetEntityId: platform.entityId,
            targetSocketName: 'BackSocket' }] } });
    assert.equal(run([stairs, platform, deck], 0, 'planar-translation', stairs.entityId).elevation, undefined);
    assert.equal(finalizeFoxholeSurfacePlacement({ contractVersion: 1, entityId: stairs.entityId, interaction: 'planar-translation',
        movingEntityIds: [stairs.entityId, platform.entityId], transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        context: { contractVersion: 1, entities: [stairs, platform, deck] } }).transform.elevation, floorHeight);
});

test('free paths follow terrain and can move down onto a foundation without altering endpoint heights', () => {
    for (const key of ['smallrailtracksplinefoundation', 'facilitypipe', 'facilitypipeoverhead', 'facilityroad']) {
        const subject = entity('span', key, 0, 100);
        const spline = createFoxholeSceneV2SplineProductData(key, assets[key]!.connector!);
        Object.assign(spline, { endX: key === 'facilitypipeoverhead' ? 400 : 48, endY: 0, startZ: 0, endZ: 6 });
        subject.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'spline-connector', version: 1,
            definitionAvailable: true, data: spline });
        const deck = entity('floor', 'foundation012x2t1');
        const geometryGesture = { handleId: 'object-translation' as const, phase: 'preview' as const, snappingEnabled: true,
            worldPoint: { x: -24, y: 0, z: 3 }, hoveredEntityIds: [] };
        const request = { contractVersion: 1 as const, entityId: subject.entityId, interaction: 'planar-translation' as const,
            groundElevation: 3, geometryGesture, transform: { x: -24, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
            context: { contractVersion: 1 as const, entities: [subject, deck] } };
        assert.equal(finalizeFoxholeSurfacePlacement(request).transform.elevation, floorHeight);
        assert.equal(finalizeFoxholeSurfacePlacement({ ...request, geometryGesture: { ...geometryGesture, phase: 'commit' } })
            .transform.elevation, floorHeight);
        assert.equal(finalizeFoxholeSurfacePlacement({ ...request, transform: { ...request.transform, x: 1000 } }).transform.elevation, 3);
        assert.equal(finalizeFoxholeSurfacePlacement({ ...request, groundElevation: 80 }).transform.elevation, 80);
        assert.equal(finalizeFoxholeSurfacePlacement({ ...request, context: { ...request.context,
            settings: { 'nixie.scene.placeOnBuildings': false } } }).transform.elevation, floorHeight);
        assert.equal(spline.endZ, 6);
        spline.startAttachmentNodeId = 'anchored';
        assert.equal(finalizeFoxholeSurfacePlacement(request).transform.elevation, undefined);
    }
});

test('vehicles, items, and foundation pieces follow a stationary deck without a terrain sample', () => {
    const deck = entity('floor', 'foundation012x2t1');
    for (const key of ['crane', 'crate', 'foundation01t1']) {
        const subject = entity('dragged', key);
        const request = { contractVersion: 1 as const, entityId: subject.entityId, interaction: 'planar-translation' as const,
            transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
            context: { contractVersion: 1 as const, entities: [subject, deck] } };
        assert.equal(finalizeFoxholeSurfacePlacement(request).transform.elevation, floorHeight, key);
        assert.equal(finalizeFoxholeSurfacePlacement({ ...request, groundElevation: 0, movingEntityIds: [subject.entityId, deck.entityId] })
            .transform.elevation, 0, key);
    }
});

test('placement lifts a free rail supported by one level deck and preserves unsupported or bound spans', () => {
    const rail = entity('rail', 'smallrailtracksplinefoundation');
    const spline = createFoxholeSceneV2SplineProductData('smallrailtracksplinefoundation', assets.smallrailtracksplinefoundation!.connector!);
    Object.assign(spline, { endX: 48, endY: 0 });
    rail.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'spline-connector', version: 1, definitionAvailable: true, data: spline });
    const deck = entity('floor', 'foundation012x2t1', 0, 16);
    const request = { contractVersion: 1 as const, entityId: 'rail', interaction: 'placement' as const,
        transform: { x: -24, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }, context: { contractVersion: 1 as const, entities: [rail, deck] } };
    assert.equal(finalizeFoxholeSurfacePlacement(request).transform.elevation, 16 + floorHeight);
    assert.equal(finalizeFoxholeSurfacePlacement({ ...request, transform: { ...request.transform, x: 150 } }).transform.elevation, undefined);
    assert.equal(finalizeFoxholeSurfacePlacement({ ...request, context: { ...request.context,
        settings: { 'nixie.scene.placeOnBuildings': false } } }).transform.elevation, undefined);
    spline.startAttachmentNodeId = 'another-rail';
    spline.endAttachmentNodeId = 'third-rail';
    assert.equal(finalizeFoxholeSurfacePlacement(request).transform.elevation, undefined);
});

test('mixed rail placement uses deck elevation only for the free end', () => {
    const key = 'smallrailtracksplinefoundation';
    const railway = (id: string, x: number, elevation: number) => {
        const rail = entity(id, key, x, elevation);
        const spline = createFoxholeSceneV2SplineProductData(key, assets[key]!.connector!);
        Object.assign(spline, { startX: 0, startY: 0, endX: 140, endY: 0 });
        rail.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'spline-connector', version: 1, definitionAvailable: true, data: spline });
        return { rail, spline };
    };
    const deck = entity('deck', 'foundation012x2t1');
    const anchor = railway('anchor', -340, 32).rail;
    const { rail, spline } = railway('rail', -200, 32);
    Object.assign(spline, { startAttachmentNodeId: anchor.entityId, startAttachmentSocketName: 'FrontSocket' });
    const transform = { x: -200, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
    const context = { contractVersion: 1 as const, entities: [rail, anchor, deck] };
    const request = { contractVersion: 1 as const, entityId: rail.entityId, interaction: 'placement' as const, transform, context };
    const result = finalizeFoxholeSurfacePlacement(request);
    assert.equal(result.transform.elevation, floorHeight);
    const placed = withFoxholeSceneV2TransformProposal(rail, { ...transform, ...result.transform }, result.transform.elevation);
    const entities = [placed, anchor, deck];
    const projection = createFoxholeSpatialProjection(entities);
    const geometry = resolveFoxholeSpatialSplineAttachments(placed, spline as unknown as FoxholeSceneV2SplineConnectorData,
        { ...context, entities }, assets, projection);
    assert.equal(geometry.endpointBindings.start?.entityId, anchor.entityId);
    assert.equal(projection.toWorld(placed, [geometry.startX, geometry.startY, geometry.startZ])[2],
        projection.toWorld(anchor, geometry.endpointBindings.start!.point)[2]);
    assert.equal(projection.toWorld(placed, [geometry.endX, geometry.endY, geometry.endZ])[2], floorHeight);
    assert.equal(finalizeFoxholeSurfacePlacement({ ...request, transform: { ...transform, x: -500 } }).transform.elevation, undefined);
});

test('visible terrain replaces zero ground, retains negative elevation, and higher foundations win',()=>{
 const request={contractVersion:1 as const,entityId:building.entityId,interaction:'planar-translation' as const,transform:{x:0,y:0,rotation:0,scaleX:1,scaleY:1},context:{contractVersion:1 as const,entities:[building]}};
 assert.equal(finalizeFoxholeSurfacePlacement({...request,groundElevation:160}).transform.elevation,160);
 assert.equal(finalizeFoxholeSurfacePlacement({...request,groundElevation:-64}).transform.elevation,-64);
 assert.equal(finalizeFoxholeSurfacePlacement({...request,groundElevation:-64,context:{contractVersion:1,entities:[building,entity('floor','foundation012x2t1')]}}).transform.elevation,floorHeight);
 const foundation=entity('foundation','foundation012x2t1');assert.equal(finalizeFoxholeSurfacePlacement({...request,entityId:'foundation',groundElevation:48,context:{contractVersion:1,entities:[foundation]}}).transform.elevation,48);
 const snapped=structuredClone(building);snapped.components.push({ownerId:'nixie.foxhole-planner',componentId:'socket-attachments',version:1,definitionAvailable:true,data:{attachments:[{localSocketName:'A',targetEntityId:'floor',targetSocketName:'B'}]}});
 assert.equal(finalizeFoxholeSurfacePlacement({...request,groundElevation:999,context:{contractVersion:1,entities:[snapped]}}).transform.elevation,undefined);
 assert.equal(finalizeFoxholeSurfacePlacement({...request,groundElevation:999,interaction:'transform'}).transform.elevation,undefined);
});

test('terrain moves internally socketed groups rigidly while stationary structure sockets retain precedence', () => {
 const a=entity('building','fortt3'),b=entity('other','fortt3',160,20);
 const attach=(subject:Entity,target:string)=>subject.components.push({ownerId:'nixie.foxhole-planner',componentId:'socket-attachments',version:1,definitionAvailable:true,
  data:{attachments:[{localSocketName:'A',targetEntityId:target,targetSocketName:'B'}]}});
 attach(a,b.entityId);attach(b,a.entityId);
 const before=structuredClone([a,b]);
 const request={contractVersion:1 as const,entityId:a.entityId,interaction:'planar-translation' as const,movingEntityIds:[a.entityId,b.entityId],groundElevation:80,
  transform:{x:0,y:0,rotation:0,scaleX:1,scaleY:1},context:{contractVersion:1 as const,entities:[a,b]}};
 assert.equal(finalizeFoxholeSurfacePlacement(request).transform.elevation,80);
 assert.deepEqual([a,b],before,'grounding does not remove reciprocal connections');
 a.components.find(c=>c.componentId==='socket-attachments')!.data.attachments=[{localSocketName:'A',targetEntityId:'stationary',targetSocketName:'B'}];
 assert.equal(finalizeFoxholeSurfacePlacement(request).transform.elevation,undefined);
});

test('a stationary foundation beneath another group member supports the entire rigid group', () => {
 const a=entity('building','facilitypowerdiesel',0,10),b=entity('other','facilitypowerdiesel',1000,30),foundation=entity('floor','foundation012x2t1',1000,128);
 const result=finalizeFoxholeSurfacePlacement({contractVersion:1,entityId:a.entityId,interaction:'planar-translation',movingEntityIds:[a.entityId,b.entityId],groundElevation:0,
  transform:{x:0,y:0,rotation:0,scaleX:1,scaleY:1},context:{contractVersion:1,entities:[a,b,foundation]}});
 assert.ok(Math.abs(result.transform.elevation!-(128+floorHeight-20))<1e-6);
});

function proposeAlignment(subject: Entity, ...context: Entity[]) {
    return proposeFoxholeFoundationAlignment({ contractVersion: 1, entityId: subject.entityId,
        transform: { x: Number(subject.components[1]!.data.x), y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        context: { contractVersion: 1, entities: [subject, ...context] } });
}

function align(subject: Entity, ...context: Entity[]) {
    return proposeAlignment(subject, ...context).transform;
}

test('explicit foundation alignment picks the closest overlapping floor with a lower-floor tie break', () => {
    const height = floorHeight;
    const low = entity('low', 'foundation012x2t1', 0, 32);
    const high = entity('high', 'foundation012x2t1', 0, 96);
    assert.equal(align(entity('near-low', 'facilitypowerdiesel', 0, 45), high, low).elevation, 32 + height);
    assert.equal(align(entity('near-high', 'facilitypowerdiesel', 0, 100), low, high).elevation, 96 + height);
    assert.equal(align(entity('tie', 'facilitypowerdiesel', 0, 64 + height), high, low).elevation, 32 + height);
    assert.equal(align(entity('on-floor', 'facilitypowerdiesel', 0, 32 + height), high, low).elevation, undefined);
    assert.equal(align(entity('outside', 'facilitypowerdiesel', 1000, 45), high, low).elevation, undefined);
    assert.equal(align(low, high).elevation, undefined);
});

test('explicit foundation alignment samples the pitched floor and proposes translation only', () => {
    const foundation = entity('floor', 'foundation012x2t1');
    foundation.components[2]!.data.rotationY = 0.2;
    const subject = entity('building', 'facilitypowerdiesel', 16, 70);
    const result = align(subject, foundation);
    assert.equal(result.x, 16);
    assert.equal(result.y, 0);
    assert.equal(result.rotation, undefined);
    assert.ok(Math.abs(result.elevation! - (floorHeight / Math.cos(0.2) - 16 * Math.tan(0.2))) < 1e-8);
    foundation.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'appearance', version: 1,
        definitionAvailable: true, data: { blueprint: true } });
    assert.equal(align(subject, foundation).elevation, undefined);
});

test('explicit foundation alignment lifts a pipe-connected building and retains rigid sockets', () => {
    const deck = entity('deck', 'foundation012x2t1');
    const pipe = entity('pipe', 'facilitypipe', 1600);
    const station = entity('station', 'facilitytransferliquid', 0, -20);
    const attachment = { localSocketName: 'Pipe', targetEntityId: pipe.entityId, targetSocketName: 'Start' };
    station.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'socket-attachments', version: 1,
        definitionAvailable: true, data: { attachments: [attachment] } });
    const before = structuredClone(station);
    assert.equal(align(station, deck, pipe).elevation, floorHeight);
    assert.deepEqual(station, before);
    assert.equal(align(station, deck).elevation, undefined);
    const building = entity('other', 'facilitytransferliquid');
    attachment.targetEntityId = building.entityId;
    assert.equal(align(station, deck, building).elevation, undefined);
    assert.equal(align(entity('foundation', 'foundation012x2t1', 0, -20), deck).elevation, undefined);
});

test('explicit foundation alignment raises and lowers the two ends of an unbound rail onto separate decks', () => {
    const key = 'railtracksplinefoundation';
    const rail = entity('rail', key, -240, 48);
    const spline = createFoxholeSceneV2SplineProductData(key, assets[key]!.connector!);
    Object.assign(spline, { endX: 480, endY: 0 });
    rail.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'spline-connector', version: 1,
        definitionAvailable: true, data: spline });
    const first = entity('first', 'foundation012x2t1', -160);
    const second = entity('second', 'foundation012x2t1', 192, 64);
    const before = structuredClone([rail, first, second]);
    const result = proposeAlignment(rail, first, second);
    const patch = result.transaction?.operations[0];
    assert.ok(patch?.op === 'patch');
    assert.equal(patch.entityId, rail.entityId);
    assert.equal(patch.componentId, 'spline-connector');
    assert.deepEqual(result.transform, { x: -240, y: 0 });
    assert.deepEqual(patch.set, { startZ: floorHeight - 48, endZ: floorHeight + 16 });
    assert.deepEqual([rail, first, second], before);
    const single = proposeAlignment(rail, first).transaction?.operations[0];
    assert.ok(single?.op === 'patch');
    assert.deepEqual(single.set, { startZ: floorHeight - 48 });
    Object.assign(spline, patch.set);
    const entities = [rail, first, second];
    const projection = createFoxholeSpatialProjection(entities);
    const geometry = resolveFoxholeSpatialSplineAttachments(rail, spline as unknown as FoxholeSceneV2SplineConnectorData,
        { contractVersion: 1, entities }, assets, projection);
    const start = projection.toWorld(rail, [geometry.startX, geometry.startY, geometry.startZ]);
    const end = projection.toWorld(rail, [geometry.endX, geometry.endY, geometry.endZ]);
    assert.deepEqual(start.slice(0, 2), [-240, 0]);
    assert.deepEqual(end.slice(0, 2), [240, 0]);
    assert.ok(Math.abs(start[2] - floorHeight) < 1e-8);
    assert.ok(Math.abs(end[2] - (64 + floorHeight)) < 1e-8);
    const sockets = resolveFoxholeEntityAttachmentSockets(rail, assets[key]);
    assert.equal(sockets.find(socket => socket.name === spline.startSocketName)?.z, geometry.startZ);
    assert.equal(sockets.find(socket => socket.name === spline.endSocketName)?.z, geometry.endZ);
    const span = renderFoxholeSceneV2Entity(rail, { contractVersion: 1, entities }).spatial?.nodes.find(node => node.id === 'rail-span');
    assert.ok(span?.kind === 'model-path');
    assert.equal(span.points[2], geometry.startZ);
    assert.equal(span.points.at(-1), geometry.endZ);
    assert.equal(proposeAlignment(rail, first, second).transaction, undefined);
});

test('explicit foundation alignment lifts a polyline connector as one span', () => {
    const connector = entity('pipe', 'facilitypipe', -50, -20);
    connector.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'connector', version: 1,
        definitionAvailable: true, data: { points: [0, 0, 50, 100, 100, 0] } });
    const deck = entity('deck', 'foundation012x2t1');
    assert.equal(align(connector, deck).elevation, floorHeight);
});

test('explicit foundation alignment moves connected rail joints without breaking reciprocal sockets', () => {
    const key = 'railtracksplinefoundation';
    const track = (id: string, x: number, z: number, bindings: Record<string, string>) => {
        const rail = entity(id, key, x, z);
        rail.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'spline-connector', version: 1,
            definitionAvailable: true, data: { ...createFoxholeSceneV2SplineProductData(key, assets[key]!.connector!),
                endX: 200, endY: 0, startSocketName: 'BackSocket', endSocketName: 'FrontSocket', ...bindings } });
        return rail;
    };
    const selected = track('middle', -100, 24, { startAttachmentNodeId: 'left', startAttachmentSocketName: 'BackSocket',
        endAttachmentNodeId: 'right', endAttachmentSocketName: 'BackSocket' });
    const left = track('left', -100, 20, { startAttachmentNodeId: 'middle', startAttachmentSocketName: 'BackSocket' });
    const right = track('right', 100, 20, { startAttachmentNodeId: 'middle', startAttachmentSocketName: 'FrontSocket' });
    const low = entity('low', 'foundation012x2t1', -160);
    const high = entity('high', 'foundation012x2t1', 160, 32);
    const tracks = [selected, left, right];
    const result = proposeAlignment(selected, left, right, low, high);
    assert.equal(result.transform.elevation, undefined);
    const operations = result.transaction?.operations;
    assert.equal(operations?.length, 3);
    for (const op of operations ?? []) {
        assert.equal(op.op, 'patch');
        const spline = tracks.find(track => track.entityId === op.entityId)!.components.at(-1)!.data;
        Object.assign(spline, op.set);
    }
    const entities = [...tracks, low, high];
    const projection = createFoxholeSpatialProjection(entities);
    const ends = tracks.map(track => {
        const spline = track.components.at(-1)!.data as unknown as FoxholeSceneV2SplineConnectorData;
        const resolved = resolveFoxholeSpatialSplineAttachments(track, spline, { contractVersion: 1, entities }, assets, projection);
        return [projection.toWorld(track, [resolved.startX, resolved.startY, resolved.startZ])[2],
            projection.toWorld(track, [resolved.endX, resolved.endY, resolved.endZ])[2]];
    });
    assert.ok(Math.abs(ends[0]![0]! - floorHeight) < 1e-8);
    assert.ok(Math.abs(ends[0]![1]! - (32 + floorHeight)) < 1e-8);
    assert.equal(ends[1]![0], ends[0]![0]);
    assert.equal(ends[2]![0], ends[0]![1]);
    assert.equal(ends[1]![1], 20);
    assert.equal(ends[2]![1], 20);
    assert.equal(proposeAlignment(selected, left, right, low, high).transaction, undefined);
});

test('explicit foundation alignment moves only the free spline end', () => {
    const key = 'smallrailtracksplinefoundation';
    const anchor = entity('anchor', key, -340, 32);
    const rail = entity('rail', key, -200, -20);
    const spline = createFoxholeSceneV2SplineProductData(key, assets[key]!.connector!);
    Object.assign(spline, { endX: 140, endY: 0, startAttachmentNodeId: anchor.entityId,
        startAttachmentSocketName: 'FrontSocket' });
    rail.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'spline-connector', version: 1,
        definitionAvailable: true, data: spline });
    rail.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'socket-attachments', version: 1,
        definitionAvailable: true, data: { attachments: [{ localSocketName: spline.startSocketName!,
            targetEntityId: anchor.entityId, targetSocketName: 'FrontSocket' }] } });
    const deck = entity('deck', 'foundation012x2t1');
    const result = proposeAlignment(rail, anchor, deck);
    const patch = result.transaction?.operations[0];
    assert.ok(patch?.op === 'patch');
    assert.deepEqual(patch.set, { endZ: floorHeight + 20 });
    Object.assign(spline, patch.set);
    const entities = [rail, anchor, deck];
    const projection = createFoxholeSpatialProjection(entities);
    const geometry = resolveFoxholeSpatialSplineAttachments(rail, spline as unknown as FoxholeSceneV2SplineConnectorData,
        { contractVersion: 1, entities }, assets, projection);
    assert.equal(geometry.endpointBindings.start?.entityId, anchor.entityId);
    assert.equal(projection.toWorld(rail, [geometry.startX, geometry.startY, geometry.startZ])[2], 32);
    assert.ok(Math.abs(projection.toWorld(rail, [geometry.endX, geometry.endY, geometry.endZ])[2] - floorHeight) < 1e-8);
    spline.endAttachmentNodeId = 'other-track';
    assert.equal(proposeAlignment(rail, anchor, deck).transaction, undefined);
});

test('buildings and track spans use the cut-out collider on both corner foundation tiers', () => {
    const scale = 32;
    const spec = { rotation: 0, scaleX: 1, scaleY: 1 };
    const key = 'smallrailtracksplinefoundation';
    const rail = entity('rail', key);
    const spline = createFoxholeSceneV2SplineProductData(key, assets[key]!.connector!);
    Object.assign(spline, { endX: 2 * scale, endY: 0 });
    rail.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'spline-connector', version: 1,
        definitionAvailable: true, data: spline });
    for (const id of ['foundation02t1', 'foundation02t3']) {
        const deck = entity('deck', id);
        const check = (subject: Entity, x: number, y: number) => finalizeFoxholeSurfacePlacement({
            contractVersion: 1, entityId: subject.entityId, interaction: 'placement', groundElevation: 0,
            transform: { ...spec, x: x * scale, y: y * scale }, context: { contractVersion: 1, entities: [subject, deck] },
        }).transform.elevation;
        const height = foxholeFoundationBuildSurfaces(assets[id]!)[0]!.elevation;
        assert.ok(Math.abs(height / scale - 0.4) < 0.001);
        assert.equal(check(building, -2, -2), height);
        assert.equal(check(building, 2, 2), 0);
        assert.equal(check(rail, -2, -2), height);
        assert.equal(check(rail, -1, 2), undefined, 'one end crosses into the unsupported cutout');
        assert.equal(check(rail, 1, 2), undefined, 'the entire span is inside the visual cutout');
        const raised = withFoxholeSceneV2TransformProposal(rail, { ...spec, x: -scale, y: 2 * scale });
        const aligned = proposeFoxholeFoundationAlignment({
            contractVersion: 1, entityId: rail.entityId, interaction: 'transform',
            transform: { ...spec, x: -scale, y: 2 * scale }, context: { contractVersion: 1, entities: [raised, deck] },
        });
        const [patch] = aligned.transaction?.operations ?? [];
        assert.ok(patch?.op === 'patch');
        assert.deepEqual(patch.set, { startZ: height });
    }
});

test('emplaced weapons snap to the excavated pad without changing aim', () => {
    for (const tier of [1, 2, 3]) {
        const pad = entity('pit', 'trenchempt' + tier, 90, 140);
        const place = (weapon: string, snappingEnabled = true, x = 110, interaction: 'placement' | 'planar-translation' = 'placement') => finalizeFoxholeSurfacePlacement({
            contractVersion: 1, entityId: 'gun', interaction, groundElevation: 142, snappingEnabled,
            transform: { x, y: 3, rotation: 1, scaleX: 1, scaleY: 1 },
            context: { contractVersion: 1, entities: [pad, entity('gun', weapon)] },
        }).transform;
        const weapons = Object.keys(assets).filter(id => assets[id].isEmplacedWeapon);
        assert.ok(weapons.length >= 12);
        for (const id of ['emplacedaac', 'emplacedaaw', 'emplacedheavyartilleryw', 'emplacedinfantryc'])
            assert.ok(weapons.includes(id), id);
        for (const gun of weapons) {
            assert.deepEqual(place(gun), { x: 90, y: 0, elevation: 88.8 });
            assert.deepEqual(place(gun, true, 110, 'planar-translation'), { x: 90, y: 0, elevation: 88.8 });
            assert.equal(place(gun, false).x, 110);
            assert.equal(place(gun, true, 300).x, 300);
        }
        assert.equal(place('facilitypowerdiesel').x, 110);
    }
});

test('catalog capabilities determine eligibility and the complete local socket position', async () => {
    const {createFoxholeSceneV2AssetMetadata} = await import('../src/scene-v2-asset-metadata.ts');
    const sprite = {width: 12, height: 12};
    const {assets: metadata} = createFoxholeSceneV2AssetMetadata({assets: [
        {id: 'newweapon', sprite, isEmplacedWeapon: true},
        {id: 'newhost', sprite, supportsEmplacedStructures: true, emplacementLocation: {x: 25, y: -50, z: -125}},
        {id: 'trenchempt1', sprite, emplacementLocation: {z: -160}},
        {id: 'emplacedaaw', sprite},
    ]});
    const place = (weapon: string, host: string) => finalizeFoxholeSurfacePlacement({
        contractVersion: 1, entityId: 'gun', interaction: 'placement', groundElevation: 142, snappingEnabled: true,
        transform: {x: 110, y: 3, rotation: 1, scaleX: 1, scaleY: 1},
        context: {contractVersion: 1, entities: [entity('pit', host, 90, 140), entity('gun', weapon)]},
    }, metadata).transform;
    assert.deepEqual(place('newweapon', 'newhost'), {x: 98, y: -16, elevation: 100});
    assert.equal(place('newweapon', 'trenchempt1').x, 110);
    assert.equal(place('emplacedaaw', 'newhost').x, 110);
});

test('a seated gun reserves the emplacement for itself across drag and placement', () => {
    for (const tier of [1, 2, 3]) {
        const pit = entity('pit', 'trenchempt' + tier, 90, 140);
        const seated = entity('first', 'emplacedaaw', 90, 88.8);
        const next = entity('second', 'emplacedaac', 400);
        for (const mode of ['placement','planar-translation'] as const) {
            assert.equal(run([pit, seated, next], 110, mode, 'second').x, 110);
            assert.equal(run([pit, seated, next], 110, mode, 'first').x, 90);
        }
    }
});
