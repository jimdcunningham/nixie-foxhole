import { FOXHOLE_BOARD_UNITS_PER_METRE, foxholePointInPolygon, foxholePolygonsOverlap } from '../src/scene-v2-footprints.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { parseNixieExtensionRenderPlanV1, SPLINE_PATH_INVALID_TINT } from '@nixiejs/extension-sdk/scene-v2';
import type { NixieComponentEntitySnapshotV1 as Entity, NixieExtensionRenderNodeV1 } from '@nixiejs/extension-sdk/scene-v2';
import {
    createFoxholePlacementSnapshotCache, prepareFoxholeFoundationSupportNeighbors,
    collectFoxholeRoadCrossings, collectFoxholeInvalidPlacements, foxholeRoadCrossingAttachments, foxholeCrossingSubject,
    foxholeTerrainSubject,
    FOXHOLE_PLACEMENT_WARNING_SETTING_ID,
    resolveFoxholeStructurePlacement,
} from '../src/structure-placement.ts';
import { createFoxholeSceneV2AssetMetadata, type FoxholeSceneV2AssetMetadata } from '../src/scene-v2-asset-metadata.ts';
import { foxholeFoundationBuildSurfaces } from '../src/foundation-build-surfaces.ts';
import { listFoxholeSceneV2Products } from '../src/scene-v2-products.ts';
import { renderFoxholeSceneV2Entity } from '../src/scene-v2-renderers.ts';
import { FOXHOLE_SPATIAL_INVALID_COLOR } from '../src/scene-v2-tint.ts';
import foxholeSceneV2Assets from '#foxhole-scene-v2-assets';

const transform = (x = 0, y = 0, rotation = 0) => ({ ownerId: 'nixie.core', componentId: 'transform', version: 1,
    definitionAvailable: true, data: { x, y, rotation, scaleX: 1, scaleY: 1 } });
const elevation = (height: number) => ({ ownerId: 'nixie.core', componentId: 'spatial-transform', version: 1,
    definitionAvailable: true, data: { elevation: height } });
const entity = (entityId: string, assetId: string, x = 0, y = 0, rotation = 0, model = false): Entity => ({
    entityId,
    revision: 1,
    components: [
        { ownerId: 'nixie.foxhole-planner', componentId: 'asset', version: 1, definitionAvailable: true,
            data: { assetId, catalogId: 'foxhole.structures' } },
        ...(model
            ? [{ ownerId: 'nixie.foxhole-planner', componentId: 'model', version: 1, definitionAvailable: true,
                data: { resourceId: 'test.model', unitsPerMetre: 32 } }]
            : []),
        transform(x, y, rotation),
    ],
});
const metadata = (category: string, shape: number[], requiresFoundation = false) => ({
    category,
    footprintPolygons: [{ shape }],
    ...(category === 'foundation' ? { foundationBuildSurfaces: [{ shape, elevationMetres: 0 }] } : {}),
    requiresFoundation,
    isItem: false,
    isVehicle: false,
} as FoxholeSceneV2AssetMetadata);
const square = [-1, -1, 1, -1, 1, 1, -1, 1];

function attach(source: Entity, target: Entity, localSocketName: string, targetSocketName: string) {
    source.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'socket-attachments',
        version: 1, definitionAvailable: true, data: {
            attachments: [{ localSocketName, targetSocketName, targetEntityId: target.entityId }],
        } });
    source.revision++;
}

test('structure overlap uses transformed authored footprints but permits shared edges', () => {
    const assets = { building: metadata('facility', square) };
    const subject = entity('subject', 'building');
    const overlapping = entity('overlapping', 'building', 48, 0, Math.PI / 8);
    const adjacent = entity('adjacent', 'building', 64, 0);
    assert.deepEqual(resolveFoxholeStructurePlacement(subject,
        { contractVersion: 1, entities: [subject, overlapping] }, assets).overlapEntityIds, ['overlapping']);
    assert.deepEqual(resolveFoxholeStructurePlacement(subject,
        { contractVersion: 1, entities: [subject, adjacent] }, assets).overlapEntityIds, []);
});

test('diagonal bunkers warn only where the clipped floors intersect', () => {
    const assets = foxholeSceneV2Assets;
    const left = entity('left', 'fortcornert3', 9653.403853040392, 3581.2833972259505, Math.PI / 6);
    const right = entity('right', 'fortcornert3', 9670.556799050828, 3645.299063236387, -5 * Math.PI / 6);
    const entities = [left, right];
    const context = { contractVersion: 1 as const, entities };
    assert.ok(assets.fortcornert3!.footprintPolygons!.length > 0);
    assert.deepEqual(resolveFoxholeStructurePlacement(left, context, assets).overlapEntityIds, ['right']);
    // The clipped diagonal is 64 / sqrt(2) units from each center.
    const clear = entity('clear', 'fortcornert3', 9653.403853040392 + 96*Math.cos(5*Math.PI/12),
        3581.2833972259505 + 96*Math.sin(5*Math.PI/12), -5*Math.PI/6);
    assert.deepEqual(resolveFoxholeStructurePlacement(left, { ...context, entities: [left,clear] }, assets).overlapEntityIds, []);
});

test('placement warnings respect authored provenance and check flags', () => {
    const assets = {
        building: metadata('facility', square),
        checked: { ...metadata('facility', square), footprintPolygons: [{ shape: square, source: 'dedicated' as const,
            bCheckForLandscape: true, bCheckForObstructions: true }] },
        groundOnly: { ...metadata('facility', square), footprintPolygons: [{ shape: square, source: 'dedicated' as const,
            bCheckForLandscape: true, bCheckForObstructions: false }] },
        masked: { ...metadata('facility', square), footprintPolygons: [{ shape: square, source: 'dedicated' as const,
            ignoreMask: 8 }] },
        helper: { ...metadata('facility', square), footprintPolygons: [{ shape: square, source: 'helper' as const }] },
    };
    const subject = entity('subject', 'building');
    const entities = [subject, ...Object.keys(assets).slice(1).map(id => entity(id, id))];
    const context = { contractVersion: 1 as const, entities };
    assert.deepEqual(resolveFoxholeStructurePlacement(subject, context, assets).overlapEntityIds, ['checked']);
    assert.deepEqual(collectFoxholeInvalidPlacements(entities, new Map(Object.entries(assets))), new Set(['subject', 'checked']));
});

test('the Modification Center uses its base collision to flag the reported factory overlap', () => {
    const center = entity('center', 'facilitymodificationcenter', -3136, -1376);
    const factory = entity('factory', 'facilityfactorysmallarms', -3232, -1184);
    const assets = new Map<string, FoxholeSceneV2AssetMetadata>([
        ['facilitymodificationcenter', {
            ...foxholeSceneV2Assets.facilitymodificationcenter!,
            requiresFoundation: false,
            footprintPolygons: [
                { source: 'helper', shape: [-7.75, -5.7, 7.75, -5.7, 7.75, 5.7, -7.75, 5.7] },
                // Main slab projected from SK_FieldModificationCenter_PhysicsAsset.
                { source: 'collision', shape: [-5.87138671875, -4.721184387207031, 5.87138671875, -4.721184387207031,
                    5.87138671875, 4.721184387207031, -5.87138671875, 4.721184387207031] },
            ],
        }],
        ['facilityfactorysmallarms', { ...foxholeSceneV2Assets.facilityfactorysmallarms!, requiresFoundation: false }],
        ['probe', metadata('facility', square.map(value => value / 4))],
    ]);
    assert.deepEqual(collectFoxholeInvalidPlacements([center, factory], assets), new Set(['center', 'factory']));
    const helperOnly = entity('helper-only', 'probe', -3136, -1376 + 32 * 5.25);
    assert.deepEqual(collectFoxholeInvalidPlacements([center, helperOnly], assets), new Set());
});

test('any directly linked pair is exempt while other overlaps and foundation warnings still apply', () => {
    const assets = { building: metadata('facility', square, true) };
    const left = entity('left', 'building');
    const middle = entity('middle', 'building', 16, 0);
    const right = entity('right', 'building', 32, 0);
    attach(left, middle, 'FirstSocket', 'SecondSocket');
    attach(middle, right, 'ThirdSocket', 'FourthSocket');
    const context = { contractVersion: 1 as const, entities: [left, middle, right] };
    assert.deepEqual(resolveFoxholeStructurePlacement(left, context, assets).overlapEntityIds, ['right']);
    const middleState = resolveFoxholeStructurePlacement(middle, context, assets);
    assert.deepEqual(middleState.overlapEntityIds, []);
    assert.equal(middleState.foundationSupported, false);
    assert.deepEqual(resolveFoxholeStructurePlacement(right, context, assets).overlapEntityIds, ['left']);
});

