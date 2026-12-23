import test from 'node:test';
import assert from 'node:assert/strict';
import {chooseLod,createDistanceLod} from '../authoring/distance-lod.mjs';
const cover={distance:100,radius:.5,height:800,fov:45,category:'vegetation',cover:true};
test('nearby ground cover uses its pixel footprint rather than forcing full geometry',()=>{
 assert.equal(chooseLod(cover),2);
 assert.equal(chooseLod({...cover,radius:5}),0,'large close plants retain full geometry');
 assert.equal(chooseLod({...cover,radius:1}),1);
 assert.equal(chooseLod({...cover,cover:false}),0,'tree proximity policy stays unchanged');
});
test('cover selection respects orthographic scale and subpixel hysteresis',()=>{
 assert.equal(chooseLod({...cover,distance:10,orthographicHeight:100}),2);
 assert.equal(chooseLod({...cover,distance:10,orthographicHeight:10000}),-1);
 assert.equal(chooseLod({...cover,distance:10,orthographicHeight:10000,tinyCover:false}),2);
 const atPixels=pixels=>({...cover,radius:pixels*100/(2*(800/(2*Math.tan(Math.PI/8))))});
 assert.equal(chooseLod({...atPixels(.8),previous:2}),2);
 assert.equal(chooseLod({...atPixels(.8),previous:-1}),-1);
 assert.equal(chooseLod({...atPixels(42),previous:0}),0);
 assert.equal(chooseLod({...atPixels(42),previous:1}),1);
});

test('cells without native LOD candidates do not evaluate camera selection',()=>{
 const lod=createDistanceLod([],12345);let reads=0;
 const camera={get position(){reads++;return[100,100,100];},height:800,fov:45};
 for(let i=0;i<1000;i++)assert.equal(lod.update(camera),false);
 assert.equal(reads,0,'empty building/catalog controllers must not allocate or scan on every camera frame');
 assert.equal(lod.snapshot().selectedTriangles,12345);
 assert.equal(lod.snapshot().eligiblePlacements,0);
 lod.update({full:true});assert.equal(lod.snapshot().mode,'full');
});

test('resident LOD camera checks reuse scalar state on unchanged and moving frames',()=>{
 const record={center:[0,0,0],radius:1,category:'vegetation',cover:false,levels:[[],[],[]]};
 const lod=createDistanceLod([record],0),position=[0,0,200];let maps=0,copies=0;
 position.map=function(fn){maps++;return Array.prototype.map.call(this,fn);};
 position[Symbol.iterator]=function*(){copies++;yield this[0];yield this[1];yield this[2];};
 const camera={position,height:800,fov:45,now:0};
 for(let i=0;i<1000;i++){camera.now=i*6;position[0]=i*.3;lod.update(camera);}
 assert.equal(maps,0,'per-cell camera checks must not allocate mapped coordinate arrays');
 assert.equal(copies,0,'selection scans must not allocate saved camera arrays');
 assert.equal(lod.snapshot().eligiblePlacements,1);
});


function batchFixture(size=1,lodOnly=false){
 const store={stride:24,u32Data:new Uint32Array((size+1)*24),markDirtyRange(){}};
 return{size,lodOnly,visible:true,items:Array.from({length:size},(_,i)=>({_worldVisible:1,_storeIndex:i+1})),batch:{storeBuffer:store,_visibilityDirtyId:0}};
}
function nativeRecord(base,medium,distant){return{center:[0,0,0],radius:1,category:'vegetation',cover:false,levels:[base,medium,distant].map(batch=>[{batch,index:0,triangles:batch===base?100:10}])};}
test('fully hidden source LOD batches skip submission and return when the camera approaches',()=>{
 const base=batchFixture(),medium=batchFixture(1,true),distant=batchFixture(1,true),record=nativeRecord(base,medium,distant);
 const lod=createDistanceLod([record],100);
 lod.update({position:[0,0,2000],height:800,fov:45,now:0});
 assert.equal(record.level,2);assert.equal(base.visible,false,'zero-visible source batches must not keep dispatching cull/draw commands');
 assert.equal(medium.visible,false);assert.equal(distant.visible,true);
 lod.update({position:[0,0,10],height:800,fov:45,now:200});
 assert.equal(base.visible,true);assert.equal(distant.visible,false);
});
test('a source batch containing fixed non-LOD slots remains visible',()=>{
 const base=batchFixture(2),medium=batchFixture(1,true),distant=batchFixture(1,true);
 const lod=createDistanceLod([nativeRecord(base,medium,distant)],200);
 lod.update({position:[0,0,2000],height:800,fov:45,now:0});
 assert.equal(base.visible,true,'fixed source geometry must survive even when every LOD candidate switches away');
});

