import test from 'node:test';
import assert from 'node:assert/strict';
import {treeBlockers} from '../runtime/tree-blockers.mjs';
import {normalizeWorldModelLayers} from '../authoring/world-model-layers.mjs';

function check(name){
 const matrix=[1,0,0,0,0,1,0,0,0,0,1,0,3,90,5,1];
 const data=normalizeWorldModelLayers({prototypes:[{name,path:'War/Content/Meshes/Environment/Foliage/'+name+'.'+name,category:'vegetation',placements:[{matrix}]}]});
 return treeBlockers(data,{x:100,y:200,scale:32});
}
const box=(x,y,d)=>[{x:x-d,y:y-d},{x:x+d,y:y-d},{x:x+d,y:y+d},{x:x-d,y:y+d}];
test('placed trees and stumps intersect in board space independently of visible detail',()=>{
 for(const name of ['TreeTrunk01','TreeTrunk02','Fir01','Fir02','BirchSilver_1']){
  const blocks=check(name);
  assert.equal(blocks(box(196,40,20)),true,name);
  assert.equal(blocks(box(196,360,20)),false,name);
 }
 assert.ok(check('TreeTrunk01')(box(204,40,2)));
 assert.ok(!check('Fir01')(box(228,40,5)));
});
test('cover never blocks even with native physics shapes',()=>{
 for(const name of ['FlowersRed03','GrassSouthBlades01','TallGrass','GroundCover03','AspenTreeBush01'])
  assert.equal(check(name)(box(196,40,100)),false,name);
});
