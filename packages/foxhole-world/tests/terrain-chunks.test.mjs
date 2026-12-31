import test from 'node:test';
import assert from 'node:assert/strict';
import {Geometry3D} from '@pixi/3d';
import {createTerrainGeometryBudget} from '../runtime/terrain-geometry-budget.mjs';
import {createChunkedTerrainLod,partitionTerrain,nativeTerrainPlanes,terrainBoundsVisible,terrainLodAllocation} from '../runtime/terrain-chunks.mjs';
import {buildTerrainLod} from '../runtime/terrain-geometry-lod.mjs';
const tick=()=>new Promise(r=>setTimeout(r,1));
async function drain(manager){for(let i=0;i<500&&manager.stats.pending;i++)await tick();assert.equal(manager.stats.pending,false);}
function fixture(){const size=8,source=new Float32Array(size*size*3*2);for(let c=0;c<2;c++)for(let z=0;z<size;z++)for(let x=0;x<size;x++)source.set([c*512+x,x*.2+z,-4+z],(c*size*size+z*size+x)*3);return {source,meta:{min:[0,0,-4],max:[519,10,3],components:[{name:'near',size,offset:0},{name:'far',size,offset:size*size}]}};}
const halfSpace=new Float32Array([1,0,0,10000,-1,0,0,100,0,1,0,10000,0,-1,0,10000,0,0,1,10000,0,0,-1,10000]);

test('resident WebGPU terrain reuses 16-bit grids and draws the exact original triangles across offsets',async()=>{
 const size=64,count=19,points=size*size,perGrid=6*(size-1)**2;
 const source=new Float32Array(points*count*3),components=[];
 for(let i=0;i<count;i++){
  components.push({size,offset:points*i});
  for(let j=0;j<points;j++)source.set([i*100+j%size,Math.sin(j),Math.floor(j/size)],(i*points+j)*3);
 }
 const meta={components,min:[0,-1,0],max:[1900,1,63]};
 const c=harness({meta,source,adaptive:false,renderer:{gpu:{}},create:mesh=>mesh});
 const mesh=await c.manager.initialize(),full=await buildTerrainLod(meta,source,1);
 assert.ok(mesh.indices instanceof Uint16Array);assert.equal(mesh.indices.length,16*perGrid);
 assert.deepEqual(mesh.positions,full.positions);assert.deepEqual(mesh.normals,full.normals);
 function verify(planes,first,end){
  const draws=c.manager.getDraws(planes);let offset=first*perGrid;
  for(const range of draws){
   assert.equal(range.geometry,mesh);assert.equal(range.start,0);assert.ok(range.size<=mesh.indices.length);
   for(let i=0;i<range.size;i++)assert.equal(mesh.indices[i]+range.baseVertex,full.indices[offset++]);
  }
  assert.equal(offset,end*perGrid);assert.equal(c.manager.stats.visibleChunks,end-first);
  assert.equal(c.manager.stats.triangles,(end-first)*perGrid/3);return draws.length;
 }
 assert.equal(verify(null,0,19),2);
 const clip=halfSpace.slice();clip[3]=-300;clip[7]=1800;
 assert.equal(verify(clip,3,19),1);
 clip[3]=-9999;assert.equal(verify(clip,0,0),0);
 c.manager.frustumCulling=false;assert.equal(verify(clip,0,19),2);
 c.manager.destroy();assert.equal(c.released.length,1);assert.deepEqual(c.manager.getDraws(null),[]);
});

test('resident ranges preserve source draw order and warped bounds on WebGL and mixed-size landscapes',async()=>{
 const components=[{size:2,offset:9},{size:3,offset:0},{size:2,offset:13},{size:2,offset:17}];
 const source=new Float32Array(21*3);
 for(let i=0;i<21;i++)source[i*3]=i<9||i>=17?500:0;
 source[18*3]=100; // Only this vertex of the last component touches the frustum.
 const meta={components,min:[0,0,0],max:[500,0,0]};
 for(const renderer of [{gl:{}},{gpu:{}}]){
  const c=harness({meta,source,adaptive:false,renderer,create:mesh=>mesh});
  const mesh=await c.manager.initialize();assert.ok(mesh.indices instanceof Uint32Array);
  const draws=c.manager.getDraws(halfSpace);
  assert.deepEqual(draws.map(({start,size,baseVertex})=>[start,size,baseVertex]),[[0,6,0],[30,12,0]]);
  assert.ok(draws.every(draw=>draw.geometry===mesh));assert.equal(c.manager.stats.visibleChunks,3);
  assert.deepEqual(c.manager.getDraws(),[mesh]);c.manager.destroy();
 }
});