test('the shared footprint pass colors both unconnected assets across grid cells', () => {
    const diesel = { ...foxholeSceneV2Assets.facilitypowerdiesel!, requiresFoundation: false };
    const assets = new Map([['facilitypowerdiesel', diesel]]);
    const left = entity('left', 'facilitypowerdiesel', 290, 0, Math.PI / 6);
    const right = entity('right', 'facilitypowerdiesel', 390, 0, 2 * Math.PI / 3);
    const other = entity('other', 'facilitypowerdiesel', 1000);
    const scene = [left, right, other];
    assert.deepEqual(collectFoxholeInvalidPlacements([other], assets, points => points.some(p => p.x > 900)), new Set(['other']));
    assert.deepEqual(collectFoxholeInvalidPlacements(scene, assets), new Set(['left', 'right']));
    attach(left, right, 'FrontFortSocket', 'BackFortSocket');
    assert.deepEqual(collectFoxholeInvalidPlacements(scene, assets), new Set());
    left.components.find(component => component.componentId === 'socket-attachments')!.data.attachments = [];
    right.components.find(component => component.componentId === 'transform')!.data.x = 680;
    assert.deepEqual(collectFoxholeInvalidPlacements(scene, assets), new Set());
});
test('single previews clear old overlaps, flag new ones and skip distant terrain queries', () => {
    const key = 'facilitypowerdiesel';
    const assets = new Map([[key, { ...foxholeSceneV2Assets[key]!, requiresFoundation: false }]]);
    const prepare = createFoxholePlacementSnapshotCache();
    const others = Array.from({ length: 1000 }, (_, i) => entity('fixed-' + i, key, i * 1024));
    const entities = [...others, entity('moving', key, 0)];
    let queries = 0;
    const blocks = (polygon: readonly { x: number }[]) => {
        queries++;
        return polygon.some(p => p.x < -1024 || p.x > 998.5 * 1024);
    };
    const invalid = collectFoxholeInvalidPlacements(entities, assets, blocks, undefined, prepare);
    assert.deepEqual(invalid, new Set(['fixed-0', 'moving', 'fixed-999']));
    assert.deepEqual(invalid.diagnosticFor('moving'), { key: 'PlacementObstructed', icon: 'ph:intersect-square', message: 'Area obstructed' });
    assert.equal(invalid.diagnosticFor('fixed-999')?.key, 'PlacementObstructed');
    const baselineQueries = queries;
    assert.ok(baselineQueries >= 998);
    for (const x of [1024, -2048, 1024 * 4.5]) {
        const sample = [...others, entity('moving', key, x)];
        queries = 0;
        const result = collectFoxholeInvalidPlacements(sample, assets, blocks, undefined, prepare,
            { entityId: 'moving', entities, invalid });
        assert.ok(queries < baselineQueries / 100, 'unrelated map checks should be reused');
        const full = collectFoxholeInvalidPlacements(sample, assets, blocks);
        assert.deepEqual(result, full, String(x));
        assert.deepEqual(result.diagnostics, full.diagnostics, String(x));
        assert.equal(result.diagnosticFor('fixed-999'), invalid.diagnosticFor('fixed-999'), 'reuse a distant reason');
        assert.equal(result.diagnosticFor('fixed-0'), undefined, 'clear a previous overlap');
    }
    const added = [...others, entity('moving', key, 1024), entity('new', key, 4096)];
    queries = 0;
    const updated = collectFoxholeInvalidPlacements(added, assets, blocks, undefined, prepare, undefined, { entities, invalid });
    assert.ok(queries < baselineQueries / 100, 'saved additions must reuse distant map checks');
    assert.deepEqual(updated, collectFoxholeInvalidPlacements(added, assets, blocks));
    assert.deepEqual(invalid, new Set(['fixed-0', 'moving', 'fixed-999']));
});

test('overlap and missing support appear together and clear independently', () => {
    const assets = new Map([['building', metadata('facility', square, true)]]);
    const left = entity('left', 'building');
    const together = [left, entity('right', 'building')];
    const invalid = collectFoxholeInvalidPlacements(together, assets);
    assert.equal(invalid.diagnosticFor('left')?.key, 'PlacementObstructed');
    assert.equal(invalid.diagnosticFor('right')?.key, 'PlacementObstructed');
    for (const id of ['left', 'right']) {
        assert.deepEqual(invalid.diagnosticFor(id)?.additional,
            [{ key: 'TooFarFromFoundation', icon: 'nx:place-on-surface', message: 'Must be built on foundation' }]);
    }
    const apart = collectFoxholeInvalidPlacements([left, entity('right', 'building', 200)], assets, undefined,
        undefined, undefined, { entityId: 'right', entities: together, invalid });
    assert.deepEqual(apart.diagnosticFor('left'), { key: 'TooFarFromFoundation', icon: 'nx:place-on-surface', message: 'Must be built on foundation' });
    assert.equal(apart.diagnosticFor('right')?.key, 'TooFarFromFoundation');
    assert.equal(apart.diagnosticFor('missing'), undefined);
    assert.equal(invalid.diagnosticFor('left')?.additional?.[0]?.key, 'TooFarFromFoundation', 'the committed snapshot is unchanged');
    const deck = entity('deck', 'foundation');
    const supported = collectFoxholeInvalidPlacements([...together, deck],
        new Map([...assets, ['foundation', metadata('foundation', square)]]));
    assert.deepEqual(supported.diagnosticFor('left'), { key: 'PlacementObstructed', icon: 'ph:intersect-square', message: 'Area obstructed' });
});

test('saved additions agree with a full warning pass across the generated structure catalog', () => {
    const assets = new Map(Object.entries(foxholeSceneV2Assets));
    const prepare = createFoxholePlacementSnapshotCache();
    const baseline = [entity('existing', 'fortt3'), entity('distant', 'fortt3', 8192)];
    const invalid = collectFoxholeInvalidPlacements(baseline, assets, undefined, undefined, prepare);
    let checked = 0;
    for (const [key, asset] of assets) {
        if (asset.isVehicle || asset.isItem || !asset.footprintPolygons?.length) continue;
        const next = [...baseline, entity('placed', key, 32, 32, Math.PI / 8)];
        const updated = collectFoxholeInvalidPlacements(next, assets, undefined, undefined, prepare, undefined,
            { entities: baseline, invalid });
        assert.deepEqual(updated, collectFoxholeInvalidPlacements(next, assets), key);
        checked++;
    }
    assert.ok(checked > 0);
});

test('foundation requirements accept full support across adjacent foundations and reject overhang', () => {
    const assets = {
        building: metadata('facility', [-2, -1, 2, -1, 2, 1, -2, 1], true),
        foundation: metadata('foundation', square),
    };
    const subject = entity('subject', 'building');
    const left = entity('left', 'foundation', -32, 0);
    const right = entity('right', 'foundation', 32, 0);
    assert.equal(resolveFoxholeStructurePlacement(subject,
        { contractVersion: 1, entities: [subject] }, assets).foundationSupported, false);
    assert.equal(resolveFoxholeStructurePlacement(subject,
        { contractVersion: 1, entities: [subject, left, right] }, assets).foundationSupported, true);
    subject.components.find(component => component.componentId === 'transform')!.data.x = 2;
    subject.revision += 1;
    assert.equal(resolveFoxholeStructurePlacement(subject,
        { contractVersion: 1, entities: [subject, left, right] }, assets).foundationSupported, false);
});

test('foundation wings touching at an unlinked corner do not warn on either side', () => {
    const base = entity('base', 'foundation012x2t3');
    const top = entity('top', 'foundation011x2t3', 0, -240);
    const right = entity('right', 'foundation012x2t3', 320, 0);
    attach(top, base, 'RightSocket1', 'LeftSocket0');
    attach(right, base, 'BackSocket1', 'FrontSocket0');
    const assets = new Map(Object.entries(foxholeSceneV2Assets));
    assert.deepEqual(collectFoxholeInvalidPlacements([base, top, right], assets), new Set());
});

test('every generated foundation seam permits contact without an attachment but flags a centimetre of overlap', () => {
    const decks = Object.entries(foxholeSceneV2Assets).filter(([, asset]) => foxholeFoundationBuildSurfaces(asset).length);
    assert.ok(decks.length);
    const rotate = ({ x, y }: { x: number, y: number }, angle: number) => ({
        x: x * Math.cos(angle) - y * Math.sin(angle), y: x * Math.sin(angle) + y * Math.cos(angle),
    });
    for (const [id, a] of decks) for (const [otherId, b] of decks) {
        assert.ok(a.buildSockets.length && b.buildSockets.length);
        const yaw = Math.PI / 7;
        const left = entity('left', id, 350, -425, yaw);
        for (const source of a.buildSockets) for (const target of b.buildSockets) {
            const normal = yaw + source.rotation;
            const rotation = normal + Math.PI - target.rotation;
            const from = rotate(source, yaw), to = rotate(target, rotation);
            const label = `${id}.${source.name} / ${otherId}.${target.name}`;
            for (const inset of [0, FOXHOLE_BOARD_UNITS_PER_METRE / 100]) {
                const right = entity('right', otherId, 350 + from.x - to.x - inset * Math.cos(normal),
                    -425 + from.y - to.y - inset * Math.sin(normal), rotation);
                const result = resolveFoxholeStructurePlacement(left,
                    { contractVersion: 1, entities: [left, right] }, foxholeSceneV2Assets);
                assert.deepEqual(result.overlapEntityIds, inset ? ['right'] : [], label);
            }
        }
    }
});

test('structures may occupy foundations while foundations cannot overlap each other', () => {
    const assets = {
        building: metadata('facility', square, true),
        foundation: metadata('foundation', square),
    };
    const structure = entity('structure', 'building');
    const first = entity('first', 'foundation');
    const second = entity('second', 'foundation', 16, 0);
    const structureState = resolveFoxholeStructurePlacement(structure,
        { contractVersion: 1, entities: [structure, first] }, assets);
    assert.deepEqual(structureState.overlapEntityIds, []);
    assert.equal(structureState.foundationSupported, true);
    assert.deepEqual(resolveFoxholeStructurePlacement(first,
        { contractVersion: 1, entities: [first, structure, second] }, assets).overlapEntityIds, ['second']);
});

function assetTints(node: NixieExtensionRenderNodeV1): Array<number | undefined> {
    if (node.kind === 'group') return node.children.flatMap(assetTints);
    if (node.id.endsWith('-contact-shadow')) return [];
    return node.kind === 'sprite' || node.kind === 'mesh' ? [node.tint] : [];
}

test('catalog foundation warnings respect explicit exemptions and retain inferred requirements', () => {
    const facility = { categoryId: 'facility', isFacility: true, bIsBuiltOnLandscape: false,
        sprite: { width: 128, height: 128 } };
    const { assets } = createFoxholeSceneV2AssetMetadata({ assets: [
        { ...facility, id: 'facilityminewater', bIsBuiltOnFoundation: false },
        { ...facility, id: 'facilityvehiclefactory3', bIsBuiltOnFoundation: false },
        { ...facility, id: 'facilitypowerdiesel' },
    ] });
    for (const id of ['facilityminewater', 'facilityvehiclefactory3']) {
        assert.equal(assets[id]!.bIsBuiltOnFoundation, false);
        assert.equal(assets[id]!.requiresFoundation, false);
    }
    assert.equal(assets.facilitypowerdiesel!.bIsBuiltOnFoundation, undefined);
    assert.equal(assets.facilitypowerdiesel!.requiresFoundation, true);
});

