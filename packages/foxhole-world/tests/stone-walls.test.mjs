import test from 'node:test';
import assert from 'node:assert/strict';
import {applyStoneWallOverrides} from '../runtime/stone-walls.mjs';

test("King's Cage H8k8 respects individually turned pillars and their attached wall segments",()=>{
 const actor='CoverFullStoneWall2ad2_6';
 const part=(name,x,y)=>({name:'CoverFullStoneWall2ad_C/'+name,localMatrix:[1,0,0,0,0,1,0,0,0,0,1,0,x,y,0,1],
    placements:[{actor},{actor:'unmodified'}]});
 const wall=part('StaticMesh9',30.3,0),pillar=part('StaticMesh7',25.5,0.5);
 const data={region:'kingscage',prototypes:[wall,pillar]};
 applyStoneWallOverrides(data);
 assert.ok(pillar.placements[0].componentMatrix[2]>0.27);
 assert.ok(wall.placements[0].componentMatrix[14]>1.2);
 assert.equal(wall.placements[1].componentMatrix,undefined);
 assert.equal(wall.localMatrix[14],0);
});
