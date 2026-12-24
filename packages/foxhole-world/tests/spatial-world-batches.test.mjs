import assert from 'node:assert/strict';
import test from 'node:test';
import {Container3D,parseGltf,RenderPassBit} from '@pixi/3d';
import {buildClearanceSampler} from '../authoring/road-tour.mjs';
import {loadWorldModels} from '../authoring/world-models.mjs';

function prototype(name,category,points){
 return {name,category,file:name+'.glb',kind:'environment',placements:points.map(([x,z=0],i)=>({
  actor:name+i,matrix:[1,0,0,0,0,1,0,0,0,0,1,0,x,0,z,1],
 }))};
}
function positions(batch){
 const {data,stride,offset}=batch.matrices;
 return batch.items.map((_,i)=>[data[offset+i*stride+12],data[offset+i*stride+14]]);
}
async function load(t,prototypes,{configure=()=>{},...options}={}){
 const root=new Container3D(),sources=[],previous=globalThis.location;
 let world;
 globalThis.location={search:''};
 t.after(()=>{world?.dispose();root.destroy({children:true});for(const source of sources)source.destroy();globalThis.location=previous;});
 const loadModel=async path=>{
  const p=new Float32Array([0,0,0,0,0,1,1,0,0]);
  const source=await parseGltf({
   asset:{version:'2.0'},buffers:[{byteLength:p.byteLength}],bufferViews:[{buffer:0,byteLength:p.byteLength}],
   accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[0,0,0],max:[1,0,1]}],
   materials:[{name:'Paint'}],meshes:[{primitives:[{attributes:{POSITION:0},material:0}]}],
   nodes:[{mesh:0}],scenes:[{nodes:[0]}],scene:0,
  },[p.buffer]);
  sources.push(source);
  configure(path,source.materials[0]);
  return source;
 };
 world=await loadWorldModels({region:'fixture',root,worldData:{prototypes},status(){},teamAt:()=> 'NONE',
  json:async()=>({assets:{}}),loadModel,progressive:true,optimize:false,concurrency:1,...options});
 assert.deepEqual(world.counts.failed,[]);
 assert.deepEqual(world.counts.lodFailures,[]);
 return world;
}

test('resident scenery uses local 300 m XZ batches across prototypes, including negative coordinates',async t=>{
 const world=await load(t,[
  prototype('Crate','structures',[[0],[300],[-1],[1,300],[299]]),
  prototype('Fence','structures',[[2],[301],[-300]]),
  prototype('Pine','trees',[[1],[301]]),prototype('Bush','vegetation',[[1],[301]]),
  prototype('Rock','rocks',[[1],[301]]),prototype('BPRailBumper_C','infrastructure',[[1],[301]]),
  prototype('House','building',[[1],[301]]),
 ],{configure(path,material){if(path.endsWith('Bush.glb'))material.alphaMode='mask';}});
 assert.deepEqual(world.layers.structures.children.map(positions),[
  [[0,0],[299,0],[2,0]],[[300,0],[301,0]],[[-1,0],[-300,0]],[[1,300]],
 ]);
 for(const layer of ['trees','vegetation','rocks'])assert.equal(world.layers[layer].children.length,2);
 for(const layer of ['infrastructure','building'])assert.equal(world.layers[layer].children.length,1);
 assert.equal(world.counts.placements,18);
});

test('a busy cell splits at 512 and publishes every placement exactly once',async t=>{
 const points=Array.from({length:1040},(_,i)=>[i%260,Math.floor(i/260)]);
 const world=await load(t,[prototype('Crate','structures',points)],{publishBatch:async build=>{
  await new Promise(resolve=>setImmediate(resolve));
  return build();
 }});
 assert.deepEqual(world.batches.map(b=>b.items.length),[512,512,16]);
 assert.deepEqual(world.batches.flatMap(positions),points);
});

test('dense fading ground cover packs within each cell without merging rigid or blended draws',async t=>{
 const points=Array.from({length:4100},(_,i)=>[i%250,Math.floor(i/250)]);
 const world=await load(t,[
  prototype('Grass','vegetation',[...points,[301,0]]),
  prototype('Rigid','vegetation',points.slice(0,513)),
  prototype('Blend','vegetation',points.slice(0,513)),
 ],{configure(path,material){
  if(!path.endsWith('Rigid.glb'))material.data.foliageShape=[0,1,0,1];
  material.alphaMode=path.endsWith('Blend.glb')?'blend':'mask';
 }});
 const sizes=world.batches.map(b=>b.items.length);
 assert.deepEqual(sizes.sort((a,b)=>b-a),[4096,512,512,4,1,1,1]);
 assert.deepEqual(positions(world.batches.find(b=>b.items.length===4096)),points.slice(0,4096));
 world.updateDecorativeVisibility({position:[0,900,0]});
 assert.equal(world.batches.filter(b=>!b.visible).reduce((n,b)=>n+b.items.length,0),4101+513);
 world.updateDecorativeVisibility({position:[0,0,0]});
 assert.ok(world.batches.find(b=>b.items.length===4096).visible);
 assert.equal(world.batches.find(b=>positions(b)[0][0]===301).visible,false);
});

