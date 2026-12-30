import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNixieSpatialPlanV1 } from '@nixiejs/extension-sdk/scene-v2';
import type { NixieComponentInstanceV1 } from '@nixiejs/extension-sdk/scene-v2';
import assets from '../src/scene-v2-assets-node.ts';
import { structuralGroundCutouts } from '../src/scene-v2-ground-cutouts.ts';
import { renderSpatialTrench } from '../src/scene-v2-spatial-trench.ts';
import { renderFoxholeSceneV2Entity } from '../src/scene-v2-renderers.ts';
import { createFoxholeSceneV2AssetMetadata } from '../src/scene-v2-asset-metadata.ts';

test('adding spatial fill to a static asset preserves its native excavation',()=>{
    const asset=Object.values(assets).find(a=>a.model&&!a.model.structuralProfile&&a.landscapeHoles?.length)!;
    const profile={version:1 as const,layers:{},fills:[{id:'dirtback',componentTags:['SideBack'],nodeNames:['berm']}]};
    const before=structuralGroundCutouts(asset,new Set());
    assert.ok(before.length);
    assert.deepEqual(structuralGroundCutouts({...asset,model:{...asset.model!,structuralProfile:profile}},new Set()),before);
});

const landscapeHole = { category: 'landscapeHoleBox', x: 0, y: 0, z: 0, width: 300, length: 300, height: 100 };

const area = (cuts: ReturnType<typeof structuralGroundCutouts>) => cuts.reduce((sum, {polygon:p}) => sum + Math.abs(p.reduce((v,x,i) => i%2 ? v : v+x*p[(i+3)%p.length]!-p[(i+2)%p.length]!*p[i+1]!,0))/2,0);
test('ground openings use native floor shapes and occupied approaches without projection padding', () => {
    assert.equal(area(structuralGroundCutouts(assets.trencht1!,new Set())),320*96);
    assert.equal(area(structuralGroundCutouts(assets.fortt3!,new Set())),160*160);
    assert.equal(area(structuralGroundCutouts(assets.fortcornert1!,new Set())),160*160-96*96/2);
    assert.ok(Math.abs(area(structuralGroundCutouts(assets.fortcornert1!,new Set(['angle'])))-19200)<1e-6);
    for(const id of ['trenchintt1','trenchintt2','trenchintt3']) {
        assert.equal(area(structuralGroundCutouts(assets[id]!,new Set())),96*96);
        assert.equal(area(structuralGroundCutouts(assets[id]!,new Set(['front']))),96*96+32*96);
    }
    const tags=['front','frontright','right','backright','back','backleft','left','frontleft'];
    for(const id of ['trenchempt1','trenchempt2','trenchempt3'])for(let mask=0;mask<256;mask++) {
        const groundCutouts=structuralGroundCutouts(assets[id]!,new Set(tags.filter((_,i)=>mask&(1<<i))));
        assert.ok(groundCutouts.length>0);
        parseNixieSpatialPlanV1({contractVersion:1,supplementModel:true,nodes:[],groundCutouts});
    }
    assert.deepEqual(structuralGroundCutouts(assets.facilityrefineryoil!,new Set()),[]);
    const planarBunker = { ...assets.fortt3!, model: undefined, landscapeCullTriangles: undefined,
        landscapeHoles: [{ ...landscapeHole, shape: 'box' as const, rotation: 0 }] };
    assert.deepEqual(structuralGroundCutouts(planarBunker, new Set()), [{
        polygon: [-96, -96, 96, -96, 96, 96, -96, 96], minZ: -32, maxZ: 32,
    }]);
    assert.deepEqual(structuralGroundCutouts({ ...planarBunker, landscapeHoles: undefined }, new Set()), []);
});

