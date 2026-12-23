import test from 'node:test';
import assert from 'node:assert/strict';
import {obstacleBlockers} from '../runtime/obstacle-blockers.mjs';

const frame={x:0,y:0,scale:1};
const matrix=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
const box=(x,y,d=.1)=>[{x:x-d,y:y-d},{x:x+d,y:y-d},{x:x+d,y:y+d},{x:x-d,y:y+d}];
const mesh=path=>({path:'War/Content/Meshes/Environment/'+path+'.uasset',placements:[{matrix,actor:'wall'}]});
test('native wall segments follow individual instance angles, height and actor visibility',()=>{
 const wall=mesh('Towns/Walls/CoverFullStoneWall2');
 wall.placements.push({actor:'bend',matrix:[0,0,-1,0,0,1,0,0,1,0,0,0,4,0,0,1]});
 let visible=true,height=0;
 const blocked=obstacleBlockers({prototypes:[wall]},frame,actor=>actor==='wall'||visible,undefined,()=>height);
 assert.ok(blocked(box(2,0)));
 assert.ok(blocked(box(4,2)));
 assert.ok(!blocked(box(2,2)));
 assert.ok(blocked(box(2,0,5)));
 assert.ok(blocked([{x:1,y:-1},{x:1.1,y:-1},{x:1.1,y:1},{x:1,y:1}]));
 visible=false;assert.ok(!blocked(box(4,2)));
 height=9;assert.ok(!blocked(box(2,0)));
});
test('native rocks, catalog base footprints and houses block but decorative props do not',()=>{
 const catalog={category:'building',catalogBinding:{kind:'fixed',asset:'townbase1'},placements:[{matrix}]};
 const assets=new Map([['townbase1',{footprintPolygons:[{shape:[0,1,2,1,2,3,0,3]}]}]]);
 const check=p=>obstacleBlockers({prototypes:[p]},frame,undefined,assets);
 for(const category of ['structures','infrastructure','building']){
  assert.ok(check({...catalog,category})(box(1,2)));
 }
 assert.ok(!check({...catalog,catalogBinding:{kind:'field',asset:'townbase1'}})(box(1,2)));
assert.ok(!check(catalog)(box(1,-2)));
 assert.ok(check(mesh('Props/Rock01'))(box(0,0,2)));
 assert.ok(check(mesh('Houses/House02'))(box(0,0)));
 assert.ok(!check(mesh('Props/Barrel_01'))(box(0,0)));
});

test('compound walls follow the rotated actor and per-instance component override',()=>{
 const wall=mesh('Towns/Walls/CoverFullStoneWall2');
 wall.localMatrix=[...matrix.slice(0,12),17,0,0,1];
 wall.placements=[
  {matrix:[0,0,-1,0,0,1,0,0,1,0,0,0,4,0,0,1]},
  {matrix,componentMatrix:[...matrix.slice(0,12),30,0,0,1]},
 ];
 const blocked=obstacleBlockers({prototypes:[wall]},frame);
 assert.ok(blocked(box(4,19)));
 assert.ok(blocked(box(32,0)));
 assert.ok(!blocked(box(4,2)));
 assert.ok(!blocked(box(19,0)));
});

test('world road crossings respect gate exceptions without bypassing walls',()=>{
 const roadCurves=[{points:[[-4,0,0],[4,0,0],[4,0,10]]}];
 const blocked=obstacleBlockers({prototypes:[],roadCurves},frame);
 for(const point of [box(0,0),box(4,-4)]){
  assert.ok(blocked(point,'FortT1'));
  assert.ok(blocked(point,'TrenchT3'));
  for(const kind of ['GateT1','GateT2','GateT3','TrenchConnectorT2','FirePitT1','Signpost'])assert.ok(!blocked(point,kind));
 }
 assert.ok(!blocked(box(1,-4),'FortT1'));
 const wall=mesh('Towns/Walls/CoverFullStoneWall2');
 assert.ok(obstacleBlockers({prototypes:[wall],roadCurves},frame)(box(2,0),'GateT2'));
});