test('placement feedback exempts water structures and retains diesel plant warnings', () => {
    const product = (id: string): Entity => {
        const template = listFoxholeSceneV2Products({ contractVersion: 1, query: id, offset: 0, limit: 100 })
            .items.find(item => item.product.id === `asset.${id}`)!.product;
        return { entityId: id, revision: 1, components: [...template.components.map(component => ({
            ...component,
            definitionAvailable: true,
            data: structuredClone(component.data),
        })), transform()] };
    };
    const diesel = product('facilitypowerdiesel');
    const foundation = product('foundation012x2t1');
    for (const enabled of [undefined, false]) {
        const plan = parseNixieExtensionRenderPlanV1(renderFoxholeSceneV2Entity(diesel, {
            contractVersion: 1, entities: [diesel],
            ...(enabled === undefined ? {} : { settings: { [FOXHOLE_PLACEMENT_WARNING_SETTING_ID]: enabled } }),
        }));
        assert.equal(assetTints(plan.root).includes(SPLINE_PATH_INVALID_TINT), false);
        assert.equal(plan.spatial?.modelMaterial, undefined);
    }
    const settings = { [FOXHOLE_PLACEMENT_WARNING_SETTING_ID]: true };
    for (const id of ['facilityminewater', 'facilityvehiclefactory3']) {
        const structure = product(id);
        const plan = renderFoxholeSceneV2Entity(structure, { contractVersion: 1, entities: [structure], settings });
        assert.equal(assetTints(plan.root).includes(SPLINE_PATH_INVALID_TINT), false, id);
        assert.equal(plan.spatial?.modelMaterial, undefined, id);
    }
    const unsupported = parseNixieExtensionRenderPlanV1(renderFoxholeSceneV2Entity(diesel,
        { contractVersion: 1, entities: [diesel], settings }));
    assert.equal(unsupported.spatial?.supplementModel, true);
    assert.equal(unsupported.spatial?.modelMaterial?.color, FOXHOLE_SPATIAL_INVALID_COLOR);
    assert.deepEqual(unsupported.spatial?.nodes, []);
    assert.deepEqual(new Set(assetTints(unsupported.root)), new Set([SPLINE_PATH_INVALID_TINT]));
    const grounded = renderFoxholeSceneV2Entity(diesel, { contractVersion: 1, entities: [diesel, foundation], settings });
    assert.equal(grounded.spatial?.modelMaterial?.color, FOXHOLE_SPATIAL_INVALID_COLOR);
    const deckHeight = Math.max(...foxholeFoundationBuildSurfaces(foxholeSceneV2Assets.foundation012x2t1!).map(surface => surface.elevation));
    diesel.components.push(elevation(deckHeight));
    const supported = renderFoxholeSceneV2Entity(diesel, { contractVersion: 1, entities: [diesel, foundation], settings });
    assert.deepEqual(supported.spatial?.nodes, []);
    assert.equal(supported.spatial?.modelMaterial, undefined);
    assert.equal(assetTints(supported.root).includes(SPLINE_PATH_INVALID_TINT), false);
    assert.ok(supported.spatial?.markers?.some(marker => marker.label === 'Power Connection'));
    const neighbor = product('facilitypowerdiesel');
    neighbor.entityId = 'neighbor';
    neighbor.components.find(component => component.componentId === 'transform')!.data.x = 16;
    const overlapping = parseNixieExtensionRenderPlanV1(renderFoxholeSceneV2Entity(diesel,
        { contractVersion: 1, entities: [diesel, foundation, neighbor], settings }));
    assert.equal(overlapping.spatial?.supplementModel, true);
    assert.equal(overlapping.spatial?.modelMaterial?.color, FOXHOLE_SPATIAL_INVALID_COLOR);
    assert.deepEqual(overlapping.spatial?.nodes, []);
    assert.deepEqual(new Set(assetTints(overlapping.root)), new Set([SPLINE_PATH_INVALID_TINT]));
    const bounded = parseNixieExtensionRenderPlanV1(renderFoxholeSceneV2Entity(diesel,
        { contractVersion: 1, entities: [diesel], settings: { ...settings, 'nixie.scene.invalidPlacement': false } }));
    assert.equal(bounded.spatial?.modelMaterial, undefined);
    const remoteOverlap = parseNixieExtensionRenderPlanV1(renderFoxholeSceneV2Entity(diesel,
        { contractVersion: 1, entities: [diesel, foundation], settings: { ...settings, 'nixie.scene.invalidPlacement': true } }));
    assert.equal(remoteOverlap.spatial?.modelMaterial?.color, FOXHOLE_SPATIAL_INVALID_COLOR);
});

test('foundation warnings use the corner collider instead of the square helper bounds', () => {
    const compactBuilding = metadata('facility', square.map(coordinate => coordinate / 4), true);
    for (const code of ['foundation02t1', 'foundation02t3']) {
        const assets = { [code]: foxholeSceneV2Assets[code]!, compactBuilding };
        const deck = entity('deck', code);
        const onDeck = entity('on-deck', 'compactBuilding', -64, -64);
        const overCutout = entity('over-cutout', 'compactBuilding', 64, 64);
        const height = Math.max(...foxholeFoundationBuildSurfaces(assets[code]!).map(surface => surface.elevation));
        onDeck.components.push(elevation(height));
        overCutout.components.push(elevation(height));
        const context = { contractVersion: 1 as const, entities: [deck, onDeck, overCutout] };
        assert.equal(resolveFoxholeStructurePlacement(onDeck, context, assets).foundationSupported, true);
        assert.equal(resolveFoxholeStructurePlacement(overCutout, context, assets).foundationSupported, false);
    }
});

test('trees inside excavation floors tint models and also flag overlapping floors', () => {
    const assets = new Map(Object.entries(foxholeSceneV2Assets));
    for (const base of ['trenchint', 'trench', 'trenchemp', 'fort', 'fortbase', 'mgai', 'rifleai', 'atgunai']) {
        for (const tier of [1, 2, 3]) {
            const id = base + 't' + tier;
            const subject = entity(id, id, 400, -600, Math.PI / 2, true);
            assert.equal(foxholeTerrainSubject(subject, assets), true, id);
            const tree = (polygon: readonly {x: number; y: number}[]) => foxholePointInPolygon({x: 405, y: -596}, polygon);
            assert.equal(collectFoxholeInvalidPlacements([subject], assets, tree).has(id), true, id);
            assert.equal(collectFoxholeInvalidPlacements([subject], assets, () => false).has(id), false, id);
            assert.equal(collectFoxholeInvalidPlacements([subject], assets).has(id), false, id);
        }
    }
    const trench = entity('intersection', 'trenchintt3', 0, 0, 0, true);
    const neighbor = entity('neighbor', 'trenchintt3', 0, 0);
    assert.equal(collectFoxholeInvalidPlacements([trench, neighbor], assets).size, 2);
    const invalid = collectFoxholeInvalidPlacements([trench], assets, () => true).has(trench.entityId);
    const plan = renderFoxholeSceneV2Entity(trench, {contractVersion: 1, entities: [trench],
        settings: { [FOXHOLE_PLACEMENT_WARNING_SETTING_ID]: true, 'nixie.scene.invalidPlacement': invalid }});
    assert.equal(plan.spatial?.modelMaterial?.color, FOXHOLE_SPATIAL_INVALID_COLOR);
});

test('tower and pillbox terrain checks follow the oriented base, excluding extended use areas', () => {
    const assets = new Map(Object.entries(foxholeSceneV2Assets));
    for (const id of ['watchtower', 'mgpillbox', 'atpillbox', 'riflepillbox', 'isgpillbox']) {
        const placed = entity(id, id, 400, -200, Math.PI / 2, true);
        assert.equal(foxholeTerrainSubject(placed, assets), true, id);
        const hit = (offset: number) => collectFoxholeInvalidPlacements([placed], assets,
            p => foxholePointInPolygon({ x: 400, y: -200 + offset * 32 }, p)).has(id);
        assert.equal(hit(0), true, id);
        assert.equal(hit(id === 'watchtower' ? 1.8 : id === 'mgpillbox' ? 2.15 : id === 'riflepillbox' ? 2.4 : 2.8), false, id);
        assert.equal(collectFoxholeInvalidPlacements([placed, entity('second', id, 400, -200)], assets).size, 2);
    }
});

test('moving either trench endpoint updates mapped obstruction and the red 3D material', () => {
    const assets = new Map(Object.entries(foxholeSceneV2Assets));
    for (const id of ['trenchconnectort1','trenchconnectort2','trenchconnectort3']) {
        const trench = entity('test', id, 400, -200, Math.PI / 2);
        const data = { foxholeKey:id, startX:0, startY:0, startRotation:0, endX:220, endY:0, endRotation:0,
            minLength:80, maxLength:256, minRadius:0, maxRadius:0, maxBuffer:0, curveT:1, blueprint:false };
        trench.components.push({ownerId:'nixie.foxhole-planner', componentId:'spline-connector', version:1, definitionAvailable:true, data});
        const blocked = () => collectFoxholeInvalidPlacements([trench], assets,
            polygon => foxholePointInPolygon({x:400,y:-32},polygon)).has('test');
        assert.equal(foxholeTerrainSubject(trench, assets), true);
        assert.equal(blocked(), true, id);
        assert.equal(collectFoxholeInvalidPlacements([trench, entity('base', 'fortt1', 400, -32)], assets).size, 2);
        const render = () => renderFoxholeSceneV2Entity(trench, {contractVersion:1, entities:[trench],
            settings:{[FOXHOLE_PLACEMENT_WARNING_SETTING_ID]:true, 'nixie.scene.invalidPlacement':blocked()}});
        assert.equal(render().spatial?.modelMaterial?.color, FOXHOLE_SPATIAL_INVALID_COLOR);
        data.endX = 90;
        assert.notEqual(render().spatial?.modelMaterial?.color, FOXHOLE_SPATIAL_INVALID_COLOR);
        assert.equal(blocked(), false, id);
        data.endX = 220;
        data.startX = 200;
        assert.equal(blocked(), false, id);
    }
});