test('wireframe terrain keeps the complete original index buffer for edge generation',async()=>{
 const c=harness({adaptive:false,indexedDraws:false,renderer:{gpu:{}},create:mesh=>mesh});
 const mesh=await c.manager.initialize();
 assert.ok(mesh.indices instanceof Uint32Array);assert.equal(mesh.indices.length,mesh.triangles*3);
 assert.deepEqual(c.manager.getDraws(halfSpace),[mesh]);c.manager.destroy();
});
function harness(options={}){let time=0;const released=[],viewsReleased=[],applied=[],{meta,source}=fixture();const manager=createChunkedTerrainLod({meta,source,create:mesh=>({mesh}),createView:(base,indices)=>({base,indices}),release:g=>released.push(g),releaseView:g=>viewsReleased.push(g),apply:g=>applied.push(g),now:()=>time,...options});return {manager,released,viewsReleased,applied,setTime:t=>time=t,near:{position:[0,3,0],height:800,fov:45,planes:halfSpace},far:{position:[0,100000,0],height:800,fov:45}};}

test('partition preserves every source component, tight transformed bounds, and coarse index ranges',async()=>{const {meta,source}=fixture();source[5]=-30;const chunks=await partitionTerrain(meta,source);assert.equal(chunks.length,2);assert.equal(chunks.flatMap(c=>c.components).length,2);assert.equal(chunks[0].bounds.min[2],-30);assert.equal(chunks[1].indexStart,chunks[0].indexCount);assert.equal(chunks.reduce((n,c)=>n+c.indexCount,0),(await buildTerrainLod(meta,source,32)).indices.length);});
test('allocation reservations exactly match built coarse and fine typed buffers',async()=>{const {meta,source}=fixture();for(const step of [1,2,4,8,16,32]){const mesh=await buildTerrainLod(meta,source,step),size=terrainLodAllocation(meta.components,step);assert.equal(size.bytes,mesh.bytes);assert.equal(size.triangles,mesh.triangles);}});
test('frustum checks are conservative at boundaries, and native frame conversion matches world coordinates',()=>{const bounds={min:[0,-5,-4],max:[7,10,3]};assert.equal(terrainBoundsVisible(bounds,halfSpace),true);assert.equal(terrainBoundsVisible({min:[101,0,0],max:[105,1,1]},halfSpace),false);assert.equal(terrainBoundsVisible({min:[100,0,0],max:[105,1,1]},halfSpace),true);const frame=[100,200,32,0],planes=nativeTerrainPlanes(halfSpace,frame);for(let i=0;i<24;i+=4){const p=[4,7,-2],world=[p[0]*32+100,p[2]*32+200,p[1]*32];const a=planes[i]*p[0]+planes[i+1]*p[1]+planes[i+2]*p[2]+planes[i+3],b=halfSpace[i]*world[0]+halfSpace[i+1]*world[1]+halfSpace[i+2]*world[2]+halfSpace[i+3];assert.equal(a,b);}assert.equal(nativeTerrainPlanes([NaN]),null);assert.equal(terrainBoundsVisible(bounds,null),true);});
test('all-coarse overview stays one draw and partial views skip off-screen chunks',async()=>{const c=harness();await c.manager.initialize();assert.equal(c.manager.getDraws().length,1);assert.equal(c.manager.stats.chunks,2);const draws=c.manager.getDraws(halfSpace);assert.equal(draws.length,1);assert.notEqual(draws[0],c.applied[0]);assert.equal(c.manager.stats.visibleChunks,1);assert.equal(draws[0].indices.length,c.manager.stats.triangles*3);c.manager.destroy();assert.equal(c.viewsReleased.length,2);});
test('only visible chunks refine, then off-screen detail releases while coarse relief stays resident',async()=>{const c=harness();await c.manager.initialize();c.manager.update(c.near);c.setTime(250);c.manager.update(c.near);await drain(c.manager);assert.equal(c.manager.stats.detailChunks,1);const draws=c.manager.getDraws(halfSpace);assert.equal(draws[0].mesh.step,1);assert.equal(draws[0].mesh.positions[0],0);c.setTime(500);c.manager.update(c.far);c.setTime(1400);c.manager.update(c.far);await drain(c.manager);assert.equal(c.manager.stats.detailChunks,0);assert.equal(c.manager.getDraws().length,1);assert.equal(c.released.length,1);c.manager.destroy();});
test('retirement cancels queued detail, removes shared views, and returns all budget reservations',async()=>{let resume;const waiting=new Promise(r=>resume=r),budget=createTerrainGeometryBudget(1000000),c=harness({budget,build:async(meta,source,step,options)=>{if(step===1)await waiting;return buildTerrainLod(meta,source,step,options);}});await c.manager.initialize();c.manager.update(c.near);c.setTime(250);c.manager.update(c.near);await tick();assert.ok(budget.stats.pendingBytes>0);c.manager.destroy();resume();await drain(c.manager);assert.equal(c.applied.length,1);assert.equal(c.viewsReleased.length,2);assert.equal(budget.stats.totalBytes,0);});
test('detail budget accounts for in-flight work and evicts distant allocations before nearer ones',()=>{const budget=createTerrainGeometryBudget(100),dropBase=budget.retainBase(20),evicted=[];let far;far=budget.reserve(40,.1,()=>{evicted.push('far');far.release();});far.commit();const near=budget.reserve(40,1,()=>evicted.push('near'));assert.equal(budget.stats.pendingBytes,40);assert.equal(budget.stats.totalBytes,100);near.commit();const nearer=budget.reserve(40,2,()=>{});assert.ok(nearer);assert.deepEqual(evicted,['far']);assert.equal(budget.stats.totalBytes,100);assert.equal(budget.reserve(1,.01,()=>{}),null);near.release();nearer.release();dropBase();assert.equal(budget.stats.totalBytes,0);});
test('required coarse terrain can exceed a tiny budget without dropping regions, while finer allocations stop',()=>{const budget=createTerrainGeometryBudget(10),drop=budget.retainBase(20);assert.equal(budget.stats.coarseOverBudget,true);assert.equal(budget.reserve(1,1,()=>{}),null);drop();assert.equal(budget.stats.totalBytes,0);});
test('a saturated chunk budget falls back to coarser detail without holes or exceeding the limit',async()=>{const budget=createTerrainGeometryBudget(4000),c=harness({budget});await c.manager.initialize();c.manager.update(c.near);c.setTime(250);c.manager.update(c.near);await drain(c.manager);assert.ok(budget.stats.totalBytes<=4000);assert.ok(c.manager.getDraws(halfSpace).length);assert.ok(c.manager.stats.step>1);c.manager.destroy();assert.equal(budget.stats.totalBytes,0);});
test('coarse chunk views share vertex buffers and destroying a view preserves its neighbors',async()=>{const {meta,source}=fixture(),mesh=await buildTerrainLod(meta,source,32),base=new Geometry3D({...mesh,quantizeNormals:false}),view=new Geometry3D({attributes:base.attributes,indices:mesh.indices.subarray(0,30),bounds3D:base.bounds3D});assert.equal(base.attributes.aPosition.buffer,view.attributes.aPosition.buffer);view.indexBuffer.destroy();view.destroy(false);assert.equal(base.attributes.aPosition.buffer.destroyed,false);assert.equal(base.indexBuffer.destroyed,false);base.destroy(true);});