test('ordered materials keep their placement sequence across cell boundaries',async t=>{
 const points=[[10,0],[320,0],[20,0]];
 const world=await load(t,[prototype('Glass','structures',points),prototype('Pool','structures',points)],{
  configure(path,material){
   if(path.endsWith('Glass.glb'))material.alphaMode='blend';
   else material._passBit=RenderPassBit.BLENDED_REFRACTION;
  },
 });
 assert.deepEqual(world.batches.flatMap(positions),[...points,...points]);
 assert.ok(world.batches.length<=2);
});

for(const options of [{progressive:false},{spatialBatches:false},{batchLayout:'prototype'}]){
 test('existing batch layout stays intact for '+JSON.stringify(options),async t=>{
  const world=await load(t,[prototype('Crate','structures',[[1],[400],[2]])],options);
  assert.equal(world.batches.length,1);
  assert.deepEqual(positions(world.batches[0]),[[1,0],[400,0],[2,0]]);
  if(options.batchLayout)assert.equal(world.batches[0].label,'Crate');
 });
}

test('progress ticks retain sparse cells and publish the largest pending bucket under its own layer and LOD',async t=>{
 let time=0;
 t.mock.method(performance,'now',()=>time);
 const published=[];
 const world=await load(t,[
  prototype('Crate','structures',Array.from({length:80},(_,i)=>[i])),
  prototype('Rock','rocks',[[0],[310]]),prototype('Rock2','rocks',[[1],[311]]),
  prototype('Rock3','rocks',[[2],[312]]),prototype('Rock4','rocks',[[3],[313]]),
 ],{
  optimize:true,
  json:async path=>path.endsWith('/lod-manifest.json')?{assets:{'Crate.glb':{levels:[{file:'mid.glb'},{file:'far.glb'}]}}}:{assets:{}},
  configure(path){if(path.includes('/Rock'))time+=60;},
  publishBatch(build){const batch=build();published.push([time,batch.label,batch.items.length]);return batch;},
 });
 assert.deepEqual(published,[
  [60,'structures LOD0',80],[120,'structures LOD1',80],[180,'structures LOD2',80],
  [240,'rocks LOD0',4],[240,'rocks LOD0',4],
 ]);
 assert.equal(world.lodRecords.length,80);
 for(const record of world.lodRecords)for(const [level,slots] of record.levels.entries()){
  assert.equal(slots.length,1);
  assert.equal(slots[0].batch,world.layers.structures.children[level]);
 }
});

function foliageOptions(configure){
 return {
  foliageLod:true,categories:['trees','vegetation'],configure,
  json:async path=>path.endsWith('lod-manifest.json')?{assets:Object.fromEntries(
   ['Pine','Bush'].map(name=>[name+'.glb',{levels:[{index:1,file:'unused.glb'},{index:2,file:name+'-far.glb'}]}])
  )}:{assets:{}},
 };
}

