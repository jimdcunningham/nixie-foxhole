import assets from '../src/scene-v2-assets-node.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { parseNixieExtensionRenderPlanV1 } from '@nixiejs/extension-sdk/scene-v2';
import { createFoxholeSceneV2AssetMetadata, normalizeFoxholeSceneV2StructureVolumes, normalizeFoxholeSplineFootprints } from '../src/scene-v2-asset-metadata.ts';
import { FOXHOLE_STRUCTURE_VOLUME_SETTING_IDS, renderFoxholeSpatialStructureVolumeOverlays, renderFoxholeStructureVolumeOverlays } from '../src/scene-v2-structure-volume-overlays.ts';
import { renderFoxholeSplineVolumeOverlays } from '../src/scene-v2-spline-volume-overlays.ts';
import type { FoxholeSceneV2SplineConnectorData } from '../src/scene-v2-spline-connectors.ts';
import { renderFoxholeSceneV2Entity } from '../src/scene-v2-renderers.ts';
import { listFoxholeSceneV2Products } from '../src/scene-v2-products.ts';

const fixture = createFoxholeSceneV2AssetMetadata({ assets: [{ id: 'volume-fixture', sprite: { width: 128, height: 128 },
    structureVolumes: [
        { n: 'KillVolume', l: 'Kill Volume', g: 'killVolume', c: 'BoxComponent', x: -25, z: 159.5, w: 233.5, d: 250, h: 316 },
        { n: 'BuildFootprintBox1', l: 'Footprint', g: 'footprint', x: -25, w: 233.5, d: 250, r: 90 },
        { n: 'BlockBuildSiteMovement', w: 300, d: 300 },
    ] }] }).assets['volume-fixture']!;

test('FoxWatch normalizes real compact volume fields and independent category toggles', () => {
    assert.equal(fixture.structureVolumes?.length, 3);
    assert.deepEqual(fixture.structureVolumes?.[0], { category: 'killVolume', label: 'Kill Volume',
        x: -25, y: 0, z: 159.5, width: 233.5, length: 250, height: 316, rotation: 0 });
    const off = renderFoxholeStructureVolumeOverlays(fixture, {}, { destroyed: false, packaged: false });
    assert.deepEqual(off, []);
    const on = renderFoxholeStructureVolumeOverlays(fixture, { 'foxhole.debug.structure.volume.footprint': true },
        { destroyed: false, packaged: false });
    const root = on[0]; assert.ok(root && root.kind === 'group');
    assert.equal(root.presentation?.excludeFromBounds, true);
    assert.equal(root.children.length, 1);
    const child = root.children[0]; assert.ok(child && child.kind === 'group');
    assert.equal(child.x, -8); assert.equal(child.y, 0); assert.equal(child.rotation, Math.PI / 2);
    assert.doesNotThrow(() => parseNixieExtensionRenderPlanV1({ schemaVersion: 1, root: { id: 'root', kind: 'group', children: on } }));
    assert.equal(renderFoxholeStructureVolumeOverlays(fixture, Object.fromEntries(FOXHOLE_STRUCTURE_VOLUME_SETTING_IDS.map(id => [id, true])),
        { destroyed: false, packaged: false })[0]?.kind, 'group');
    assert.deepEqual(renderFoxholeStructureVolumeOverlays(fixture, { 'foxhole.debug.structure.volume.footprint': true },
        { destroyed: true, packaged: false }), []);
});

test('spatial volumes draw native-height boxes and retain outlines for older catalogs', () => {
    const appearance = { destroyed: false, packaged: false };
    assert.deepEqual(renderFoxholeSpatialStructureVolumeOverlays(fixture, {}, appearance), { nodes: [], markers: [] });
    const settings = { 'foxhole.debug.structure.volume.killVolume': true, 'foxhole.debug.structure.volume.footprint': true };
    const { nodes } = renderFoxholeSpatialStructureVolumeOverlays(fixture, settings, appearance);
    assert.equal(nodes.length, 2);
    const [box, outline] = nodes;
    assert.equal(box?.kind, 'line');
    assert.deepEqual(new Set(box?.points.filter((_, index) => index % 3 === 2)), new Set([-50.08, 152.16]));
    assert.equal(outline?.kind === 'line' && outline.closed, true);
    assert.deepEqual(outline?.points.slice(0, 3).map(value => Math.round(value * 100) / 100), [72, -74.72, 0]);
    assert.deepEqual(renderFoxholeSpatialStructureVolumeOverlays(fixture, settings, { ...appearance, packaged: true }), { nodes: [], markers: [] });
});