test('spatial LOD agrees with per-placement hysteresis through zooms, teleports and mode switches',()=>{
 let seed=289;
 const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/2**32);
 const forms=['vegetation','trees','rocks'];
 const records=Array.from({length:2500},(_,i)=>{
  const cx=Math.floor(random()*6)-3,cz=Math.floor(random()*6)-3;
  const category=forms[i%forms.length];
  return {category,cover:category==='vegetation'&&i%2===0,
   center:[cx*96+random()*80,random()*128,cz*96+random()*64],
   radius:random()*.5+1,tinyRadius:i%5?.4:undefined,levels:[batchFixture(),batchFixture(),batchFixture()].map((batch,index)=>[{batch,index:0,triangles:[61,31,8][index]}])};
 });
 const lod=createDistanceLod(records,records.length*61+7),expected=records.map(()=>0);
 for(let i=0;i<48;i++){
  const position=[random()*600-300,i%4===0?4000:random()*160,random()*600-300];
  const camera={position,height:600+Math.floor(random()*400),fov:32+i,orthographicHeight:i%3===0?5000*random():null,
   tinyCover:i%5!==0,full:i%11===0,force:true};
  let changed=0,triangles=7;
  const counts=[0,0,0,0];
  for(let j=0;j<records.length;j++){
   const r=records[j],distance=Math.hypot(...r.center.map((v,k)=>v-position[k]));
   const level=camera.full?0:chooseLod({...camera,distance,radius:r.radius,tinyRadius:r.tinyRadius,category:r.category,cover:r.cover,previous:expected[j]});
   if(level!==expected[j])changed++;
   if(level>=0)triangles+=r.triangles[level];
   counts[level+1]++;expected[j]=level;
  }
  assert.equal(lod.update(camera),changed>0);
  const report=lod.snapshot();
  assert.equal(report.selectedTriangles,triangles);
  assert.equal(report.changedPlacements,changed);
  assert.deepEqual([report.subpixelCover,report.full,report.medium,report.distant],counts);
  for(let j=0;j<records.length;j++){
   const r=records[j];assert.equal(r.level,expected[j]);
   for(let k=0;k<3;k++)assert.equal(r.levels[k][0].batch.visible,expected[j]===k);
  }
 }
});

test('packed selection survives release of its source, including split parts and fixed slots',()=>{
 const a=batchFixture(2),b=batchFixture(),c=batchFixture(),d=batchFixture();
 const records=[{center:[0,0,0],radius:1,category:'vegetation',cover:false,levels:[
  [{batch:a,index:1,triangles:100},{batch:b,index:0,triangles:30}],
  [{batch:c,index:0,triangles:20}],[{batch:d,index:0,triangles:7}],
 ]}];
 const lod=createDistanceLod(records,140,false);
 records[0].levels.length=0;
 records.length=0;
 const view={position:[0,0,3000],height:900,fov:45,force:true};
 lod.update(view);
 assert.equal(lod.snapshot().eligiblePlacements,1);
 assert.equal(lod.snapshot().selectedTriangles,17);
 assert.deepEqual([a.visible,b.visible,c.visible,d.visible],[true,false,false,true]);
 assert.deepEqual(a.items.map(item=>item._worldVisible),[1,0]);
 lod.update({...view,full:true});
 assert.equal(lod.snapshot().selectedTriangles,140);
 assert.deepEqual([a.visible,b.visible,c.visible,d.visible],[true,true,false,false]);
 assert.deepEqual(a.items.map(item=>item._worldVisible),[1,1]);
});

test('moving at overview skips stable cells and reactivates them at close range',()=>{
 const records=Array.from({length:200},(_,i)=>({category:'trees',cover:false,center:[i*10,0,0],radius:1,levels:[[],[],[]]}));
 const lod=createDistanceLod(records,0);
 const camera={position:[100,900,0],height:800,fov:45};
 lod.update(camera);
 lod.update({...camera,position:[200,900,0]});
 assert.equal(lod.snapshot().checkedPlacements,0);
 lod.update({...camera,position:[200,0,0]});
 assert.equal(records[20].level,0);
 assert.ok(lod.snapshot().checkedPlacements<records.length);
});

test('small cover visibility dimensions never lower the native detail level of visible tufts',()=>{
 const tuft={...cover,tinyRadius:.2,radius:1};
 assert.equal(chooseLod({...tuft,distance:900}),-1);
 assert.equal(chooseLod({...tuft,distance:900,tinyCover:false}),2);
 assert.equal(chooseLod({...tuft,distance:100}),1);
 assert.equal(chooseLod({...tuft,distance:2,orthographicHeight:10000}),2);
 assert.equal(chooseLod({...tuft,distance:900,cover:false}),2);
});

test('mixed grass cells retain visibility and medium-detail hysteresis when zooming',()=>{
 const records=[.10,.104].map(tinyRadius=>({...cover,center:[0,0,0],radius:1,tinyRadius,levels:[[],[],[]]}));
 const lod=createDistanceLod(records,0);
 function zoom(pixels){
  lod.update({position:[0,500,0],height:800,orthographicHeight:1600/pixels,force:true});
  return records.map(r=>r.level);
 }
 assert.deepEqual(zoom(24),[1,1]);
 assert.deepEqual(zoom(15),[1,1],'keep medium detail down to the lower transition');
 assert.deepEqual(zoom(13),[2,2]);
 assert.deepEqual(zoom(6.9),[-1,2],'only the smaller tuft crosses the hide threshold');
 assert.deepEqual(zoom(8),[-1,2],'mixed cells retain independent visibility history');
 assert.deepEqual(zoom(10),[2,2]);
 assert.deepEqual(zoom(17),[2,2]);
 assert.deepEqual(zoom(20),[1,1]);
});
