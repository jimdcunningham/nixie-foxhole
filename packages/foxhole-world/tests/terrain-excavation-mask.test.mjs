import test from 'node:test';
import assert from 'node:assert/strict';
import {RenderPassBit,Material3D,Container3D,MaterialSystemGpu} from '@pixi/3d';
import {Texture,BindGroup} from 'pixi.js';
import {vegetationSlots} from '../authoring/vegetation-slots.mjs';
import {buildExcavationGrid,excavationGridContains,createTerrainExcavationMask} from '../authoring/terrain-excavation-mask.mjs';
import {packedWeatherSurfaceBit,packWeatherSurfacePixels} from '../authoring/weather-surface.mjs';
import {createRoadTransitions} from '../authoring/road-transitions.mjs';
import {compileNativeTerrainShader,nativeTerrainGlobalGroup} from '../authoring/native-terrain-bindings.mjs';
import {roadShoulderShader,RoadShoulderPass} from '../authoring/road-shoulders.mjs';
const prism=(x=0,z=0,min=-2,max=0)=>[min,max].flatMap(y=>[[x-2,y,z-2],[x+2,y,z-2],[x+2,y,z+2],[x-2,y,z+2]]);

test('excavation clears rising soil above grade, keeps the native footprint, and does not cut below an elevated floor',()=>{
 const data=buildExcavationGrid([prism()],100);
 assert.equal(excavationGridContains(data,[1,0.5,0]),true,'the old closed prism left this sloping soil in the bunker');
 assert.equal(excavationGridContains(data,[2.01,0.5,0]),false);
 assert.equal(excavationGridContains(data,[0,-2.1,0]),false);
 assert.equal(excavationGridContains(buildExcavationGrid([prism(0,0,3,5)],100),[0,0,0]),false);
});
test('float32 grid cells retain overlapping, rotated, tilted, negative-coordinate and moving openings',()=>{
 const tilted=prism(-200,-200).map(([x,y,z])=>[x+(y+2)*.2,y,z]);
 const data=buildExcavationGrid([tilted,prism(-198,-200)],100);
 assert.equal(excavationGridContains(data,[-200,1,-200]),true);
 assert.equal(excavationGridContains(data,[-197,1,-200]),true);
 assert.equal(excavationGridContains(data,[0,1,0]),false);
 const moved=buildExcavationGrid([prism(200,200)],100);
 assert.equal(excavationGridContains(moved,[-200,1,-200]),false);
 assert.equal(excavationGridContains(moved,[200,1,200]),true);
 assert.equal(excavationGridContains(buildExcavationGrid([],100),[200,1,200]),false);
});
test('bare terrain rejects a crowded cell before reading any excavation bounds',()=>{
 const volumes=Array.from({length:12},(_,i)=>prism(2.5+i%3,2.5+Math.floor(i/3)));
 const grid=buildExcavationGrid([...volumes,prism(28,28)],100);
 const header=(30*70+35)*4,start=grid[header]*4; // [0,32) on both axes
 assert.equal(grid[header+1],13);
 assert.equal(grid[header+2],0x8001,'only opposite corners need the reference loop');
 for(let i=0;i<13;i++)assert.equal(grid[start+i*4+1],i===12?0x8000:1);
});

test('subcell rejection preserves exact float32 bounds at inner, cell and region edges',()=>{
 const centers=[[-1118,-958],[-30,-26],[-6,-6],[6-1e-6,6+1e-6],[18,30],[30,30],[1118,958]];
 const volumes=centers.map(([x,z])=>prism(x,z));
 volumes.push(prism().map(([x,y,z])=>[x*18+z,y,z*9-x]));
 for(const openTop of [false,true]){
  const grid=buildExcavationGrid(volumes,100,new Map(),openTop);
  for(let cell=0;cell<70*60;cell++){
   const header=cell*4;
   for(let i=0;i<grid[header+1];i++){
    const reference=(grid[header]+i)*4,bounds=grid[reference]*4;
    const xs=[grid[bounds],grid[bounds+2]],zs=[grid[bounds+1],grid[bounds+3]];
    // Probe both edges and every 8m boundary inside this footprint.
    for(const pair of [xs,zs])for(let p=Math.ceil(pair[0]/8)*8;p<pair[1];p+=8)pair.push(p);
    for(const x of xs)for(const z of zs){
     const gx=Math.floor(Math.fround(x+1120)/8),gz=Math.floor(Math.fround(z+960)/8);
     if(Math.floor(gx/4)!==cell%70||Math.floor(gz/4)!==Math.floor(cell/70))continue;
     const bit=1<<((gz%4)*4+gx%4);
     assert.ok(grid[header+2]&bit,'cell contains candidate');
     assert.ok(grid[reference+1]&bit,'candidate reaches the subcell');
    }
   }
  }
 }
});