test('destroyed bunkers clip to the authored landscape mesh while retaining the overlap depth', () => {
    // LOD0 triangles extracted by FoxWatch from the game PAK, in authored centimetres.
    const garrison = [[275, 275, 275, -275, -275, 275], [-275, 275, 275, -275, -275, -275]];
    const corner = [
        [-296.179931640625, -282.02008056640625, -296.1800842285156, 307.9799499511719, -30.680078506469727, 307.9800109863281],
        [-30.680078506469727, 307.9800109863281, 293.8199768066406, -22.419944763183594, -296.179931640625, -282.02008056640625],
        [293.820068359375, -282.01995849609375, -296.179931640625, -282.02008056640625, 293.8199768066406, -22.419944763183594],
    ];
    const manifest = createFoxholeSceneV2AssetMetadata({ assets: [
        { id: 'atgunait3destroyed', isDestroyed: true, landscapeCullTriangles: garrison },
        { id: 'fortcornerdestroyedt3', isDestroyed: true, landscapeCullTriangles: corner },
        { id: 'invalid-mask', landscapeCullTriangles: [...garrison, [0, 0, 1, 1, 2, 2]] },
    ].map(asset => ({ ...asset, sprite: { width: 128, height: 128 }, structureVolumes: [landscapeHole] })) });
    for (const [id, triangles] of [['atgunait3destroyed', garrison], ['fortcornerdestroyedt3', corner]] as const) {
        const groundCutouts = structuralGroundCutouts(manifest.assets[id]!, new Set());
        assert.deepEqual(parseNixieSpatialPlanV1({ contractVersion: 1, nodes: [], groundCutouts }).groundCutouts,
            triangles.map(triangle => ({ polygon: triangle.map(coordinate => coordinate * .32), minZ: -32, maxZ: 32 })));
    }
    assert.equal(area(structuralGroundCutouts(manifest.assets.atgunait3destroyed!, new Set())), 176 ** 2);
    assert.ok(area(structuralGroundCutouts(manifest.assets.fortcornerdestroyedt3!, new Set())) < 176 ** 2);
    assert.equal(area(structuralGroundCutouts(manifest.assets['invalid-mask']!, new Set())), 192 ** 2);
});
test('radar bunker interiors use the same ground opening as the Tier 3 bunker', () => {
    const expected = structuralGroundCutouts(assets.fortt3!, new Set());
    for (const id of ['fortradart1', 'fortradart2', 'fortradart3']) {
        const entity = { entityId: id, revision: 1, components: [{
            ownerId: 'nixie.foxhole-planner', componentId: 'asset', version: 1, definitionAvailable: true,
            data: { catalogId: 'foxhole.structures', assetId: id },
        }] };
        const plan = renderFoxholeSceneV2Entity(entity, {
            contractVersion: 1, entities: [entity], settings: { 'foxhole.structure.hideRoofs': true },
        });
        assert.ok(plan.spatial, id);
        assert.deepEqual(parseNixieSpatialPlanV1(plan.spatial).groundCutouts, expected, id);
    }
});

test('ground cutouts cross the actual structural renderer alongside visibility and model clipping', () => {
    for(const id of ['trencht1','trencht2','trencht3','trenchintt1','trenchempt3','fortt3','fortcornert1','fortbaset2']) {
        const entity={entityId:'preview',revision:1,components:[{ownerId:'nixie.foxhole-planner',componentId:'asset',version:1,definitionAvailable:true,data:{catalogId:'foxhole.structures',assetId:id}}]};
        const rendered=renderFoxholeSceneV2Entity(entity,{contractVersion:1,entities:[entity],settings:{'foxhole.structure.hideRoofs':true}});
        assert.ok(rendered.spatial?.groundCutouts?.length,id);
        parseNixieSpatialPlanV1(rendered.spatial);
    }
});

test('the terrain clipping overlay removes openings from both structures and trench connectors', () => {
    const components: Pick<NixieComponentInstanceV1, 'componentId' | 'data'>[] = [{ componentId: 'asset',
        data: { catalogId: 'foxhole.structures', assetId: 'fortt3' } }, {
        componentId: 'spline-connector', data: { foxholeKey: 'trenchconnectort1', startX: -100, startY: 0, startRotation: 0,
            endX: 100, endY: 0, endRotation: 0, minLength: 80, maxLength: 256, minRadius: 0, maxRadius: 0, minBuffer: 0, maxBuffer: 0, curveT: 1 },
    }];
    for (const component of components) {
        const entity = { entityId: 'preview', revision: 1, components: [{ ownerId: 'nixie.foxhole-planner',
            version: 1, definitionAvailable: true, ...component }] };
        const context = { contractVersion: 1 as const, entities: [entity] };
        const enabled = renderFoxholeSceneV2Entity(entity, context).spatial!;
        const disabled = renderFoxholeSceneV2Entity(entity, { ...context,
            settings: { 'nixie.foxhole-planner.debug.terrainClipping': false } }).spatial!;
        assert.ok(enabled.groundCutouts?.length, component.componentId);
        const { groundCutouts: _, ...expected } = enabled;
        assert.deepEqual(disabled, expected, component.componentId);
    }
});

test('connector excavations match the independently rotated native floor and remain when floors are hidden', () => {
    for(const id of ['trenchconnectort1','trenchconnectort2','trenchconnectort3'])for(const mask of [0,1,2,3]) {
        const entity={entityId:'preview',revision:1,components:[]};
        const data={foxholeKey:id,startX:-100,startY:0,startRotation:-.5,endX:100,endY:30,endRotation:.5,startZ:5,endZ:25,minLength:80,maxLength:256,minRadius:0,maxRadius:0,maxBuffer:0,curveT:1,blueprint:false,startAttachmentNodeId:mask&1?'a':undefined,endAttachmentNodeId:mask&2?'b':undefined};
        const plan=renderSpatialTrench(entity,data,assets[id]!)!;
        const floor=plan.nodes.find(n=>n.id==='trench-floor');
        assert.ok(floor?.kind==='model-path'); assert.deepEqual(plan.groundCutouts![0]!.polygon,floor.clipPolygons![0]);
        const hidden=renderSpatialTrench(entity,data,assets[id]!,{'foxhole.structure.hideFloors':true})!;
        assert.deepEqual(hidden.groundCutouts!.map(c=>c.polygon),plan.groundCutouts!.map(c=>c.polygon));
        parseNixieSpatialPlanV1(hidden);
    }
});
