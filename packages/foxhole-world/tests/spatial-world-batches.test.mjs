import assert from 'node:assert/strict';
import test from 'node:test';
import {Container3D,parseGltf,RenderPassBit} from '@pixi/3d';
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
  prototype('Rock','rocks',[[1],[301]]),prototype('Road','infrastructure',[[1],[301]]),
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