test('repeated group movement reuses one small data texture within the eight-slot road material limit',()=>{
 const mask=createTerrainExcavationMask(),material=new Material3D({extraBits:[packedWeatherSurfaceBit,mask.bit]});mask.bind(material);
 assert.equal(material._textures.length,8);
 const source=material.textures.groundExcavations.source,resource=source.resource;
 try{for(let frame=0;frame<100;frame++)mask.set(Array.from({length:30},(_,i)=>prism(-24+i%6*5+frame*.03,-264+Math.floor(i/6)*5)),100);
  assert.equal(material.textures.groundExcavations.source,source);assert.equal(source.resource,resource);assert.ok(mask.bytes<=262144);
  assert.equal(mask.set(Array.from({length:30},(_,i)=>prism(-24+i%6*5+99*.03,-264+Math.floor(i/6)*5)),100),false);
  mask.set([],100);assert.equal(excavationGridContains(new Float32Array(source.resource.buffer),[-24,0,-264]),false);
  assert.equal(source.format,'rgba8unorm');
 }finally{material.destroy();mask.destroy();}
 assert.equal(source.destroyed,true);
});

test('immutable excavation snapshots reuse stationary prisms while moved and removed volumes change the packed grid',t=>{
 const mask=createTerrainExcavationMask({stableVolumes:true});
 t.after(()=>mask.destroy());
 const stationary=prism(-200,-200),outside=prism(2000,2000),first=prism(200,200),moved=prism(205,200);
 for(const volumes of [[stationary,outside,first],[moved,stationary,outside],[moved],[]]){
  assert.equal(mask.set(volumes,100),true);
  const expected=buildExcavationGrid(volumes,100);
  const actual=new Float32Array(mask.source.resource.buffer);
  assert.deepEqual(actual.slice(0,expected.length),expected);
  assert.ok(actual.subarray(expected.length).every(value=>value===0));
  assert.equal(mask.set([...volumes],100),false);
 }
});

test('cached references use original bounds and repack identical bytes after insertions and removals',t=>{
 // The padded maximum is just below 1032. Rounding it to float32 before
 // computing coverage would incorrectly add the next 8m square.
 const edge=prism(1030-.00101,4),crossing=prism(-32.01,32),near=prism(1036,4);
 for(const openTop of [true,false]){
  const stable=createTerrainExcavationMask({openTop,stableVolumes:true}),fresh=createTerrainExcavationMask({openTop});
  t.after(()=>{stable.destroy();fresh.destroy();});
  for(const volumes of [[edge],[crossing,edge,near],[near,edge],[edge,crossing],[edge],[]]){
   stable.set(volumes,100);fresh.set(volumes,100);
   assert.deepEqual(stable.source.resource,fresh.source.resource);
   if(volumes.length===1)assert.equal(new Float32Array(stable.source.resource.buffer)[(30*70+67)*4+2],1);
  }
 }
});

test('large preview grids reuse storage and reject overflow before overwriting live cells',t=>{
 const mask=createTerrainExcavationMask({stableVolumes:true});
 t.after(()=>mask.destroy());
 const base=Array.from({length:2000},(_,i)=>prism(-150+i%50*6,-120+Math.floor(i/50)*6));
 mask.set([...base,prism(200,200)],100);
 const resource=mask.source.resource,grid=new Float32Array(resource.buffer);
 assert.equal(excavationGridContains(grid,[200,0,200]),true);
 const before=grid.slice();
 assert.throws(()=>mask.set(Array(20000).fill(base[0]),100),/storage budget/);
 assert.deepEqual(grid,before);
 mask.set([...base,prism(300,300)],100);
 assert.equal(mask.source.resource,resource);
 assert.equal(excavationGridContains(grid,[300,0,300]),true);
 assert.equal(excavationGridContains(grid,[200,0,200]),false);
 for(const [x,,z] of base.map(points=>points[0]))assert.equal(excavationGridContains(grid,[x+2,0,z+2]),true);
 mask.set([],100);
 assert.ok(grid.every(value=>value===0));
});