test('shared-region pressure evicts a farther chunk without removing either coarse region',async()=>{const budget=createTerrainGeometryBudget(6000),a=harness({budget}),b=harness({budget});await a.manager.initialize();await b.manager.initialize();const distant={...a.near,position:[0,20,0]};a.manager.update(distant);a.setTime(250);a.manager.update(distant);await drain(a.manager);assert.equal(a.manager.stats.detailChunks,1);b.manager.update(b.near);b.setTime(250);b.manager.update(b.near);await drain(b.manager);assert.equal(b.manager.stats.detailChunks,1);assert.equal(a.manager.stats.detailChunks,0);assert.equal(budget.stats.evictions,1);assert.ok(a.manager.getDraws(halfSpace).length);assert.ok(budget.stats.totalBytes<=6000);a.manager.destroy();b.manager.destroy();assert.equal(budget.stats.totalBytes,0);});

test('failed chunk builds keep coarse geometry and release pending allocations',async()=>{const budget=createTerrainGeometryBudget(1000000),c=harness({budget,build:(meta,source,step,options)=>step===1?Promise.reject(Error('fixture detail failure')):buildTerrainLod(meta,source,step,options)});await c.manager.initialize();const baseBytes=budget.stats.baseBytes;c.manager.update(c.near);c.setTime(250);c.manager.update(c.near);await drain(c.manager);assert.match(c.manager.stats.error,/fixture detail failure/);assert.equal(budget.stats.pendingBytes,0);assert.equal(budget.stats.totalBytes,baseBytes);assert.ok(c.manager.getDraws(halfSpace).length);c.manager.destroy();});

