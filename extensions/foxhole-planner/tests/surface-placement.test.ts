import assert from 'node:assert/strict';
import test from 'node:test';
import { readFoxholeGeneratedModel } from './generated-models.ts';
import type { NixieComponentEntitySnapshotV1 as Entity } from '@nixiejs/extension-sdk/scene-v2';
import assets from '../src/scene-v2-assets-node.ts';
import { bindFoxholeModelLayerNodes } from '../src/model-layer-nodes.ts';
import type { FoxholeModelLayerMetadata } from '../src/model-layer-nodes.ts';
import { finalizeFoxholeSurfacePlacement, proposeFoxholeFoundationAlignment } from '../src/surface-placement.ts';
import { createFoxholeSceneV2SplineProductData } from '../src/scene-v2-connector-products.ts';
import { resolveFoxholeSpatialSplineAttachments } from '../src/scene-v2-spatial-attachments.ts';
import { createFoxholeSpatialProjection } from '../src/scene-v2-spatial-transforms.ts';
import { withFoxholeSceneV2TransformProposal } from '../src/scene-v2-core-transforms.ts';
import type { FoxholeSceneV2SplineConnectorData } from '../src/scene-v2-spline-connectors.ts';

const floor = assets.foundation012x2t1 as FoxholeModelLayerMetadata;
bindFoxholeModelLayerNodes(floor, readFoxholeGeneratedModel('foundation012x2t1'));
function entity(id: string, assetId: string, x = 0, elevation = 0, parentId?: string): Entity {
    return { entityId: id, revision: 0, components: [
        { ownerId: 'nixie.foxhole-planner', componentId: 'asset', version: 1, definitionAvailable: true, data: { assetId, catalogId: 'foxhole.structures' } },
        { ownerId: 'nixie.core', componentId: 'transform', version: 1, definitionAvailable: true, data: { x, y: 0, rotation: 0, scaleX: 1, scaleY: 1 } },
        { ownerId: 'nixie.core', componentId: 'spatial-transform', version: 1, definitionAvailable: true, data: { elevation, rotationX: 0, rotationY: 0, scaleZ: 1 } },
        { ownerId: 'nixie.core', componentId: 'hierarchy', version: 1, definitionAvailable: true, data: { ...(parentId ? { parentId } : {}), order: 0 } },
    ] };
}
const building = entity('building', 'facilitypowerdiesel');
function run(entities: Entity[], x = 0, interaction: 'placement' | 'planar-translation' | 'transform' = 'planar-translation', id = 'building') {
    return finalizeFoxholeSurfacePlacement({ contractVersion: 1, entityId: id, interaction,
        transform: { x, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }, context: { contractVersion: 1, entities } }).transform;
}
test('ground height uses the packed floor rather than raised borders or buried base', () => {
    assert.ok(Math.abs(floor.foundationSurfaceZ! - 12.8) < 0.01);
    const foundation = entity('floor', 'foundation012x2t1');
    const before = structuredClone([building, foundation]);
    assert.equal(run([building, foundation], 0, 'placement').elevation, floor.foundationSurfaceZ);
    assert.equal(run([building, foundation]).elevation, floor.foundationSurfaceZ);
    assert.equal(run([building, foundation], 1000).elevation, 0);
    assert.deepEqual([building, foundation], before);
});
test('highest overlapping foundation surface includes elevation and scale', () => {
    const low = entity('low', 'foundation012x2t1', 0, 32);
    const high = entity('high', 'foundation012x2t1', 0, 80);
    high.components[2]!.data.scaleZ = 2;
    assert.equal(run([building, low, high]).elevation, 80 + floor.foundationSurfaceZ! * 2);
});
test('surface queries respect rotated, translated parents and convert back to local height', () => {
    const parent = entity('layer', '', 500, 100);
    parent.components[1]!.data.rotation = Math.PI / 2;
    const nested = entity('building', 'facilitypowerdiesel', 0, 0, 'layer');
    const foundation = entity('floor', 'foundation012x2t1', 500, 128);
    assert.ok(Math.abs(run([nested, parent, foundation]).elevation! - (28 + floor.foundationSurfaceZ!)) < 1e-8);
});
test('explicit height edits, foundations and connector moves do not auto-ground', () => {
    const foundation = entity('floor', 'foundation012x2t1');
    assert.equal(run([building, foundation], 0, 'transform').elevation, undefined);
    assert.equal(run([foundation], 0, 'placement', 'floor').elevation, undefined);
    const pipe = entity('building', 'facilitypipe');
    assert.equal(run([pipe, foundation]).elevation, undefined);
});