test('immutable water stencil snapshots keep closed depths when one triangle moves',t=>{
 const mask=createTerrainExcavationMask({openTop:false,stableVolumes:true});
 t.after(()=>mask.destroy());
 const stencil=x=>[-2,.1].flatMap(y=>[[x,y,0],[x+3,y,0],[x,y,3]]);
 const stationary=stencil(-200);
 for(const x of [200,205]){
  const volumes=[stationary,stencil(x)];
  mask.set(volumes,0);
  const expected=buildExcavationGrid(volumes,0,new Map(),false);
  const actual=new Float32Array(mask.source.resource.buffer);
  assert.deepEqual(actual.slice(0,expected.length),expected);
  assert.equal(excavationGridContains(actual,[-199,0,1]),true);
  assert.equal(excavationGridContains(actual,[x+1,0,1]),true);
  assert.equal(excavationGridContains(actual,[x+1,1,1]),false);
 }
});

test('weather packing retains every snow RGB and roughness byte without changing dimensions or mip sampling',()=>{
 const snow=new Uint8Array([32,64,128,255,17,79,113,255]),mask=new Uint8Array([1,77,3,255,9,199,8,255]);
 const packed=packWeatherSurfacePixels(snow,mask);
 assert.deepEqual(packed,new Uint8Array([32,64,128,77,17,79,113,199]));
 assert.deepEqual(snow,new Uint8Array([32,64,128,255,17,79,113,255]));
});

test('a real two-surface road transition retains both normal maps, weather and excavation within eight slots',async()=>{
 const mask=createTerrainExcavationMask(),root=new Container3D();
 try{const roads=await createRoadTransitions({region:'fixture',json:async()=>({joins:[],skipped:[]}),texture:async()=>Texture.WHITE,geo:g=>g,
  mat:m=>{mask.bind(m);return m;},hexBit:{name:'fixtureHex'},groundBit:mask.bit,weatherSurfaceBit:packedWeatherSurfaceBit,
  weatherMaterial:m=>{for(const name of packedWeatherSurfaceBit.textures)m.textures[name]=Texture.WHITE;return m;},
  materials:{a:{file:'a',normalFile:'aNormal'},b:{file:'b',normalFile:'bNormal'}}});
  await roads.addPrepared({root,sourceTriangles:1,transitionTriangles:1,groups:new Map([['join',{join:{a:'a',b:'b'},
   p:[0,0,0,1,0,0,0,0,1],n:[0,1,0,0,1,0,0,1,0],uv:[0,0,1,0,0,1],ix:[0,1,2],extra:new Array(12).fill(0),native:new Array(12).fill(0)}]])});
  const material=root.children[0].material;assert.equal(material._textures.length,8);assert.equal(material.textures.occlusion,Texture.WHITE);
  assert.equal(material.textures.metallicRoughness,Texture.WHITE);assert.equal(material.textures.groundExcavations.source.width,256);
 }finally{root.destroy({children:true,geometry:true,material:true});mask.destroy();}
});


test('road shoulder excavation shares the existing group within the portable four-group GPU limit',async()=>{
 const mask=createTerrainExcavationMask(),pass=new RoadShoulderPass({terrainPass:{excavationMask:mask},geo:g=>g,release(){}});
 const meta={region:'fixture',buckets:[{start:0,count:1}],layers:[],snowSlice:0};
 const {bits,template}=roadShoulderShader(meta,mask),shader=compileNativeTerrainShader({material3d:{compileIsolatedShader:MaterialSystemGpu.prototype.compileIsolatedShader}},bits,template);
 try{assert.equal(shader.gpuProgram.gpuLayout.length,4);
  assert.equal(shader.gpuProgram.gpuLayout[3].length,4);
  assert.equal(shader.gpuProgram.gpuLayout[0].filter(e=>e.texture).length,3);
  assert.equal(shader.gpuProgram.gpuLayout[0].length,7);
  const nativeMeta={...meta,buckets:[{start:0,count:8},{start:8,count:30},{start:38,count:1}]};
  const native=roadShoulderShader(nativeMeta,mask),actual=compileNativeTerrainShader({material3d:{compileIsolatedShader:MaterialSystemGpu.prototype.compileIsolatedShader}},native.bits,native.template);
  assert.ok(actual.gpuProgram.gpuLayout.flat().filter(e=>e.texture).length<=16);actual.destroy();
  await pass.prepare({region:'fixture',json:async()=>({width:1,height:1,compressedBytes:1}),zipped:async()=>new Uint8Array([0]),terrain:()=>0});
  assert.equal(pass.group.getResource(3),mask.source);
  assert.equal(pass.uniforms.uniforms.excavationInfo,mask.info);
  assert.deepEqual(template.bindGroups,['global','camera','terrain','roadEdges']);
 }finally{shader.destroy();pass.destroy();mask.destroy();}
});