test('the entity render plan includes footprint volumes above spatial models', () => {
    const product = listFoxholeSceneV2Products({ contractVersion: 1, query: 'fortcornert3', offset: 0, limit: 100 })
        .items.find(item => item.product.id === 'asset.fortcornert3')!.product;
    const entity = { entityId: 'corner', revision: 1, components: product.components.map(component =>
        ({ ...component, definitionAvailable: true })) };
    const plan = parseNixieExtensionRenderPlanV1(renderFoxholeSceneV2Entity(entity, {
        contractVersion: 1, entities: [entity], settings: { 'foxhole.debug.structure.volume.footprint': true },
    }));
    assert.equal(plan.spatial?.supplementModel, true);
    assert.equal(plan.spatial?.nodes.filter(node => node.kind === 'line' && node.id.startsWith('structure-volume-')).length, 2);
    assert.ok(plan.root.children.find(node => node.id === 'structure-volume-overlays'));
});

test('invalid or oversized component values are excluded from bounded catalog metadata', () => {
    assert.deepEqual(normalizeFoxholeSceneV2StructureVolumes([{ w: -1, d: 10 }, { w: 1, d: Infinity },
        { w: 20, d: 10, x: 1000001 }, { w: 0, d: 5 }]), []);
    assert.equal(normalizeFoxholeSceneV2StructureVolumes(Array.from({ length: 130 }, () => ({ w: 20, d: 10 }))).length, 128);
});


test('seat entry triggers survive catalog preparation and use an independent toggle', async () => {
    const { readFile } = await import('node:fs/promises');
    const manifest = JSON.parse(await readFile(new URL('../nixie.extension.json', import.meta.url), 'utf8'));
    const id = 'foxhole.debug.structure.volume.seatTrigger';
    assert.equal(manifest.contributes.settings.find((setting: { id: string }) => setting.id === id)?.defaultValue, false);
    assert.ok(FOXHOLE_STRUCTURE_VOLUME_SETTING_IDS.includes(id));
    assert.ok(manifest.contributes.renderers[0].settingIds.includes(id));
    const asset = createFoxholeSceneV2AssetMetadata({ assets: [{ id: 'crane', sprite: { width: 128, height: 128 }, structureVolumes: [
        { n: 'UseAreaBox', l: 'Use Area', g: 'useArea', w: 165, d: 165 },
        { n: 'CraneOccupiableComponentTrigger', l: 'Seat Trigger', g: 'seatTrigger', w: 300, d: 300 },
    ] }] }).assets.crane!;
    assert.equal(asset.structureVolumes?.[1]?.category, 'seatTrigger');
    const nodes = renderFoxholeStructureVolumeOverlays(asset, { [id]: true }, { destroyed: false, packaged: false });
    const root = nodes[0]; assert.ok(root?.kind === 'group');
    assert.equal(root.children.length, 1);
    const trigger = root.children[0]; assert.ok(trigger?.kind === 'group');
    const shape = trigger.children[0]; assert.ok(shape?.kind === 'graphics');
    assert.deepEqual(shape.commands[0], { op: 'rect', x: -96, y: -96, width: 192, height: 192 });
    const label = trigger.children[1]; assert.ok(label?.kind === 'text');
    assert.equal(label.text, 'Seat Trigger');
    assert.deepEqual(renderFoxholeStructureVolumeOverlays(asset, { [id]: true }, { destroyed: false, packaged: true }), []);
    assert.doesNotThrow(() => parseNixieExtensionRenderPlanV1({ schemaVersion: 1, root: { id: 'root', kind: 'group', children: nodes } }));
});

