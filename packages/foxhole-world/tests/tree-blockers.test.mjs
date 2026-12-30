import test from 'node:test';
import assert from 'node:assert/strict';
import {treeBlockers,projectTreeShape,treePlacementShapes} from '../runtime/tree-blockers.mjs';
import {normalizeWorldModelLayers} from '../authoring/world-model-layers.mjs';

function check(name,ground){
 const matrix=[1,0,0,0,0,1,0,0,0,0,1,0,3,90,5,1];
 const data=normalizeWorldModelLayers({prototypes:[{name,path:'War/Content/Meshes/Environment/Foliage/'+name+'.'+name,category:'vegetation',placements:[{matrix}]}]});
 return treeBlockers(data,{x:100,y:200,scale:32},ground);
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
test('decorative cover and mixed collision profiles never blocks even with native physics shapes',()=>{
 for(const name of ['FlowersRed03','GrassSouthBlades01','TallGrass','GroundCover03','AspenTreeBush03'])
  assert.equal(check(name)(box(196,40,100)),false,name);
});

import profiles from '../runtime/tree-collision.json' with {type:'json'};
const slab=(polygon,min,max)=>Object.assign(polygon,{placementHeightMetres:{min,max}});
test('native basis maps X, Z and negative Y under rotation and scale',()=>{
 const matrix=[0,0,2,0,0,3,0,0,-4,0,0,0,3,90,5,1],frame={x:100,y:200,scale:32};
 const {a,b,radius}=projectTreeShape({type:'capsule',a:[100,50,0],b:[0,0,200],radius:25},matrix,frame);
 assert.deepEqual(a,[260,-24,2880]);
 assert.deepEqual(b,[196,40,3072]);
 assert.equal(radius,16);
});
test('absolute placement heights override terrain for both convex stumps and trunks',()=>{
 for(const name of ['TreeTrunk01','Fir01']){
  let terrain=90;
  const blocks=check(name,()=>terrain*32);
  const footprint=box(196,40,12);
  assert.ok(blocks(footprint));
  terrain=120;
  assert.equal(blocks(footprint),false);
  assert.ok(blocks(slab(footprint,90,90.5)));
  assert.equal(blocks(slab(footprint,0,2)),false);
  assert.equal(blocks(slab(footprint,91,92)),name==='Fir01');
 }
});
test('a tilted trunk intersects only the footprint at the requested elevation',()=>{
 const path='War/Content/Meshes/Environment/Foliage/Fir01';
 const matrix=[1,0,0,0,0,.8,.6,0,0,-.6,.8,0,0,0,0,1];
 const data={prototypes:[{category:'trees',path,placements:[{matrix}]}]};
 const blocks=treeBlockers(data,{x:0,y:0,scale:1});
 assert.equal(blocks(box(0,-4,.2)),false);
 assert.ok(blocks(slab(box(0,-4,.2),5,6)));
 assert.equal(blocks(slab(box(0,0,.2),5,6)),false);
});
test('generated foliage profiles include native blockers regardless of their render layer',()=>{
 for(const [path,shapes] of Object.entries(profiles)){
  const matrix=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
  const data=normalizeWorldModelLayers({prototypes:[{category:'vegetation',path,placements:[{matrix}]}]});
  const frame={x:0,y:0,scale:1};
  assert.equal([...treePlacementShapes(data,frame)].length,shapes.length,path);
  const blocks=treeBlockers(data,frame);
  assert.ok(blocks(slab(box(0,0,200),-200,200)),path);
  assert.equal(blocks(slab(box(0,0,200),300,400)),false,path);
 }
});
test('blocking bushes keep their visual layer while sharing collision projection',()=>{
 for(const [name,layer] of [['AspenTreeBush01','vegetation'],['PoplarTreeBush02','trees']]){
  const path='War/Content/Meshes/Environment/Foliage/'+name;
  assert.equal(normalizeWorldModelLayers({prototypes:[{path,category:'vegetation'}]}).prototypes[0].category,layer);
  assert.ok(check(name)(box(196,40,100)));
 }
});