async function settleChunk(c,camera,time){
 c.setTime(time);c.manager.update(camera);
 c.setTime(time+900);c.manager.update(camera);
 await drain(c.manager);
 return c.manager.getDraws(halfSpace)[0];
}

test('reverse zoom reuses the previous detail mesh and releases both levels off-screen',async()=>{
 const budget=createTerrainGeometryBudget(100000),c=harness({budget});
 await c.manager.initialize();
 const mid={...c.near,orthographicHeight:2000};
 const fine=await settleChunk(c,c.near,100),coarse=await settleChunk(c,mid,1100);
 assert.equal(fine.mesh.step,1);assert.equal(coarse.mesh.step,4);
 assert.equal(c.manager.stats.cachedBytes,fine.mesh.bytes);
 assert.equal(c.manager.stats.bytes,budget.stats.totalBytes);
 assert.equal(await settleChunk(c,c.near,2100),fine);
 assert.equal(await settleChunk(c,mid,3100),coarse);
 assert.equal(c.manager.stats.cacheHits,2);
 assert.equal(c.released.length,0);
 await settleChunk(c,c.far,4100);
 assert.equal(c.manager.stats.cachedBytes,0);
 assert.equal(c.released.length,2);assert.equal(new Set(c.released).size,2);
 c.manager.destroy();assert.equal(c.released.length,3);assert.equal(budget.stats.totalBytes,0);
});

test('returning to culled WebGPU grids reuses exact buffers within the renderer budget',async()=>{
 const budget=createTerrainGeometryBudget(100000),c=harness({renderer:{gpu:{}},budget});
 const outside=halfSpace.slice();outside[7]=-1;
 const away={...c.near,planes:outside};
 await c.manager.initialize();
 const fine=await settleChunk(c,c.near,100);
 const bytes=fine.mesh.bytes,base=budget.stats.baseBytes;
 await settleChunk(c,away,1100);
 assert.equal(c.manager.stats.detailChunks,0);
 assert.equal(c.manager.stats.cachedBytes,bytes);
 assert.equal(budget.stats.parkedBytes,bytes);
 assert.equal(budget.stats.totalBytes,base+bytes);
 assert.deepEqual(c.manager.getDraws(outside),[]);
 assert.notEqual(c.manager.getDraws(halfSpace)[0],fine);
 c.setTime(3000);c.manager.update(c.near);
 assert.equal(c.manager.getDraws(halfSpace)[0],fine);
 assert.equal(c.manager.stats.cacheHits,1);
 assert.equal(c.manager.stats.pending,false);
 assert.equal(budget.stats.parkedBytes,0);
 await settleChunk(c,away,3100);
 const visible=budget.reserve(100000-base,0.001,()=>{});
 assert.ok(visible);
 assert.deepEqual(c.released,[fine]);
 assert.equal(budget.stats.parkedBytes,0);
 visible.release();
 assert.notEqual(await settleChunk(c,c.near,4100),fine);
 await settleChunk(c,away,5100);
 c.manager.destroy();assert.equal(budget.stats.totalBytes,0);assert.equal(budget.stats.parkedBytes,0);
});