test('authored spline footprints follow the path and elevation without filling in missing profiles', () => {
    const footprints = normalizeFoxholeSplineFootprints([
        { componentName: 'SplineConnector', shape: 'CapsuleWithBoxEnds', dimensionsCm: {
            CapsuleRadius: 45, CapsuleHalfHeight: 75, VerticalOffset: 880, StartOffset: 225, EndOffset: 225,
            BoxEndVerticalOffset: 480, BoxEndLengthOverride: 220, BoxEndHeightOverride: 960,
        } },
        { componentName: 'Unresolved', dimensionsCm: { CapsuleRadius: 50, CapsuleHalfHeight: 100 } },
        { componentName: 'Disabled', shape: 'None', dimensionsCm: { Width: 150 } },
    ]);
    assert.deepEqual(footprints[1]?.dimensionsCm, { CapsuleRadius: 50, CapsuleHalfHeight: 100 });
    const asset = { ...fixture, structureVolumes: [], connector: { pathStyle: 'spline', meshConfigs: [], footprints } };
    const data = { foxholeKey: 'facilitypipeoverhead', startX: 0, startY: 0, startZ: 20, endX: 500, endY: 160,
        endZ: 90, startRotation: 0, endRotation: Math.PI, minLength: 0, maxLength: 1000, minRadius: 0, maxRadius: 0,
        maxBuffer: 250, curveT: 1 } as FoxholeSceneV2SplineConnectorData;
    const settings = { 'foxhole.debug.structure.volume.footprint': true };
    const appearance = { destroyed: false, packaged: false };
    const overlay = renderFoxholeSplineVolumeOverlays(data, asset, settings, appearance);
    const root = overlay.planar[0];
    assert.ok(root?.kind === 'group' && root.children.length === 2);
    const shape = root.children[0];
    assert.ok(shape?.kind === 'graphics' && shape.commands[0]?.op === 'polygon');
    const base = overlay.spatial.find(node => node.id === 'spline-footprint-0-base');
    assert.ok(base?.kind === 'line');
    assert.deepEqual(base.points.filter((_, index) => index % 3 !== 2),
        shape.commands[0].points.flatMap(point => [point.x, point.y]));
    const top = overlay.spatial.find(node => node.id === 'spline-footprint-0-spine-top');
    assert.ok(top?.kind === 'line');
    assert.ok(top.points.length > 6, 'the curved path retains intermediate sampled points');
    const heights = top.points.filter((_, index) => index % 3 === 2);
    const offset = (880 + 75) * 0.32;
    assert.equal(heights[0], 20 + offset, 'the inset starts on the level socket shoulder');
    assert.equal(heights.at(-1), 90 + offset, 'the inset ends on the opposite shoulder');
    assert.ok(heights.some(z => z > 20 + offset && z < 90 + offset), 'the interior follows the rising span');
    assert.ok(heights.every((z, i) => !i || z >= heights[i - 1]!), 'the span rises without overshooting');
    const moved = renderFoxholeSplineVolumeOverlays({ ...data, endY: -200, endZ: 180 }, asset, settings, appearance);
    assert.notDeepEqual(moved.planar, overlay.planar);
    assert.notDeepEqual(moved.spatial, overlay.spatial);
    assert.deepEqual(renderFoxholeSplineVolumeOverlays(data, asset, {}, appearance), { planar: [], spatial: [], markers: [] });
    assert.doesNotThrow(() => parseNixieExtensionRenderPlanV1({ schemaVersion: 1, root: { id: 'root', kind: 'group', children: overlay.planar },
        spatial: { contractVersion: 1, nodes: overlay.spatial } }));
});

test('trench template volumes keep their authored bounds at the graded connector midpoint', () => {
    const volumes = normalizeFoxholeSceneV2StructureVolumes([
        { name: 'BoatHull', label: 'Boat Hull', splineAnchor: 'center', x: 0, y: 0, z: -155, width: 180, length: 150, height: 220 },
        { name: 'VehicleBlocker', label: 'Vehicle Blocker', splineAnchor: 'center', x: 0, y: 0, z: 300, width: 200, length: 150, height: 400 },
    ]);
    const data = { foxholeKey: 'trenchconnectort1', startX: 100, startY: 200, startZ: 20, endX: 100, endY: 600,
        endZ: 70, startRotation: Math.PI / 2, endRotation: Math.PI / 2 } as FoxholeSceneV2SplineConnectorData;
    const overlays = renderFoxholeSplineVolumeOverlays(data, { ...fixture, structureVolumes: volumes },
        { 'foxhole.debug.structure.volume.other': true }, { destroyed: false, packaged: false });
    const group = overlays.planar[0];
    assert.ok(group?.kind === 'group' && group.children.length === 2);
    for (const box of group.children) {
        assert.ok(box.kind === 'group');
        assert.ok(Math.abs(box.x! - 100) < 1e-8);
        assert.ok(Math.abs(box.y! - 400) < 1e-8);
    }
    const blocker = overlays.spatial[1];
    assert.ok(blocker?.kind === 'line');
    const elevations = blocker.points.filter((_, index) => index % 3 === 2);
    assert.ok(Math.abs(Math.min(...elevations) - (45 - 100 * 0.32)) < 1e-8);
    assert.ok(Math.abs(Math.max(...elevations) - (45 + 700 * 0.32)) < 1e-8);
});