test('placement lifts a free rail supported by one level deck and preserves unsupported or bound spans', () => {
    const rail = entity('rail', 'smallrailtracksplinefoundation');
    const spline = createFoxholeSceneV2SplineProductData('smallrailtracksplinefoundation', assets.smallrailtracksplinefoundation!.connector!);
    Object.assign(spline, { endX: 48, endY: 0 });
    rail.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'spline-connector', version: 1, definitionAvailable: true, data: spline });
    const deck = entity('floor', 'foundation012x2t1', 0, 16);
    const request = { contractVersion: 1 as const, entityId: 'rail', interaction: 'placement' as const,
        transform: { x: -24, y: 0, rotation: 0, scaleX: 1, scaleY: 1 }, context: { contractVersion: 1 as const, entities: [rail, deck] } };
    assert.equal(finalizeFoxholeSurfacePlacement(request).transform.elevation, 16 + floor.foundationSurfaceZ!);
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
    assert.equal(result.transform.elevation, floor.foundationSurfaceZ);
    const placed = withFoxholeSceneV2TransformProposal(rail, { ...transform, ...result.transform }, result.transform.elevation);
    const entities = [placed, anchor, deck];
    const projection = createFoxholeSpatialProjection(entities);
    const geometry = resolveFoxholeSpatialSplineAttachments(placed, spline as unknown as FoxholeSceneV2SplineConnectorData,
        { ...context, entities }, assets, projection);
    assert.equal(geometry.endpointBindings.start?.entityId, anchor.entityId);
    assert.equal(projection.toWorld(placed, [geometry.startX, geometry.startY, geometry.startZ])[2],
        projection.toWorld(anchor, geometry.endpointBindings.start!.point)[2]);
    assert.equal(projection.toWorld(placed, [geometry.endX, geometry.endY, geometry.endZ])[2], floor.foundationSurfaceZ);
    assert.equal(finalizeFoxholeSurfacePlacement({ ...request, transform: { ...transform, x: -500 } }).transform.elevation, undefined);
});

test('visible terrain replaces zero ground, retains negative elevation, and higher foundations win',()=>{
 const request={contractVersion:1 as const,entityId:building.entityId,interaction:'planar-translation' as const,transform:{x:0,y:0,rotation:0,scaleX:1,scaleY:1},context:{contractVersion:1 as const,entities:[building]}};
 assert.equal(finalizeFoxholeSurfacePlacement({...request,groundElevation:160}).transform.elevation,160);
 assert.equal(finalizeFoxholeSurfacePlacement({...request,groundElevation:-64}).transform.elevation,-64);
 assert.equal(finalizeFoxholeSurfacePlacement({...request,groundElevation:-64,context:{contractVersion:1,entities:[building,entity('floor','foundation012x2t1')]}}).transform.elevation,floor.foundationSurfaceZ);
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
 assert.ok(Math.abs(result.transform.elevation!-(128+floor.foundationSurfaceZ!-20))<1e-6);
});

function align(subject: Entity, ...context: Entity[]) {
    return proposeFoxholeFoundationAlignment({ contractVersion: 1, entityId: subject.entityId,
        transform: { x: Number(subject.components[1]!.data.x), y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
        context: { contractVersion: 1, entities: [subject, ...context] } }).transform;
}

test('explicit foundation alignment picks the closest overlapping floor with a lower-floor tie break', () => {
    const height = floor.foundationSurfaceZ!;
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
    assert.ok(Math.abs(result.elevation! - (floor.foundationSurfaceZ! / Math.cos(0.2) - 16 * Math.tan(0.2))) < 1e-8);
    foundation.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'appearance', version: 1,
        definitionAvailable: true, data: { blueprint: true } });
    assert.equal(align(subject, foundation).elevation, undefined);
});