test('emplaced weapon footprints warn on duplicate positions without using unrelated interaction boxes', () => {
    const assets = new Map(Object.entries(foxholeSceneV2Assets));
    const weapons = [...assets].filter(([, asset]) => asset.isEmplacedWeapon);
    assert.ok(weapons.length > 0);
    for (const [id, asset] of weapons) {
        assert.deepEqual(collectFoxholeInvalidPlacements([entity('one', id), entity('two', id)], assets),
            new Set(['one', 'two']), id);
        const fake = { ...asset, structureVolumes: [], footprintPolygons: [{ shape: square, source: 'helper' as const }] };
        assert.equal(foxholeTerrainSubject(entity('orphan', id), new Map([[id, fake]])), false, id);
    }
});

test('an emplacement accepts one gun but overlapping guns warn on both', () => {
    const assets = new Map(Object.entries(foxholeSceneV2Assets));
    const pit = entity('pit','trenchempt3',0,0);
    const gun = entity('gun','emplacedaaw',0,0);
    assert.equal(collectFoxholeInvalidPlacements([pit,gun],assets).size,0);
    assert.deepEqual(collectFoxholeInvalidPlacements([pit,gun,entity('other','emplacedaac',0,0)],assets), new Set(['gun','other']));
});

test('dig sites use native overlap and obstruction boxes while moving', () => {
    const assets = new Map(Object.entries(foxholeSceneV2Assets));
    const sites = [...assets.keys()].filter(id => id.endsWith('buildsite') && !assets.get(id)?.connector);
    assert.ok(sites.length >= 5);
    for (const id of sites) {
        const site = entity('site', id, 400, -200, Math.PI / 2, true);
        assert.ok(foxholeTerrainSubject(site, assets), id);
        const blocked = (x: number, y: number) => collectFoxholeInvalidPlacements([site], assets,
            polygon => foxholePointInPolygon({x:400+x*32,y:-200+y*32},polygon)).has('site');
        assert.ok(blocked(0,0),id);
        assert.ok(!blocked(12,0),id);
        if (id === 'trenchbuildsite') {
            assert.ok(blocked(0,4));
            assert.ok(!blocked(4,0));
        }
        if (id === 'fortbuildsite') assert.ok(!blocked(0,3));
        if (id === 'trenchempbuildsite') assert.ok(!blocked(4,4));
        assert.equal(collectFoxholeInvalidPlacements([site,entity('neighbor','fortt1',400,-200)],assets).size,2,id);
        const plan = renderFoxholeSceneV2Entity(site, {contractVersion:1,entities:[site],
            settings:{[FOXHOLE_PLACEMENT_WARNING_SETTING_ID]:true,'nixie.scene.invalidPlacement':true}});
        assert.equal(plan.spatial?.modelMaterial?.color,FOXHOLE_SPATIAL_INVALID_COLOR,id);
    }
});

test('road crossings show full dig sites and outer corner braces after construction without excavating', () => {
    const assets = new Map(Object.entries(foxholeSceneV2Assets));
    for (const id of ['trenchconnectort1','trenchconnectort2','trenchconnectort3','trenchconnectorbuildsite']) {
        const trench = entity('span', id, 400, -200, Math.PI / 2);
        const data = { foxholeKey:id, startX:0, startY:0, startRotation:0, endX:220, endY:0, endRotation:0,
            minLength:80,maxLength:256,minRadius:0,maxRadius:0,maxBuffer:0,curveT:1,blueprint:false,
            startSocketName:'BackSocket',endSocketName:'FrontSocket',startAttachmentNodeId:'left' };
        trench.components.push({ownerId:'nixie.foxhole-planner',componentId:'spline-connector',version:1,definitionAvailable:true,data});
        const scene=[trench,entity('left','fortt1',400,-300),entity('right','fortt1',400,120)];
        const crosses = () => collectFoxholeRoadCrossings(scene,assets,
            p => foxholePointInPolygon({x:400,y:-90},p)).has('span');
        assert.equal(crosses(),false,id);
        const roadBlocked = () => collectFoxholeInvalidPlacements(scene,assets,
            (_,kind) => !kind).has('span');
        assert.ok(roadBlocked(),id);
        trench.components.push({ownerId:'nixie.foxhole-planner',componentId:'socket-attachments',version:1,definitionAvailable:true,
            data:{attachments:[{localSocketName:'FrontSocket',targetEntityId:'right',targetSocketName:'BackSocket'}]}});
        assert.ok(crosses(),id);
        assert.equal(roadBlocked(),false,id);
        assert.equal(collectFoxholeRoadCrossings(scene,assets,()=>false).size,0);
        const prepare = createFoxholePlacementSnapshotCache();
        const before = prepare(scene, assets);
        const inserted = [trench, entity('box', 'storagebox', 2000), ...scene.slice(1)];
        assert.ok(collectFoxholeRoadCrossings(inserted, assets, () => true, prepare).has('span'));
        assert.equal(prepare(inserted, assets).entries.get('span'), before.entries.get('span'));
        assert.equal(collectFoxholeRoadCrossings(inserted, assets, () => false, prepare).size, 0);
        const render = (crossing:boolean) => parseNixieExtensionRenderPlanV1(renderFoxholeSceneV2Entity(trench,
            {contractVersion:1,entities:scene,settings:{'nixie.scene.roadCrossing':crossing}})).spatial!;
        const crossingNodes = render(true).nodes;
        if (id === 'trenchconnectorbuildsite') {
            assert.deepEqual(crossingNodes.map(n=>n.id),['dig-site-start','dig-site-end','dig-site-rope-1','dig-site-rope-2']);
        } else {
            const model = assets.get(id)!.model!;
            const corners = ['dirtcornerbackleft','dirtcornerbackright','dirtcornerfrontleft','dirtcornerfrontright']
                .map(key=>model.pathProfile!.parts[key]!);
            assert.ok(crossingNodes.every(n=>n.kind === 'model-path' && n.resourceId === model.resourceId));
            assert.deepEqual(crossingNodes.map(n=>n.kind === 'model-path' && n.meshIndex).sort(),
                corners.flatMap(part=>part.meshIndices ?? [part.meshIndex]).sort(),id);
        }
        assert.equal(render(true).groundCutouts?.length ?? 0,0);
        assert.ok(render(false).nodes.length>2,id);
        // Saved connectors may retain their previous tier on the path component.
        data.foxholeKey = id === 'trenchconnectort1' ? 'trenchconnectorbuildsite' : 'trenchconnectort1';
        for (const crossing of [false,true]) {
            const plan = render(crossing);
            if (crossing) assert.deepEqual(plan.nodes,crossingNodes);
            if (id === 'trenchconnectorbuildsite') {
                assert.equal(plan.nodes.filter(n=>n.id.startsWith('dig-site-rope-')).length,2);
                assert.equal(plan.groundCutouts?.length ?? 0,0);
            } else if (!crossing) assert.ok(plan.nodes.some(n=>n.id === 'trench-floor'),id);
        }
    }
});

test('player roads and both railway gauges bury connected trench spans just like world roads', () => {
    const assets = new Map(Object.entries(foxholeSceneV2Assets));
    const surfaces = [...assets].filter(([id, asset]) => asset.connector?.behavior?.railTrack
        || id === 'railtracksplinetown' || id === 'facilityroad').map(([id]) => id);
    assert.ok(surfaces.includes('railtracksplinebiarc') && surfaces.includes('smallrailtracksplinebiarc'));
    const spline = (entity: Entity, foxholeKey: string) => {
        const data = { foxholeKey, startX: 0, startY: 0, startRotation: 0, endX: 480, endY: 0, endRotation: 0,
            minLength: 80, maxLength: 960, minRadius: 0, maxRadius: 0, maxBuffer: 0, curveT: 1, blueprint: false,
            startSocketName: 'BackSocket', endSocketName: 'FrontSocket', startAttachmentNodeId: '', endAttachmentNodeId: '' };
        entity.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'spline-connector',
            version: 1, definitionAvailable: true, data });
        return data;
    };
    for (const id of ['trenchconnectort1', 'trenchconnectort2', 'trenchconnectort3', 'trenchconnectorbuildsite']) {
        const trench = entity('span', id);
        const span = spline(trench, id);
        span.startAttachmentNodeId = 'left';
        const left = entity('left', 'fortt1', -80);
        const right = entity('right', 'fortt1', 560);
        const paving = entity('paving', 'facilityroad', 240, -240, Math.PI / 2);
        paving.components.shift(); // Spline-only products have no separate asset component.
        const path = spline(paving, 'facilityroad');
        const scene = [trench, left, right, paving];
        const crosses = () => collectFoxholeRoadCrossings(scene, assets, () => false).has('span');
        const bank = entity('bank', id, -480);
        spline(bank, id).endAttachmentNodeId = 'span';
        const bankMask = (worldRoad = false) => foxholeRoadCrossingAttachments(bank,
            collectFoxholeRoadCrossings(scene, assets, () => worldRoad));
        assert.equal(crosses(), false);
        span.endAttachmentNodeId = 'right';
        for (const key of surfaces) {
            path.foxholeKey = key;
            assert.ok(crosses(), id + ' under ' + key);
            assert.equal(bankMask(), '01', id + ' ends at ' + key);
            path.endX = 80;
            assert.equal(crosses(), false, key + ' shortened');
            assert.equal(bankMask(), undefined, key + ' no longer crosses');
            assert.equal(bankMask(true), '01', id + ' ends at a world road');
            path.endX = 480;
        }
        for (const key of ['cranerailtrackspline', 'facilitypipe', 'powerline']) {
            path.foxholeKey = key;
            assert.equal(crosses(), false, key);
        }
        path.foxholeKey = 'facilityroad';
        const prepare = createFoxholePlacementSnapshotCache();
        assert.ok(collectFoxholeRoadCrossings(scene, assets, () => false, prepare).has('span'));
        const before = prepare(scene, assets);
        const inserted = [entity('box', 'storagebox', 2000), ...scene];
        assert.ok(collectFoxholeRoadCrossings(inserted, assets, () => false, prepare).has('span'));
        assert.equal(prepare(inserted, assets).baseEntries, before.entries);
        assert.ok(before.index.pavingCrossings?.has('span'));
        assert.equal(prepare(inserted, assets).index.pavingCrossings, before.index.pavingCrossings);
        const moved = structuredClone(paving);
        moved.components.find(c => c.componentId === 'spline-connector')!.data.endX = 80;
        const shortened = inserted.map(e => e === paving ? moved : e);
        assert.ok(collectFoxholeRoadCrossings(shortened, assets, () => true, prepare).has('span'));
        assert.equal(collectFoxholeRoadCrossings(shortened, assets, () => false, prepare).size, 0);
        const render = (crossing: boolean) => parseNixieExtensionRenderPlanV1(renderFoxholeSceneV2Entity(trench,
            { contractVersion: 1, entities: scene, settings: { 'nixie.scene.roadCrossing': crossing } }));
        const plan = render(crosses());
        const buried = plan.spatial!;
        assert.equal(buried.groundCutouts?.length ?? 0, 0);
        assert.notEqual(buried.modelMaterial?.color, FOXHOLE_SPATIAL_INVALID_COLOR);
        assert.equal(render(false).spatial?.modelMaterial?.color, FOXHOLE_SPATIAL_INVALID_COLOR);
        if (id !== 'trenchconnectorbuildsite') {
            assert.ok(plan.root.kind === 'group');
            assert.equal(plan.root.children.filter(n => n.id.startsWith('trench-cap:dirtcorner')).length, 4);
            assert.ok(!plan.root.children.some(n => n.id === 'trench-floor'));
            assert.ok(buried.nodes.every(n => n.kind === 'model-path'));
        }
        // The chord stays east of the trench. Only the west-bowing arc crosses it.
        const curved = entity('curve', 'smallrailtracksplinebiarc', 680, -320, Math.PI / 2);
        const arc = spline(curved, 'smallrailtracksplinebiarc');
        arc.endX = 640;
        scene[3] = curved;
        assert.equal(crosses(), false);
        arc.startRotation = 1.35;
        arc.endRotation = -1.35;
        assert.ok(crosses());
        curved.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'appearance', version: 1,
            definitionAvailable: true, data: { destroyed: true } });
        assert.equal(crosses(), false);
    }
});