test('the rail switch volume uses the authored spline component transform', () => {
    const [volume] = normalizeFoxholeSceneV2StructureVolumes([
        { n: 'FrontSwitch', g: 'useArea', w: 100, d: 100, h: 200 },
    ], [{ n: 'FrontSwitch', d: 1, loc: [0, -300, 110], rot: [0, 0, 0] }]);
    assert.deepEqual(volume?.splinePlacement, { distance: 1, x: 0, y: -300, z: 110, rotation: 0 });
    const data = { foxholeKey: 'railtrackspline', startX: 0, startY: 0, startZ: 0, endX: 500, endY: 0,
        endZ: 100, startRotation: 0, endRotation: 0, railPathMode: 'arc' } as FoxholeSceneV2SplineConnectorData;
    const result = renderFoxholeSplineVolumeOverlays(data, { ...fixture, structureVolumes: [volume!] },
        { 'foxhole.debug.structure.volume.useArea': true }, { destroyed: false, packaged: false });
    const group = result.planar[0];
    const box = group?.kind === 'group' ? group.children[0] : undefined;
    assert.ok(box?.kind === 'group');
    assert.equal(box.x, 500);
    assert.equal(box.y, -96);
    const line = result.spatial[0];
    assert.ok(line?.kind === 'line');
    assert.ok(Math.abs(line.points[2]! - (100 + (110 - 200) * 0.32)) < 1e-8);
});

test('the mine spline box has two rings joined at all four corners', () => {
    const asset = { ...fixture, structureVolumes: [], connector: { pathStyle: 'interval', meshConfigs: [],
        footprints: normalizeFoxholeSplineFootprints([{ componentName: 'Spline', shape: 'Box',
            dimensionsCm: { Width: 380, Length: 100, Height: 200, StartOffset: -50, EndOffset: -50 } }]) } };
    const data = { foxholeKey: 'minespline', startX: 0, startY: 0, startZ: 10, endX: 90, endY: 0, endZ: 40,
        startRotation: 0, endRotation: 0 } as FoxholeSceneV2SplineConnectorData;
    const result = renderFoxholeSplineVolumeOverlays(data, asset, { 'foxhole.debug.structure.volume.footprint': true },
        { destroyed: false, packaged: false });
    const [outline] = result.spatial;
    assert.equal(result.spatial.length, 1);
    assert.ok(outline?.kind === 'line');
    assert.deepEqual(result.markers.map(marker => marker.label), ['Spline Box']);
    const edges = new Set<string>();
    const uprights = new Set<string>();
    for (let i = 3; i < outline.points.length; i += 3) {
        const from = outline.points.slice(i - 3, i), to = outline.points.slice(i, i + 3);
        edges.add([from.join(','), to.join(',')].sort().join('|'));
        if (from[0] === to[0] && from[1] === to[1]) {
            assert.equal(Math.abs(to[2]! - from[2]!), 64);
            uprights.add(from.slice(0, 2).map(value => Math.round(value * 10) / 10).join(','));
        }
    }
    // The graded span adds a break in each long edge at the ends of the flat overhangs.
    assert.equal(edges.size, 20);
    assert.deepEqual(uprights, new Set(['-32,-60.8', '122,-60.8',
        '122,60.8', '-32,60.8']));
});