test('distant foliage switches whole batches while preserving source geometry for clearance',async t=>{
 const requests=[];
 const world=await load(t,[prototype('Pine','trees',[[0],[2],[500]]),prototype('Bush','vegetation',[[3]])],
  foliageOptions((path,material)=>{requests.push(path);material.alphaMode='mask';}));
 assert.deepEqual(requests,['fixture/Pine.glb','Pine-far.glb','fixture/Bush.glb','Bush-far.glb']);
 assert.equal(world.lodRecords.length,0);
 assert.equal(world.batches.length,5);
 const [near,nearLod,remote,remoteLod,bush]=world.batches;
 assert.deepEqual(world.clearanceBatches,[near,remote,bush]);
 const treeGeometry=near.items[0].geometry,bushGeometry=bush.items[0].geometry;
 const bushMaterial=bush.items[0].material,bushPositions=positions(bush);
 for(const [source,alternate] of [[near,nearLod],[remote,remoteLod]]){
  assert.deepEqual(positions(source),positions(alternate));
  assert.equal(source.items[0].material,alternate.items[0].material);
  assert.notEqual(source.items[0].geometry,alternate.items[0].geometry);
  assert.equal(source.visible,true);
  assert.equal(alternate.visible,false);
 }
 const full=()=>{
  assert.equal(near.visible,!nearLod.visible);
  assert.equal(remote.visible,!remoteLod.visible);
  assert.equal(bush.visible,true);
  return [near.visible,remote.visible,bush.items[0].geometry===bushGeometry];
 };
 const camera=y=>({position:[0,y,0],height:800,fov:45});
 assert.equal(world.foliageLod.update(camera(10)),true);
 assert.deepEqual(full(),[true,false,true]);
 assert.equal(world.foliageLod.update(camera(130)),false);
 assert.equal(world.foliageLod.update(camera(200)),true);
 assert.deepEqual(full(),[false,false,false]);
 assert.equal(near.items[0].geometry,treeGeometry);
 assert.equal(bush.clearanceGeometry[0],bushGeometry);
 assert.equal(bush.items[0].material,bushMaterial);
 assert.deepEqual(positions(bush),bushPositions);
 assert.equal(world.foliageLod.update(camera(130)),false);
 assert.equal(world.foliageLod.update(camera(10)),true);
 assert.deepEqual(full(),[true,false,true]);
 world.foliageLod.update({...camera(2000),orthographicHeight:5});
 assert.deepEqual(full(),[true,true,true]);
 world.foliageLod.update({...camera(1),orthographicHeight:1000});
 assert.deepEqual(full(),[false,false,false]);
 world.foliageLod.update({...camera(2000),full:true});
 assert.deepEqual(full(),[true,true,true]);
});

test('road tours use full tree height while the overview displays a smaller mesh',()=>{
 const tree=y=>({bounds3D:{min:{x:-2,y:0,z:-2},max:{x:2,y,z:2}}});
 const batch={size:1,items:[{geometry:tree(3)}],clearanceGeometry:[tree(25)],
  matrices:{offset:0,stride:16,data:new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1])}};
 const sampler=buildClearanceSampler([batch],()=>0);
 assert.equal(sampler(0,0),25);
});

test('optional foliage keeps the original batch for missing variants and blended materials',async t=>{
 const world=await load(t,[prototype('Pine','trees',[[0]]),prototype('Bush','vegetation',[[300]])],
  foliageOptions((path,material)=>{
   if(path==='Bush-far.glb')throw Error('missing');
   if(path.includes('Pine'))material.alphaMode='blend';
  }));
 assert.equal(world.batches.length,2);
 assert.equal(world.counts.foliageFallbacks,1);
 assert.equal(world.foliageLod.update({position:[0,500,0],height:800,fov:45}),false);
 assert.ok(world.batches.every(batch=>batch.visible));
});

test('split batches in the same cell switch together across a distance threshold',async t=>{
 const points=[...Array.from({length:512},()=>[250]),[1]];
 const world=await load(t,[prototype('Pine','trees',points),prototype('Bush','vegetation',points)],foliageOptions());
 const trees=world.layers.trees.children,plants=world.layers.vegetation.children;
 assert.equal(trees.length,4);
 assert.equal(plants.length,2);
 const full=()=>plants.map(b=>b.items.every((item,i)=>item.geometry===b.clearanceGeometry[i]));
 const camera={position:[0,0,0],height:800,fov:45};
 world.foliageLod.update(camera);
 assert.deepEqual(full(),[true,true]);
 assert.deepEqual(trees.map(b=>b.visible),[true,false,true,false]);
 world.foliageLod.update({...camera,position:[0,500,0]});
 assert.deepEqual(full(),[false,false]);
 assert.deepEqual(trees.map(b=>b.visible),[false,true,false,true]);
});

test('missing optional manifest retains the native draw',async t=>{
 const options=foliageOptions();
 const unavailable=await load(t,[prototype('Pine','trees',[[300]])],{...options,
  json:async path=>{if(path.endsWith('lod-manifest.json'))throw Error('missing manifest');return {assets:{}};},
 });
 assert.equal(unavailable.batches.length,1);
 unavailable.foliageLod.update({position:[0,500,0],height:800,fov:45});
 assert.equal(unavailable.batches[0].visible,true);
});

test('clipped boundary plants keep the exact clipped geometry even at a distance',async t=>{
 const crossing=await load(t,[prototype('Pine','trees',[[1091.5]])],foliageOptions());
 assert.equal(crossing.counts.crossing,1);
 assert.equal(crossing.batches.length,1);
 crossing.foliageLod.update({position:[0,500,0],height:800,fov:45});
 assert.equal(crossing.batches[0].visible,true);
 assert.equal(crossing.batches[0].lodOnly,false);
});