test('culled terrain is bounded across regions and released when hidden',async()=>{
 const budget=createTerrainGeometryBudget(26000);
 const a=harness({renderer:{gpu:{}},budget}),b=harness({renderer:{gpu:{}},budget});
 const outside=halfSpace.slice();outside[7]=-1;
 for(const c of [a,b]){
  await c.manager.initialize();
  const fine=await settleChunk(c,c.near,100);
  await settleChunk(c,{...c.near,planes:outside},1100);
  assert.equal(budget.stats.parkedBytes,fine.mesh.bytes);
  assert.ok(budget.stats.parkedBytes<=budget.stats.limitBytes/8);
 }
 assert.equal(a.released.length,1);assert.equal(b.released.length,0);
 b.setTime(2500);b.manager.update(b.near,false);
 assert.equal(b.released.length,1);assert.equal(budget.stats.parkedBytes,0);
 a.manager.destroy();b.manager.destroy();assert.equal(budget.stats.totalBytes,0);
});

test('zoom cache yields to visible terrain before other detail under memory pressure',async()=>{
 const budget=createTerrainGeometryBudget(100000),c=harness({budget});
 await c.manager.initialize();
 const fine=await settleChunk(c,c.near,100);
 const active=await settleChunk(c,{...c.near,orthographicHeight:2000},1100);
 const allocation=budget.reserve(100000-budget.stats.totalBytes+1,.001,()=>{});
 assert.ok(allocation);assert.equal(budget.stats.evictions,1);
 assert.equal(c.manager.stats.cachedBytes,0);
 assert.equal(c.manager.getDraws(halfSpace)[0],active);
 assert.equal(c.released[0],fine);
 allocation.release();
 await settleChunk(c,c.near,2100);
 assert.equal(c.manager.stats.cacheHits,0);
 c.manager.destroy();assert.equal(c.released.length,4);assert.equal(budget.stats.totalBytes,0);
});

test('Topo keeps smoothed relief across the overview, then releases it when disabled',async()=>{
 const c=harness({contours:true});
 try{
  await c.manager.initialize();
  for(const time of [0,300,600,900]){
   c.setTime(time);c.manager.update(c.far,true,true);await drain(c.manager);
  }
  assert.equal(c.manager.stats.step,2);
  assert.equal(c.manager.stats.detailChunks,c.manager.stats.chunks);
  for(const t of [1200,2200]){c.setTime(t);c.manager.update(c.far,true,false);}
  assert.equal(c.manager.stats.detailChunks,0);
 }finally{c.manager.destroy();}
});
test('adaptive WebGPU chunks retain exact source indices across 16-bit template boundaries',async()=>{
 const size=64,count=19,points=size*size,components=[],source=new Float32Array(count*points*3);
 for(let i=0;i<count;i++){
  components.push({size,offset:i*points});
  for(let j=0;j<points;j++)source.set([i*10+j%size,0,Math.floor(j/size)],(i*points+j)*3);
 }
 const meta={components},budget=createTerrainGeometryBudget(),c=harness({meta,source,renderer:{gpu:{}},budget});
 await c.manager.initialize();
 const full=await buildTerrainLod(meta,source,1);
 await settleChunk(c,{...c.near,planes:null},100);
 const draws=c.manager.getDraws(null);
 assert.equal(draws.length,2);
 const mesh=draws[0].geometry.mesh;
 assert.ok(mesh.indices instanceof Uint16Array);
 assert.equal(mesh.bytes,terrainLodAllocation(components,1,false,true).bytes);
 assert.equal(budget.stats.detailBytes,mesh.bytes);
 assert.deepEqual(mesh.positions,full.positions);
 assert.deepEqual(mesh.normals,full.normals);
 function verify(ranges,offset,end){
  for(const {geometry,start,baseVertex,size} of ranges){
   assert.equal(geometry.mesh,mesh);
   for(let i=0;i<size;i++)assert.equal(mesh.indices[start+i]+baseVertex,full.indices[offset++]);
  }
  assert.equal(offset,end);
 }
 verify(draws,0,full.indices.length);
 const clip=halfSpace.slice();clip[3]=-205;clip[7]=300;
 verify(c.manager.getDraws(clip),15*6*(size-1)**2,full.indices.length);
 c.manager.frustumCulling=false;
 verify(c.manager.getDraws(clip),0,full.indices.length);
 c.manager.destroy();assert.equal(budget.stats.totalBytes,0);
});