test('coincident XY footprints keep distinct authored checks in the flat and spatial views', () => {
    const shape = [-1, -2, 1, -2, 1, 2, -1, 2];
    const volumes = normalizeFoxholeSceneV2StructureVolumes([
        { g: 'footprint', w: 100, d: 200, z: 80, h: 60, footprintIndex: 0 },
        { g: 'footprint', w: 100, d: 200, z: 140, h: 120, footprintIndex: 1 },
        { g: 'footprint', w: 100, d: 200, z: 240, h: 5, footprintIndex: 2 },
    ]);
    const asset = { ...fixture, structureVolumes: volumes, footprintPolygons: [
        { shape, source: 'dedicated' as const, bCheckForLandscape: true, bCheckForObstructions: false },
        { shape, source: 'dedicated' as const, bCheckForLandscape: true, bCheckForObstructions: true },
        { shape, source: 'dedicated' as const, ignoreMask: 8 },
    ] };
    const settings = { 'foxhole.debug.structure.volume.footprint': true };
    const appearance = { destroyed: false, packaged: false };
    const labels = ['Landscape Only', 'Landscape + Obstruction Checks', 'Filtered Footprint - Mask 8'];
    const overlay = renderFoxholeStructureVolumeOverlays(asset, settings, appearance)[0];
    assert.ok(overlay?.kind === 'group');
    assert.deepEqual(overlay.children.map(box => box.kind === 'group' && box.children[1]?.kind === 'text' && box.children[1].text), labels);
    const { nodes, markers } = renderFoxholeSpatialStructureVolumeOverlays(asset, settings, appearance);
    assert.deepEqual(markers.map(marker => marker.label), labels);
    assert.equal(new Set(markers.map(marker => marker.color)).size, 3);
    assert.deepEqual(nodes.map(node => node.kind === 'line' && node.color), markers.map(marker => marker.color));
    assert.doesNotThrow(() => parseNixieExtensionRenderPlanV1({ schemaVersion: 1,
        root: { id: 'root', kind: 'group', children: [overlay] }, spatial: { contractVersion: 1, nodes, markers } }));
});

test('legacy copied footprints identify the helper while unknown checks remain unspecified', () => {
    const asset = { ...fixture, structureVolumes: normalizeFoxholeSceneV2StructureVolumes([
        { g: 'useArea', l: 'Use Area', x: 100, w: 100, d: 100 },
        { g: 'footprint', x: 100, w: 100, d: 100 },
        { g: 'footprint', x: 400, w: 100, d: 100 },
    ]), footprintPolygons: [
        { shape: [0, -1, 2, -1, 2, 1, 0, 1] },
        { shape: [3, -1, 5, -1, 5, 1, 3, 1] },
    ] };
    const { markers } = renderFoxholeSpatialStructureVolumeOverlays(asset,
        { 'foxhole.debug.structure.volume.footprint': true }, { destroyed: false, packaged: false });
    assert.deepEqual(markers.map(marker => marker.label), ['Use Area - Helper Volume', 'Footprint - Check Unspecified']);
});

test('stretching a spline moves endpoint helpers and authored center volumes with the span', () => {
    for (const key of ['fieldbridge', 'fieldpier', 'facilitypipe', 'facilitypipeoverhead', 'facilitypipeunderground', 'trenchconnectorbuildsite']) {
        const asset = assets[key]!;
        const settings = Object.fromEntries(asset.structureVolumes!.map(v => ['foxhole.debug.structure.volume.' + v.category, true]));
        const sample = (endX: number) => renderFoxholeSplineVolumeOverlays({
            foxholeKey: key, startX: 0, startY: 0, startZ: 0, endX, endY: 0, endZ: 0, startRotation: 0, endRotation: 0,
        } as FoxholeSceneV2SplineConnectorData, asset, settings, { destroyed: false, packaged: false }).spatial
            .filter(node => node.id.startsWith('structure-volume-'))
            .map(node => { assert.ok(node.kind === 'line'); return node.points[0]!; });
        const near = sample(400), far = sample(600);
        const shifts = far.map((x, i) => Math.round(x - near[i]!));
        // New extractions explicitly center the use area and blocker on the spline.
        const centerShift = asset.structureVolumes!.some(v => v.splineAnchor === 'center') ? 100 : 0;
        assert.deepEqual(shifts, key === 'fieldbridge' ? [0, 200, 0, 200, 0, 200, 0, 200]
            : key === 'fieldpier' ? [0, 200, 200, 200, 0, 200]
            : key === 'trenchconnectorbuildsite' ? [0, 200, centerShift, centerShift, 0] : [0, 200, 0, 200], key);
    }
});