test('buried links leave the facing wall intact without closing the ordinary socket opposite it', () => {
    for (const id of ['trencht1', 'trencht2', 'trencht3', 'fortt1', 'fortt2', 'fortt3']) {
        const host = entity('bank', id);
        const prefix = id.startsWith('fort') ? 'FortCommon:' : 'TrenchCommon:';
        const suffix = id.startsWith('fort') ? 'FortSocket' : 'Socket';
        host.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'socket-attachments',
            version: 1, definitionAvailable: true, data: { attachments: ['Front', 'Back'].map((side, index) => ({
                localSocketName: prefix + side + suffix, targetEntityId: index ? 'ordinary' : 'buried', targetSocketName: 'BackSocket',
            })) } });
        const before = structuredClone(host);
        const render = (mask?: string) => renderFoxholeSceneV2Entity(host, { contractVersion: 1, entities: [],
            settings: mask ? { 'nixie.scene.roadCrossingAttachments': mask } : {} });
        assert.ok(foxholeCrossingSubject(host));
        const mask = foxholeRoadCrossingAttachments(host, new Set(['buried']));
        assert.equal(mask, '10');
        assert.equal(foxholeRoadCrossingAttachments(host, new Set()), undefined);
        const plan = render(mask);
        assert.ok(plan.root.children.some(node => node.id === 'structure-layer-frontwall'), id);
        assert.ok(!plan.root.children.some(node => node.id === 'structure-layer-backwall'), id);
        assert.ok(!plan.spatial?.hiddenModelNodes?.includes('structure-layer-frontwall'), id);
        assert.ok(plan.spatial?.hiddenModelNodes?.includes('structure-layer-backwall'), id);
        assert.ok(render().spatial?.hiddenModelNodes?.includes('structure-layer-frontwall'), id);
        assert.deepEqual(host, before);
    }
});

test('base cores open only the joined wall and retain its static frame', () => {
    for (const tier of [1, 2, 3]) {
        const id = 'fortbaset' + tier;
        for (const side of ['Front', 'Back', 'Left']) {
            for (const key of ['trencht', 'trenchintt', 'trenchconnectort', 'fortt']) {
                const base = entity('core', id);
                const other = entity('other', key + tier, 240);
                const hidden = () => renderFoxholeSceneV2Entity(base, { contractVersion: 1, entities: [base, other], settings: {} })
                    .spatial?.hiddenModelNodes ?? [];
                const wall = 'structure-layer-side' + side.toLowerCase();
                assert.ok(!hidden().includes(wall));
                attach(base, other, side + (tier === 1 ? 'FortSocket' : 'Socket'), key === 'fortt' ? 'BackFortSocket' : 'BackSocket');
                const joined = hidden();
                assert.ok(joined.includes(wall), [id, side, key].join(' '));
                assert.ok(!joined.includes(wall + 'static'));
                assert.ok(!joined.includes(side === 'Front' ? 'structure-layer-sideback' : 'structure-layer-sidefront'));
            }
        }
    }
});

test('base core walls stay closed for build sites and underground connectors', () => {
    for (const id of ['trencht3', 'trenchconnectort3', 'trenchbuildsite', 'trenchconnectorbuildsite']) {
        const core = entity('base', 'fortbaset3');
        const other = entity('other', id, 240);
        const spline = id === 'trenchconnectort3';
        if (spline) other.components[0] = { ownerId: 'nixie.foxhole-planner', componentId: 'spline-connector',
            definitionAvailable: true, version: 1, data: { foxholeKey: id, blueprint: false } };
        attach(core, other, 'FrontSocket', 'BackSocket');
        const open = (buried = '0') => renderFoxholeSceneV2Entity(core, { contractVersion: 1, entities: [core, other],
            settings: { 'nixie.scene.roadCrossingAttachments': buried } }).spatial?.hiddenModelNodes?.includes('structure-layer-sidefront') ?? false;
        assert.equal(open(), !id.includes('buildsite'), id);
        if (spline) {
            assert.equal(open('1'), false);
            other.components[0]!.data.blueprint = true;
        } else {
            other.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'appearance', definitionAvailable: true,
                version: 1, data: { blueprint: true } });
        }
        other.revision++;
        assert.equal(open(), false, id);
    }
});

test('a trench leaves the bunker wall intact until a door replaces it', () => {
    for (const tier of [1, 2, 3]) {
        for (const [family, side] of [['fortt', 'Front'], ['fortcornert', 'Angle'], ['fortcornert', 'Left'], ['fortcornert', 'Back']] as const) {
            const id = family + tier;
            const profile = foxholeSceneV2Assets[id]!.model!.structuralProfile!;
            const door = profile.modifications!.find(part => part.slotId === side + 'ModSlot' && part.variantId === 'door')!;
            for (const key of ['trencht', 'trenchconnectort', 'trenchintt', 'fortt']) {
                const fort = entity('fort', id);
                const other = entity('other', key + tier, 240);
                attach(fort, other, side + 'FortSocket', key === 'fortt' ? 'BackFortSocket' : 'BackSocket');
                const hidden = () => renderFoxholeSceneV2Entity(fort, { contractVersion: 1, entities: [fort, other], settings: {} })
                    .spatial?.hiddenModelNodes ?? [];
                const wall = profile.layers[side.toLowerCase() + 'wall']![0]!;
                assert.equal(hidden().includes(wall), key === 'fortt', key + tier);
                if (key === 'fortt') continue;
                if (side === 'Front' && profile.layers.dirtfront) assert.ok(hidden().includes(profile.layers.dirtfront[0]!));
                assert.ok(hidden().includes(door.nodeNames[0]!));
                fort.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'modification', version: 1,
                    definitionAvailable: true, data: { selections: [{ slotId: door.slotId, variantId: door.variantId }] } });
                fort.revision++;
                assert.ok(hidden().includes(wall));
                assert.ok(!hidden().includes(door.nodeNames[0]!));
            }
        }
    }
});

test('host placement queries reuse geometry only for the same snapshot and asset generation', () => {
    const assets = new Map(Object.entries(foxholeSceneV2Assets));
    const snapshot = [entity('a', 'fortt3'), entity('b', 'fortt3')];
    const prepare = createFoxholePlacementSnapshotCache();
    const scene = prepare(snapshot, assets);
    prepareFoxholeFoundationSupportNeighbors(snapshot, assets, prepare)('a');
    const invalid = (entities: Entity[]) => collectFoxholeInvalidPlacements(entities, assets, undefined, undefined, prepare);
    assert.deepEqual(invalid(snapshot), new Set(['a', 'b']));
    assert.equal(prepare(snapshot, assets), scene);
    const moved = [snapshot[0]!, entity('b', 'fortt3', 320)];
    assert.deepEqual(invalid(moved), new Set());
    assert.notEqual(prepare(moved, assets), scene);
    assert.notEqual(prepare(snapshot, new Map(assets)), scene);
});

test('one committed insert preserves index traversal order and falls back for changed dependencies', () => {
    const assets = new Map(Object.entries(foxholeSceneV2Assets));
    const a = entity('a', 'fortt3'), b = entity('b', 'fortt3'), c = entity('c', 'fortt3');
    const prepare = createFoxholePlacementSnapshotCache();
    const original = [a, c];
    const before = prepare(original, assets);
    const inserted = [a, b, c];
    const after = prepare(inserted, assets);
    assert.equal(after.baseEntries, before.entries);
    assert.deepEqual([...after.entries.keys()], ['a', 'b', 'c']);
    const neighbors = (scene: typeof before) => [...scene.nearby(scene.entries.get('a')!)].map(e => e.entity.entityId);
    assert.deepEqual(neighbors(after), neighbors(createFoxholePlacementSnapshotCache()(inserted, assets)));
    assert.deepEqual(neighbors(before), ['a', 'c']);
    for (const next of [[a, b, entity('c', 'fortt3', 320)], [c, b, a], [a, b, a]]) {
        prepare(original, assets);
        assert.equal(prepare(next, assets).baseEntries, undefined);
    }
    const child = entity('child', 'fortt3');
    child.components.push({ ownerId: 'nixie.core', componentId: 'hierarchy', version: 1,
        definitionAvailable: true, data: { parentId: 'b' } });
    const linked = entity('linked', 'fortt3');
    attach(linked, b, 'FrontSocket', 'BackSocket');
    for (const dependent of [child, linked]) {
        prepare([dependent], assets);
        assert.equal(prepare([dependent, b], assets).baseEntries, undefined);
    }
});

