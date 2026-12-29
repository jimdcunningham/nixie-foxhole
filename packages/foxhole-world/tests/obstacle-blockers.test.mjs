import test from 'node:test';
import assert from 'node:assert/strict';
import {obstacleBlockers,roadMeshBlockers} from '../runtime/obstacle-blockers.mjs';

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
test('a delayed hull uses its indexed pose and still respects live actor visibility',()=>{
 const wall=mesh('Towns/Walls/CoverFullStoneWall2');
 const pose=matrix.slice(),view={...frame};
 wall.placements[0].matrix=pose;
 let visible=false;
 const blocked=obstacleBlockers({prototypes:[wall]},view,()=>visible);
 assert.equal(blocked(box(2,0)),false);
 pose[12]=75;
 view.y=30;
 visible=true;
 assert.equal(blocked(box(2,0)),true);
 assert.equal(blocked(box(77,30)),false);
 visible=false;
 assert.equal(blocked(box(2,0)),false);
 visible=true;
 assert.equal(blocked(box(2,0)),true);
});

test('a diagonal wall is narrower than its bounds and a collapsed hull never blocks',()=>{
 const wall=mesh('Towns/Walls/CoverFullStoneWall2');
 wall.placements[0].matrix=[1,0,-1,0,0,1,0,0,1,0,1,0,0,0,0,1];
 const diagonal=obstacleBlockers({prototypes:[wall]},frame);
 assert.equal(diagonal(box(2,2)),true);
 assert.equal(diagonal(box(2,-2)),false);
 wall.placements[0].matrix=[1,0,-1,0,0,1,0,0,0,0,0,0,0,0,0,1];
 const collapsed=obstacleBlockers({prototypes:[wall]},frame);
 assert.equal(collapsed(box(2,2)),false);
 assert.equal(collapsed(box(2,2)),false);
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

test('road shoulders catch first rotated corner contact and preserve crossing exceptions',()=>{
 const groups=new Map([['edge',{p:[-10,0,-2,10,0,-2,10,0,2,-10,0,2],ix:[0,1,2,0,2,3]}]]);
 for(const chunks of [[{groups}],[{groups:[...groups]}]]){
  const hit=roadMeshBlockers(chunks,frame);
  const trench=box(0,3.1).map(({x,y})=>({x:x*40,y:3.1+(y-3.1)*10}));
  assert.equal(hit(trench,'TrenchT1'),false);
  assert.ok(hit(trench.map(({x,y})=>({x,y:y+x*.1})),'TrenchT1'));
  assert.ok(hit(box(0,2.1),'FortT1'));
  assert.ok(hit(box(0,0),'FortT1'));
  assert.equal(hit(box(0,0),'GateT2'),false);
  assert.equal(hit(box(0,0),'TrenchConnectorT3'),false);
  assert.equal(hit(box(0,0),'TrenchConnectorBuildSite'),false);
 }
});
test('road index respects board transform and leaves triangle gaps open',()=>{
 const groups=[['edge',{p:[0,0,0,8,0,0,0,0,8],ix:[0,1,2]}]];
 const hit=roadMeshBlockers([{groups}],{x:100,y:200,scale:10});
 assert.ok(hit(box(110,190)));
 assert.equal(hit(box(170,130)),false);
 assert.equal(hit(box(110,210)),false);
});

test('road overlay samples the sloped road crown in scene coordinates',()=>{
 const groups=new Map([['road',{p:[0,1,0,2,3,0,0,2,-2],ix:[0,1,2]}]]);
 const hit=roadMeshBlockers([{groups}],{x:100,y:200,scale:10});
 assert.equal(hit.elevation(105,205),17.5);
 assert.equal(hit.elevation(120,200),30);
 assert.equal(hit.elevation(118,218),null);
});