test('adaptive index width includes skirt vertices and falls back when mixed grids overflow',async()=>{
 for(const sizes of [[256],[257,2],[64,32],[128,128,128,128],[256,256,256,256]]){
  let vertices=0;
  const components=sizes.map(size=>{const offset=vertices;vertices+=size*size;return {size,offset};});
  const source=new Float32Array(vertices*3);
  for(const step of [1,2]){
   const mesh=await buildTerrainLod({components},source,step,{compact:true});
   assert.equal(mesh.bytes,terrainLodAllocation(components,step,false,true).bytes);
   if(mesh.indices.length!==mesh.triangles*3)continue;
   assert.equal(mesh.indices instanceof Uint16Array,mesh.positions.length/3<=65536);
   const full=await buildTerrainLod({components},source,step);
   assert.deepEqual(Uint32Array.from(mesh.indices),full.indices);
  }
 }
});

test('adaptive chunks draw only intersecting grids, preserving source order and skirts',async()=>{
 const size=8,points=size*size,components=[],source=new Float32Array(4*points*3);
 // All four components share one chunk, but only three touch the half-space.
 for(const [i,x] of [0,170,50,100].entries()){
  components.push({size,offset:i*points});
  for(let j=0;j<points;j++)source.set([x+j%size,3,Math.floor(j/size)],(i*points+j)*3);
 }
 for(const step of [1,2,4]){
  const c=harness({meta:{components},source});
  await c.manager.initialize();
  await settleChunk(c,{...c.near,orthographicHeight:step*400},1);
  const full=c.manager.getDraws()[0];
  assert.equal(full.mesh.step,step);
  const perGrid=full.mesh.indices.length/4;
  const clipped=c.manager.getDraws(halfSpace);
  assert.equal(c.manager.stats.triangles,perGrid);
  assert.equal(c.manager.stats.visibleChunks,1);
  assert.equal(c.manager.stats.draws,2);
  assert.deepEqual(clipped.map(r=>[r.start,r.size,r.baseVertex]),[[0,perGrid,0],[2*perGrid,2*perGrid,0]]);
  assert.ok(clipped.every(r=>r.geometry===full));
  const below=halfSpace.slice();below[15]=0;
  assert.equal(c.manager.getDraws(below).length,step===1?0:2);
  if(step===1)assert.equal(c.manager.stats.visibleChunks,0);
  c.manager.frustumCulling=false;
  assert.deepEqual(c.manager.getDraws(halfSpace),[full]);
  assert.equal(c.manager.stats.triangles,full.mesh.triangles);
  c.manager.destroy();
 }
});

test('idle terrain draws expire on frustum mutation, refinement, eviction and culling changes',async()=>{
 const c=harness(),planes=halfSpace.slice();
 await c.manager.initialize();
 const initial=c.manager.getDraws(planes);
 assert.equal(c.manager.getDraws(planes.slice()),initial);
 const fine=await settleChunk(c,c.near,1);
 assert.notEqual(initial[0],fine);
 const refined=c.manager.getDraws(planes);
 assert.equal(refined[0],fine);
 assert.equal(c.manager.getDraws(planes),refined);
 planes[7]=-10;
 assert.deepEqual(c.manager.getDraws(planes),[]);
 c.manager.frustumCulling=false;
 assert.equal(c.manager.getDraws(planes).length,2);
 c.manager.frustumCulling=true;
 assert.deepEqual(c.manager.getDraws(planes),[]);
 planes[7]=100;
 assert.equal(c.manager.getDraws(planes)[0],fine);
 await settleChunk(c,c.far,1100);
 assert.equal(c.manager.getDraws(planes)[0],initial[0]);
 c.manager.destroy();
 assert.deepEqual(c.manager.getDraws(planes),[]);
});