test('stationary bunker geometry follows ancestors and catalog replacements across host snapshots', () => {
    const assets = new Map(Object.entries(foxholeSceneV2Assets));
    const prepare = createFoxholePlacementSnapshotCache();
    const a = entity('a', 'fortt3'), b = entity('b', 'fortt3', 160);
    b.components.push({ ownerId: 'nixie.core', componentId: 'hierarchy', version: 1,
        definitionAvailable: true, data: { parentId: 'root' } });
    attach(a, b, 'FrontFortSocket_GEN_VARIABLE', 'BackFortSocket');
    const scene = (x: number, catalog = assets) => prepare([a, b, entity('root', 'unknown', x)], catalog);
    const initial = scene(0), repeated = scene(0);
    assert.ok(initial.connected.get('a')?.has('b'));
    assert.equal(repeated.entries.get('b')!.cellKeys, initial.entries.get('b')!.cellKeys);
    assert.notEqual(repeated.entries.get('b'), initial.entries.get('b'));
    const shifted = scene(-160);
    assert.ok(!shifted.connected.get('a')?.has('b'));
    assert.deepEqual(shifted.state(shifted.entries.get('a')!).overlapEntityIds, ['b']);
    const raised = entity('root', 'unknown');
    raised.components.push(elevation(320));
    assert.ok(!prepare([a, b, raised], assets).connected.get('a')?.has('b'),
        'a change in parent height must invalidate the connection even when the planar footprint is cached');
    assert.ok(scene(0).connected.get('a')?.has('b'));
    const replaced = new Map(assets);
    replaced.set('fortt3', { ...assets.get('fortt3')!, buildSockets: [] });
    assert.ok(!scene(0, replaced).connected.get('a')?.has('b'));
    assert.ok(scene(0).connected.get('a')?.has('b'));
});

test('a rotated fortress keeps both roof panels and tolerates rounded seams but still rejects overlaps', () => {
    const angle = Math.PI / 4;
    const at = (x: number, y: number) => entity(x + ',' + y, x || y ? 'fortt3' : 'fortgarrisonstation',
        +(100000 + 160 * (x * Math.cos(angle) - y * Math.sin(angle))).toFixed(3),
        +(-50000 + 160 * (x * Math.sin(angle) + y * Math.cos(angle))).toFixed(3), angle);
    const entities = [-1, 0, 1].flatMap(y => [-1, 0, 1].map(x => at(x, y)));
    const center = entities[4]!;
    const assets = new Map(Object.entries(foxholeSceneV2Assets));
    assert.deepEqual(collectFoxholeInvalidPlacements(entities, assets), new Set());
    attach(center, entities[1]!, 'LeftFortSocket', 'RightFortSocket');
    const hidden = (hideRoofs: boolean) => renderFoxholeSceneV2Entity(center, { contractVersion: 1, entities,
        settings: { 'foxhole.structure.hideRoofs': hideRoofs } }).spatial?.hiddenModelNodes ?? [];
    const normal = hidden(false);
    assert.ok(normal.includes('structure-layer-ladderleft'));
    assert.ok(normal.includes('structure-layer-roofleftdamaged'));
    for (const name of ['roofleft', 'roofright', 'roofmesh']) {
        assert.ok(!normal.includes('structure-layer-' + name));
        assert.ok(hidden(true).includes('structure-layer-' + name));
    }
    assert.ok(collectFoxholeInvalidPlacements([center, at(0.99, 0)], assets).has(center.entityId));
});

test('rounded sockets keep bunker links across tiers without excusing stale links or unlinked overlaps', () => {
    const assets = new Map(Object.entries(foxholeSceneV2Assets));
    const mm = FOXHOLE_BOARD_UNITS_PER_METRE / 1000;
    for (const key of ['fortt1', 'fortt2', 'fortt3']) {
        const step = 2 * assets.get(key)!.buildSockets.find(s => s.name.endsWith('FrontFortSocket'))!.x;
        const left = entity('left', key);
        const right = entity('right', key, step - 4.3 * mm);
        const invalid = () => collectFoxholeInvalidPlacements([left, right], assets);
        assert.deepEqual(invalid(), new Set(['left', 'right']), key);
        attach(right, left, 'BackFortSocket', 'FrontFortSocket');
        assert.deepEqual(invalid(), new Set(), key);
        right.components.find(c => c.componentId === 'transform')!.data.x = step - 6 * mm;
        assert.deepEqual(invalid(), new Set(['left', 'right']), key);
    }
});

test('dragging a linked fortress into its neighbor invalidates both before the links are finalized', () => {
    const assets = new Map(Object.entries(foxholeSceneV2Assets));
    const center = entity('center', 'fortgarrisonstation');
    const right = entity('right', 'fortt3', 160);
    attach(right, center, 'BackFortSocket', 'FrontFortSocket');
    const ring = [-1, 0, 1].flatMap(y => [-1, 0, 1].flatMap(x =>
        (x || y) && !(x === 1 && !y) ? [entity(x + ',' + y, 'fortt3', x * 160, y * 160)] : []));
    const invalid = () => collectFoxholeInvalidPlacements([center, right, ...ring], assets);
    const pose = center.components.find(component => component.componentId === 'transform')!.data;
    assert.deepEqual(invalid(), new Set());
    for (const x of [1, 50, 160]) {
        pose.x = x;
        assert.deepEqual(invalid(), new Set(['center', 'right']));
    }
    pose.x = 0;
    assert.deepEqual(invalid(), new Set());
    const trench = entity('trench', 'trencht3', 240);
    attach(trench, center, 'TrenchCommon:BackSocket', 'FrontFortSocket');
    assert.deepEqual(collectFoxholeInvalidPlacements([center, trench], assets), new Set(['center']));
});

test('3x3 support follows every live neighbor pose for the foundation and its entire conversion family', () => {
    const assets = new Map(Object.entries(foxholeSceneV2Assets));
    const foundation = assets.get('fortempt3')!;
    for (const key of [foundation.codeName, ...foundation.conversionStructureIds!]) {
        const center = entity('center', key.toLowerCase());
        const ring = [-1, 0, 1].flatMap(y => [-1, 0, 1].flatMap(x =>
            x || y ? [entity(x + ',' + y, 'fortt3', x * 160, y * 160)] : []));
        const invalid = () => collectFoxholeInvalidPlacements([center, ...ring], assets);
        const entities = [center, ...ring];
        const saved = invalid();
        const incomplete = collectFoxholeInvalidPlacements([center], assets);
        assert.deepEqual(incomplete, new Set(['center']), key);
        assert.equal(incomplete.diagnosticFor('center')?.key, 'BunkersRequiredForUpgrade3x3', key);
        assert.equal(saved.diagnosticFor('center'), undefined, key);
        const corner = ring[7]!.components.find(c => c.componentId === 'transform')!.data;
        const mm = FOXHOLE_BOARD_UNITS_PER_METRE / 1000;
        corner.x = 160 + 4 * mm;
        assert.deepEqual(invalid(), new Set(), key + ' rounded corner');
        corner.y = 160 + 4 * mm;
        assert.deepEqual(invalid(), new Set(['center']), key + ' misaligned corner');
        corner.x = corner.y = 160;
        for (const piece of ring) {
            const missing = entities.filter(item => item !== piece);
            const previous = { entities: missing, invalid: collectFoxholeInvalidPlacements(missing, assets) };
            assert.deepEqual(collectFoxholeInvalidPlacements(entities, assets, undefined, undefined, undefined, undefined, previous),
                saved, key + ' saved ' + piece.entityId);
            const moved = entities.map(item => item === piece ? entity(piece.entityId, 'fortt3', 1200) : item);
            assert.deepEqual(collectFoxholeInvalidPlacements(moved, assets, undefined, undefined, undefined,
                { entityId: piece.entityId, entities, invalid: saved }), new Set(['center']), key + ' preview ' + piece.entityId);
            const pose = piece.components.find(c => c.componentId === 'transform')!.data;
            const before = { ...pose };
            pose.x = Number(pose.x) * 1.25;
            pose.y = Number(pose.y) * 1.25;
            assert.deepEqual(invalid(), new Set(['center']), key + ' missing ' + piece.entityId);
            Object.assign(pose, before);
            assert.deepEqual(invalid(), new Set(), key + ' restored ' + piece.entityId);
        }
    }
});

test('concrete hearths support large structures and catalog modifications preserve neighbor eligibility', () => {
    const assets = new Map(Object.entries(foxholeSceneV2Assets));
    const foundation = assets.get('fortempt3')!;
    const step = 2 * assets.get('fortt3')!.buildSockets.find(s => s.name.endsWith('FrontFortSocket'))!.x;
    const ring = [-1, 0, 1].flatMap(y => [-1, 0, 1].flatMap(x =>
        x || y ? [entity(x + ',' + y, 'fortt3', x * step, y * step)] : []));
    for (const key of [foundation.codeName, ...foundation.conversionStructureIds!]) {
        const center = entity('center', key.toLowerCase());
        const valid = () => !collectFoxholeInvalidPlacements([center, ...ring], assets).has('center');
        for (const tier of [1, 2, 3]) {
            ring[4] = entity('east', 'fortfirepitt' + tier, step, 0);
            assert.equal(valid(), tier === 3, key + ' hearth T' + tier);
        }
        const seen = new Set<string>();
        for (const [id, asset] of assets) {
            if (asset.category !== 'bunker' || asset.tier !== 3 || asset.isDestroyed || asset.isBreached) continue;
            const piece = entity('corner', id, step, step);
            ring[7] = piece;
            const supported = valid();
            for (const [slotId, slot] of Object.entries(asset.modifications ?? {})) {
                for (const variantId of Object.keys(slot.variants)) {
                    piece.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'modification', version: 1,
                        definitionAvailable: true, data: { selections: [{ slotId, variantId }] } });
                    assert.equal(valid(), supported, [key, id, slotId, variantId].join(' '));
                    if (supported) seen.add(variantId);
                    piece.components.pop();
                }
            }
        }
        for (const id of ['firingport', 'interiorfiringport', 'ladder', 'door', 'stairs', 'sandbags']) {
            assert.ok(seen.has(id), key + ' missing coverage for ' + id);
        }
    }
});