test('native terrain reuses only lighting bindings without mutating the shared model group',()=>{
 const resources=Array.from({length:15},(_,i)=>({_resourceId:i})),shared=new BindGroup(Object.fromEntries(resources.map((v,i)=>[i,v])));
 const session={renderer:{},globalBindGroup:shared},native=nativeTerrainGlobalGroup(session);
 try{assert.deepEqual(Object.keys(native.resources),['0','1','2','3','4','5','6']);
  for(let i=0;i<7;i++)assert.equal(native.getResource(i),shared.getResource(i));
  const replacement={_resourceId:20};shared.setResource(replacement,2);
  assert.equal(nativeTerrainGlobalGroup(session,native),native);assert.equal(native.getResource(2),replacement);
  assert.equal(shared.getResource(10),resources[10]);assert.equal(Object.keys(shared.resources).length,15);
  assert.equal(nativeTerrainGlobalGroup({...session,renderer:{gl:{}}}),shared);
 }finally{native.destroy();assert.equal(shared.getResource(0),resources[0]);shared.destroy();}
});

test('plants follow streamed, moved and overlapping excavations across detail levels',()=>{
 const mask=createTerrainExcavationMask(),hidden=new Set();
 const plants=vegetationSlots({visible:actor=>!hidden.has(actor)});
 const passes=RenderPassBit.OPAQUE|RenderPassBit.SHADOW;
 function batch(size){
  const draws=new Uint32Array(size),invalidated=[];
  return {draws,invalidated,table:plants.create({setPassesAt(i,v){draws[i]=v;},invalidate(i){invalidated.push(i);}},size)};
 }
 function add(b,i,x,actor){
  const root=[...Array(12),x,0,0];
  plants.add(b.table,i,{row:{actor,matrix:root},matrix:{elements:root}},passes);
 }
 const base=batch(4097);
 for(let i=0;i<4096;i++)add(base,i,4.5,'outside');
 add(base,4096,0,'plant');
 mask.set([prism(),prism(1)],100);plants.setExcavations(mask);
 const far=batch(1);
 add(far,0,0,'plant');
 assert.equal(base.draws[4096],0);assert.equal(far.draws[0],0);
 mask.set([prism()],100);plants.setExcavations(mask);
 assert.equal(base.draws[4096],0);assert.equal(far.draws[0],0);assert.equal(base.draws[0],passes);
 mask.set([prism(3)],100);plants.setExcavations(mask);
 assert.equal(base.draws[4096],0,'plant still overhangs the rim by 25 cm');
 mask.set([prism(4)],100);plants.setExcavations(mask);
 assert.equal(base.draws[4096],passes);assert.equal(far.draws[0],passes);assert.equal(base.draws[0],0);
 assert.deepEqual(base.invalidated,[4096]);assert.deepEqual(far.invalidated,[0]);
 plants.update({position:[0,500,0]});
 mask.set([],100);plants.setExcavations(mask);
 assert.ok(base.draws.every(p=>p===RenderPassBit.OPAQUE));
 hidden.add('plant');plants.refresh();plants.update({position:[0,0,0]});
 assert.equal(base.draws[4096],0);assert.equal(far.draws[0],0);assert.equal(base.draws[0],passes);
 hidden.clear();plants.refresh(false);assert.equal(far.draws[0],RenderPassBit.OPAQUE);
 plants.refresh(true);assert.equal(far.draws[0],passes);
 mask.destroy();
});

test('vegetation clears trench rims across cells without widening excavation or lowering floors',()=>{
 for(const stableVolumes of [false,true]){
  const mask=createTerrainExcavationMask({stableVolumes});
  try{
   mask.set([prism(-2.1)],100);
   assert.ok(mask.occupied(.3,0));
   assert.equal(mask.contains([.3,0,0]),false);
   assert.equal(mask.clearsVegetation([.3,0,0],.8),true);
   assert.equal(mask.clearsVegetation([1,0,0],.8),false);
   assert.equal(mask.clearsVegetation([1,0,0]),true);
   assert.equal(mask.clearsVegetation([1.3,0,0]),false);
   assert.equal(mask.clearsVegetation([.3,-2.1,0]),false);
   mask.set([prism(20)],100);
   assert.equal(mask.clearsVegetation([.3,0,0]),false);
  }finally{mask.destroy();}
 }
});