test('mixed concrete supports work around every large structure at a rotated site', () => {
    const assets = new Map(Object.entries(foxholeSceneV2Assets));
    const foundation = assets.get('fortempt3')!;
    const angle = 127 * Math.PI / 180;
    const at = (x: number, y: number, id: string, turn = 0) => entity(x + ',' + y, id,
        -10197.094 + 160 * (x * Math.cos(angle) - y * Math.sin(angle)),
        7781.001 + 160 * (x * Math.sin(angle) + y * Math.cos(angle)), angle + turn);
    for (const key of [foundation.codeName, ...foundation.conversionStructureIds!]) {
        const center = at(0, 0, key.toLowerCase());
        const ring = [at(-1, -1, 'fortt3'), at(0, -1, 'engineroomt3'), at(1, -1, 'fortt3'),
            at(-1, 0, 'fortflamet3', Math.PI / 2), at(1, 0, 'ammoroomt3'), at(-1, 1, 'medicalroomt3'),
            at(0, 1, 'fortartillerysheltert3'), at(1, 1, 'fortcornert3')];
        const invalid = () => collectFoxholeInvalidPlacements([center, ...ring], assets);
        assert.deepEqual(invalid(), new Set(), key + ' rooms');
        ring[0] = at(-1, -1, 'fortrampt3');
        assert.deepEqual(invalid(), new Set(), key + ' ramp');
        ring[0] = at(-1, -1, 'fortt3');
        const connection = { slotId: 'LeftModSlot', variantId: 'powerconnection' };
        const modification = { ownerId: 'nixie.foxhole-planner', componentId: 'modification', definitionAvailable: true,
            version: 1, data: { selections: [connection] } };
        ring[1]!.components.push(modification);
        assert.deepEqual(invalid(), new Set(), key + ' power connection');
        ring[0] = at(-1, -1, 'fortrampt3');
        assert.deepEqual(invalid(), new Set(), key + ' ramp and power connection');
        connection.variantId = 'door';
        assert.deepEqual(invalid(), new Set(), key + ' engine room doorway');
        connection.variantId = 'powerconnection';
        ring[1]!.components.pop();
        ring[0]!.components.push(modification);
        assert.ok(invalid().has(center.entityId), key + ' power on a non-engine slot');
        for (const id of ['observationbunkert3', 'fortradart3', 'mgait3', 'rifleait3', 'atgunait3', 'fortrampt2']) {
            ring[0] = at(-1, -1, id);
            assert.ok(invalid().has(center.entityId), key + ' ' + id);
        }
    }
});

test('3x3 support checks concrete rooms, modifications, height and the orientation of corners', () => {
    const assets = new Map(Object.entries(foxholeSceneV2Assets));
    const center = entity('center', 'lrartillery');
    const ring = [-1, 0, 1].flatMap(y => [-1, 0, 1].flatMap(x =>
        x || y ? [entity(x + ',' + y, 'fortt3', x * 160, y * 160)] : []));
    const valid = () => !collectFoxholeInvalidPlacements([center, ...ring], assets).has('center');
    for (const id of ['fortt2', 'rifleait3', 'fortcornert3', 'trencht3', 'fortbuildsite']) {
        ring[4] = entity('east', id, 160, 0);
        assert.equal(valid(), false, id);
    }
    for (const id of ['engineroomt3', 'medicalroomt3', 'ammoroomt3', 'fortartillerysheltert3', 'fortflamet3', 'fortt3']) {
        ring[4] = entity('east', id, 160, 0);
        assert.equal(valid(), true, id);
    }
    const east = ring[4]!;
    east.components.push(elevation(80));
    assert.equal(valid(), false);
    east.components.pop();
    const mod = { slotId: 'BackInfraModSlot', variantId: 'bunkbed' };
    east.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'modification', definitionAvailable: true,
        version: 1, data: { selections: [mod] } });
    assert.equal(valid(), true);
    mod.slotId = 'BackDefenseModSlot';
    mod.variantId = 'sandbags';
    assert.equal(valid(), true);
    mod.variantId = 'door';
    assert.equal(valid(), false);
    east.components.pop();
    ring[7] = entity('corner', 'fortcornert3', 160, 160);
    assert.equal(valid(), true);
    ring[7] = entity('corner', 'fortcornert3', 160, 160, Math.PI);
    assert.equal(valid(), false);
});

test('stationary harvesters use the required field, live poses and three slots per site', () => {
    const assets = new Map(Object.entries(foxholeSceneV2Assets));
    const pairs = Object.entries(foxholeSceneV2Assets).filter(([, asset]) => asset.requiredResourceFieldCodeName);
    // The public release pin predates this metadata. Exercise the same projection on a native fixture too.
    const fixture = createFoxholeSceneV2AssetMetadata({ assets: [
        { id: 'test-harvester', sprite: { width: 32, height: 32 }, codeName: 'TestHarvester', requiredResourceFieldCodeName: 'SalvageField' },
    ] }).assets['test-harvester']!;
    assert.equal(fixture.requiredResourceFieldCodeName, 'SalvageField');
    assets.set('test-harvester', { ...fixture, ...metadata('facility', square) });
    pairs.push(['test-harvester', fixture]);
    for (const [key, asset] of pairs) {
        const kind = asset.requiredResourceFieldCodeName!;
        if (kind === 'OilField') continue;
        const field = entity('field', kind.toLowerCase());
        const mine = (id: string, x: number, y = 0) => entity(id, key, x * 32, y * 32);
        const first = mine('a', 20);
        assert.ok(foxholeTerrainSubject(first, assets));
        assert.ok(foxholeTerrainSubject(field, assets));
        const invalid = (...entities: Entity[]) => collectFoxholeInvalidPlacements(entities, assets);
        assert.equal(invalid(first).diagnosticFor('a')?.key, 'TooFarFromResourceField', key);
        assert.ok(invalid(entity('wrong', kind === 'CoalField' ? 'salvagefield' : 'coalfield'), first).has('a'));
        for (const distance of [14.99, 15, 27, 27.01]) {
            const result = invalid(field, mine('a', distance));
            assert.equal(result.has('a'), distance < 15 || distance > 27, key);
            assert.equal(result.diagnosticFor('a')?.key, distance < 15 ? 'PlacementTooCloseToResourceField'
                : distance > 27 ? 'TooFarFromResourceField' : undefined, key);
        }
        const three = [first, mine('b', -20), mine('c', 0, 20)];
        const fourth = mine('d', 0, -20);
        assert.deepEqual(invalid(field, ...three), new Set(), key);
        assert.deepEqual(invalid(field, ...three, fourth), new Set(['d']), key);
        const entities = [field, ...three, fourth];
        const saved = invalid(...entities);
        assert.equal(saved.diagnosticFor('d')?.key, 'TooManyNearResourceField', key);
        if (key === 'test-harvester') {
            const crowded = invalid(field, ...three, mine('d', 20)).diagnosticFor('d');
            assert.equal(crowded?.key, 'PlacementObstructed', key);
            assert.equal(crowded.additional?.at(-1)?.key, 'TooManyNearResourceField', key);
        }
        for (const replacement of [mine('a', 100), entity('field', kind.toLowerCase(), 5000)]) {
            const sample = entities.map(item => item.entityId === replacement.entityId ? replacement : item);
            const preview = collectFoxholeInvalidPlacements(sample, assets, undefined, undefined, undefined,
                { entityId: replacement.entityId, entities, invalid: saved });
            const full = invalid(...sample);
            assert.deepEqual(preview, full, key);
            assert.deepEqual(preview.diagnostics, full.diagnostics, key);
        }
        const map = () => [{ kind, x: 0, y: 0 }];
        assert.deepEqual(collectFoxholeInvalidPlacements([...three, fourth], assets, undefined, map), new Set(['d']));
        const second = entity('second', kind.toLowerCase(), 0, -38 * 32);
        assert.deepEqual(invalid(field, second, ...three, fourth), new Set());
        first.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'appearance', definitionAvailable: true,
            version: 1, data: { blueprint: true } });
        assert.ok(invalid(field, ...three, fourth).has('d'));
        first.components.pop();
        first.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'appearance', definitionAvailable: true,
            version: 1, data: { packaged: true } });
        assert.ok(!invalid(field, ...three, fourth).has('d'));
    }
});

test('a bunker inlet obstructs the adjacent ramp only when it faces into it', () => {
    const assets = new Map(Object.entries(foxholeSceneV2Assets));
    for (const tier of [2, 3]) {
        const room = entity('room', 'fortflamet' + tier);
        const ramp = entity('ramp', 'fortrampt' + tier, 0, 160);
        const blocked = new Set(['room', 'ramp']);
        assert.deepEqual(collectFoxholeInvalidPlacements([room, ramp], assets), blocked);
        attach(ramp, room, 'FortCommon:LeftFortSocket', 'FortFlameCommon:RightFortSocket');
        assert.deepEqual(collectFoxholeInvalidPlacements([room, ramp], assets), blocked);
        assert.deepEqual(collectFoxholeInvalidPlacements([entity('room', 'fortflamet' + tier, 0, 0, Math.PI), ramp], assets), new Set());
        assert.deepEqual(collectFoxholeInvalidPlacements([room, entity('ramp', 'fortrampt' + tier, 0, -80)], assets), blocked);
        assert.deepEqual(collectFoxholeInvalidPlacements([entity('room', 'engineroomt' + tier), ramp], assets), new Set());
    }
});

test('rotated bridge and pier obstruction follows the moved ramp without including kill boxes', () => {
    const assets = new Map(Object.entries(foxholeSceneV2Assets));
    for (const id of ['fieldbridge', 'fieldpier']) {
        const span = entity('span', id, 400, -200, Math.PI / 2);
        const data = { foxholeKey: id, startX: 0, startY: 0, startRotation: 0, endX: 500, endY: 0, endRotation: Math.PI,
            minLength: 80, maxLength: 800, minRadius: 0, maxRadius: 0, maxBuffer: 0, curveT: 1, blueprint: false };
        span.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'spline-connector', version: 1, definitionAvailable: true, data });
        const scene = [span, entity('block', 'fortt1', 400, 405)];
        assert.deepEqual(collectFoxholeInvalidPlacements(scene, assets), new Set(['span', 'block']), id);
        assert.equal(collectFoxholeInvalidPlacements([span], assets,
            polygon => foxholePointInPolygon({ x: 400, y: 550 }, polygon)).size, 0, id);
        data.endX = 240;
        assert.equal(collectFoxholeInvalidPlacements(scene, assets).size, 0, id);
    }
});

test('ground pipe uses the narrow spline profile, excluding interaction boxes and attached structures', () => {
    const assets = new Map(Object.entries(foxholeSceneV2Assets));
    // Exercise the actual pin, including the generated FoxWatch supplement.
    const span = entity('span', 'facilitypipe');
    const data = { foxholeKey: 'facilitypipe', startX: 0, startY: 0, startRotation: 0, endX: 400, endY: 0, endRotation: Math.PI,
        minLength: 96, maxLength: 640, minRadius: 16, maxRadius: 96, maxBuffer: 96, curveT: 0, blueprint: false };
    span.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'spline-connector', version: 1, definitionAvailable: true, data });
    const blocked = (x: number, y: number) => collectFoxholeInvalidPlacements([span], assets,
        polygon => foxholePointInPolygon({ x, y }, polygon)).has('span');
    collectFoxholeInvalidPlacements([span], assets, polygon => {
        assert.equal(polygon.placementHeightMetres?.min, 0);
        assert.ok(Math.abs(polygon.placementHeightMetres!.max - 1.54) < 1e-6);
        return false;
    });
    assert.ok(blocked(398, 9));
    assert.ok(!blocked(398, 12) && !blocked(430, 0));
    const target = entity('block', 'fortt1', 400, 0);
    assert.deepEqual(collectFoxholeInvalidPlacements([span, target], assets), new Set(['span', 'block']));
    attach(span, target, 'FrontSocket', 'BackSocket');
    assert.equal(collectFoxholeInvalidPlacements([span, target], assets).size, 0);
});

function groundPipe(id: string, startX: number, startY: number, endX: number, endY: number,
    links: Record<string, string> = {}) {
    const pipe = entity(id, 'facilitypipe');
    const heading = Math.atan2(endY - startY, endX - startX);
    pipe.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'spline-connector', version: 1,
        definitionAvailable: true, data: { foxholeKey: 'facilitypipe', startX, startY, endX, endY,
            startRotation: heading, endRotation: heading + Math.PI, startSocketName: 'BackSocket', endSocketName: 'FrontSocket',
            minLength: 96, maxLength: 640, minRadius: 16, maxRadius: 96, maxBuffer: 96, curveT: 0, ...links } });
    return pipe;
}

test('opposite pipeline branches may meet at the same resolved side joint in either direction', () => {
    const assets = new Map(Object.entries(foxholeSceneV2Assets));
    const host = groundPipe('host', -160, 0, 160, 0);
    const sides = assets.get('facilitypipe')!.connector!.sideSockets!;
    assert.equal(sides.length, 2);
    for (const first of ['start', 'end']) for (const second of ['start', 'end']) {
        const branches = sides.map(({ name, y }, i) => {
            const role = i ? second : first;
            const far = Math.sign(y) * 180;
            return groundPipe(name, 0, role === 'start' ? 0 : far, 0, role === 'start' ? far : 0,
                { [role + 'AttachmentNodeId']: 'host', [role + 'AttachmentSocketName']: name });
        });
        const entities = [...branches, host];
        const prepare = createFoxholePlacementSnapshotCache();
        const scene = prepare(entities, assets);
        const [a, b] = branches.map(branch => scene.entries.get(branch.entityId)!);
        assert.ok(foxholePolygonsOverlap(a!.polygons![0]!, b!.polygons![0]!), 'the authored caps still overlap');
        assert.deepEqual(collectFoxholeInvalidPlacements(entities, assets, undefined, undefined, prepare), new Set());
        assert.deepEqual(scene.state(b!, false).overlapEntityIds, []);
        const loose = groundPipe(branches[1]!.entityId, 0, 0, 0, Math.sign(sides[1]!.y) * 180);
        const preview = collectFoxholeInvalidPlacements([branches[0]!, loose, host], assets, undefined, undefined, prepare,
            { entities, invalid: new Set(), entityId: loose.entityId });
        assert.deepEqual(preview, new Set(entities.map(e => e.entityId)));
        assert.deepEqual(collectFoxholeInvalidPlacements(entities, assets, undefined, undefined, prepare,
            { entities: [branches[0]!, loose, host], invalid: preview, entityId: loose.entityId }), new Set());
    }
});

test('opposing branches can share both joints but must not cross between them', () => {
    const assets = new Map(Object.entries(foxholeSceneV2Assets));
    const hosts = [groundPipe('one', -80, 0, 80, 0), groundPipe('two', 240, 0, 400, 0)];
    const branch = (id: string, start: string, end: string) => groundPipe(id, 0, 0, 320, 0, {
        startAttachmentNodeId: 'one', startAttachmentSocketName: start,
        endAttachmentNodeId: 'two', endAttachmentSocketName: end,
    });
    const parallel = [...hosts, branch('a', 'LeftSocket', 'LeftSocket'), branch('b', 'RightSocket', 'RightSocket')];
    assert.deepEqual(collectFoxholeInvalidPlacements(parallel, assets), new Set());
    const crossing = [...hosts, branch('a', 'LeftSocket', 'RightSocket'), branch('b', 'RightSocket', 'LeftSocket')];
    assert.deepEqual(collectFoxholeInvalidPlacements(crossing, assets), new Set(['a', 'b']));
});

test('same-side, unresolved and unrelated pipe contacts still collide', () => {
    const assets = new Map(Object.entries(foxholeSceneV2Assets));
    const host = groundPipe('host', -160, 0, 160, 0);
    const branch = (id: string, name: string, y: number) => groundPipe(id, 0, 0, 0, y,
        { startAttachmentNodeId: 'host', startAttachmentSocketName: name });
    const a = branch('a', 'RightSocket', 180);
    const b = branch('b', 'LeftSocket', -180);
    assert.deepEqual(collectFoxholeInvalidPlacements([host, a, branch('dup', 'RightSocket', 200)], assets), new Set(['a', 'dup']));
    assert.deepEqual(collectFoxholeInvalidPlacements([a, b], assets), new Set(['a', 'b']));
    const cross = groundPipe('cross', -80, 100, 80, 100);
    assert.deepEqual(collectFoxholeInvalidPlacements([host, a, b, cross], assets), new Set(['a', 'cross']));
});

test('native height intervals are per footprint, respect masks and follow the instance elevation', () => {
    const assets = new Map(Object.entries(foxholeSceneV2Assets));
    function bands(id: string, z: number) {
        const source = entity('subject', id);
        source.components.push(elevation(z));
        const result: number[][] = [];
        // Isolate map obstruction from foundation support.
        assets.set(id, { ...assets.get(id)!, requiresFoundation: false, bIsBuiltOnFoundation: false });
        collectFoxholeInvalidPlacements([source], assets, polygon => {
            const height = polygon.placementHeightMetres;
            if (height) result.push([Math.round(height.min * 100), Math.round(height.max * 100)]);
            return false;
        });
        return result;
    }
    assert.deepEqual(bands('facilityminewater', 0), [[2, 270]]);
    assert.deepEqual(bands('facilityminewater', 32), [[102, 370]]);
    assert.deepEqual(bands('fieldhospital', 0), [[2, 462]]);
    for (const id of ['gatet1', 'gatet2', 'gatet3']) assert.equal(bands(id, 0).length, 3);
    assert.deepEqual(bands('foundation01t3', 0), []);
});

test('all dedicated FoxWatch boxes match the published geometry and helper copies stay excluded', async () => {
    const { default: dimensions } = await import('../src/placement-dimensions.json', { with: { type: 'json' } });
    const { placementBox, pinnedSpan } = await import('../src/placement-height.ts');
    const { foxholeFootprintHelpers } = await import('../src/scene-v2-footprints.ts');
    let checked = 0, helpers = 0;
    for (const [id, asset] of Object.entries(foxholeSceneV2Assets)) {
        const boxes = asset.structureVolumes?.filter(v => v.category === 'footprint') ?? [];
        for (const [index, polygon] of (asset.footprintPolygons ?? []).entries()) {
            const range = placementBox(asset, index);
            if (foxholeFootprintHelpers(polygon, asset).length) {
                assert.equal(range, undefined, id);
                helpers++;
            }
            if (!range) continue;
            const volume = polygon.source ? boxes.find(v => v.footprintIndex === index)! : boxes[index]!;
            assert.ok(Math.abs(range.maxCm - range.minCm - 2 * volume.height!) < 1e-6, id);
            assert.ok(Math.abs(range.minCm + range.maxCm - 2 * volume.z!) < 1e-6, id);
            checked++;
        }
        if (asset.connector?.footprints?.length) assert.equal(pinnedSpan(asset), undefined, id);
    }
    assert.ok(helpers > 0);
    assert.equal(checked, Object.values(dimensions.boxes).flat().length);
    for (const [id, spans] of Object.entries(dimensions.splines)) {
        const asset = foxholeSceneV2Assets[id]!;
        // The legacy extraction kept only components with measured dimensions.
        const measured = asset.connector?.footprints?.filter(row => Object.keys(row.dimensionsCm).length);
        assert.deepEqual(measured ?? pinnedSpan(asset), spans, id);
        assert.equal(pinnedSpan({ ...asset, connector: { ...asset.connector!, footprints: spans } }), undefined);
    }
    const { default: pin } = await import('../src/catalog-release-pin.json', { with: { type: 'json' } });
    for (const [id, extents] of Object.entries(dimensions.obstructionOverrideHalfExtentsCm)) {
        if (pin.catalog.sha256 !== dimensions.catalog) {
            assert.deepEqual(foxholeSceneV2Assets[id]?.obstructionOverrideHalfExtentsCm, extents, id);
        }
        assert.ok(extents.length === 3 && extents.every(n => n > 0), id);
        const data = createFoxholeSceneV2AssetMetadata({ assets: [
            { id, sprite: { width: 32, height: 32 }, codeName: id, obstructionOverrideHalfExtentsCm: extents as [number, number, number] },
        ] });
        assert.deepEqual(data.assets[id]?.obstructionOverrideHalfExtentsCm, extents);
    }
});
