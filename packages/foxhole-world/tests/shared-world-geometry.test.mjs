import {leaseFlattenedGeometry} from '../authoring/shared-model-geometry.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {Container3D,parseGltf,Geometry3D,Matrix4} from '@pixi/3d';
import {loadWorldModels} from '../authoring/world-models.mjs';
const identity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
async function source(){const a=new Float32Array([0,0,0,1,0,0,0,1,0]);return parseGltf({asset:{version:'2.0'},buffers:[{byteLength:a.byteLength}],bufferViews:[{buffer:0,byteLength:a.byteLength}],accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[0,0,0],max:[1,1,0]}],materials:[{name:'Body'}],meshes:[{primitives:[{attributes:{POSITION:0},material:0}]}],nodes:[{mesh:0}],scenes:[{nodes:[0]}],scene:0},[a.buffer]);}
test('resident native cells share flattened buffers and release only the final lease',async()=>{
 const saved=globalThis.location;globalThis.location={search:''};const src=await source(),roots=[],worlds=[];
 async function load(anchor){const root=new Container3D();roots.push(root);const world=await loadWorldModels({region:'fixture',root,status(){},teamAt:()=> 'NONE',json:async p=>p.endsWith('world.json')?{prototypes:[{name:'Prop',file:'prop.glb',category:'structures',anchor,placements:[{actor:'prop',matrix:identity}]}]}:{assets:{}},loadModel:async()=>src});assert.deepEqual(world.counts.failed,[]);worlds.push(world);return world;}
 try{
  const a=await load(),b=await load(),g=a.batches[0].items[0].geometry,buffer=g.attributes.aPosition.buffer;
  assert.equal(g,b.batches[0].items[0].geometry);
  a.dispose();assert.notEqual(buffer.destroyed,true);assert.ok(b.batches[0].items[0].geometry.attributes.aPosition.buffer.data);
  const shifted=await load({x:2,y:0,z:0});assert.notEqual(shifted.batches[0].items[0].geometry,g);
  b.dispose();assert.equal(buffer.destroyed,true);assert.notEqual(src.geometries[0][0].destroyed,true);
  const reloaded=await load();assert.notEqual(reloaded.batches[0].items[0].geometry,g);assert.notEqual(reloaded.batches[0].items[0].geometry.destroyed,true);
 }finally{for(const w of worlds)w.dispose();for(const r of roots)r.destroy({children:true});src.destroy();globalThis.location=saved;}
});

test('geometry leases isolate color layouts, mutable input matrices and dynamic sources',()=>{
 const source=new Geometry3D({positions:new Float32Array([0,0,0,1,0,0,0,1,0]),indices:new Uint32Array([0,1,2])}),matrix=new Matrix4();matrix.elements[12]=5;
 const a=leaseFlattenedGeometry(source,matrix,false),b=leaseFlattenedGeometry(source,matrix,true);
 try{
  assert.notEqual(a.geometry,b.geometry);assert.equal(a.geometry.attributes.aColor,undefined);assert.ok(b.geometry.attributes.aColor);
  matrix.elements[12]=9;assert.equal(a.vertices[0][0],5,'lazy clipping vertices retain their original local transform');
  source.dynamic=true;const x=leaseFlattenedGeometry(source,matrix,false),y=leaseFlattenedGeometry(source,matrix,false);
  assert.notEqual(x.geometry,y.geometry);x.release();y.release();
 }finally{a.release();a.release();b.release();source.destroy(true);}
});

test('a rejected world load releases flattened leases even without a partial-scene callback',async()=>{
 const saved=globalThis.location;globalThis.location={search:''};const src=await source(),root=new Container3D(),controller=new AbortController();
 try{
  await assert.rejects(loadWorldModels({region:'fixture',root,signal:controller.signal,status(){},teamAt:()=> 'NONE',json:async p=>p.endsWith('world.json')?{prototypes:[{name:'Prop',file:'prop.glb',category:'structures',placements:[{actor:'prop',matrix:identity}]}]}:{assets:{}},loadModel:async()=>src,publishBatch:build=>{const batch=build();controller.abort();return batch;}}),{name:'AbortError'});
  const matrix=new Matrix4();matrix.elements[10]=-1;const probe=leaseFlattenedGeometry(src.geometries[0][0],matrix,false),buffer=probe.geometry.attributes.aPosition.buffer;
  probe.release();assert.equal(buffer.destroyed,true,'no lease from the rejected load may remain');
 }finally{root.destroy({children:true});src.destroy();globalThis.location=saved;}
});

test('dense static leases share exact vertices and preserve winding, seams and source data',()=>{
 const positions=[],normals=[],uvs=[],colors=[];
 for(let i=0;i<6;i++){
  positions.push(0,0,0, 1,0,0, 0,1,0);
  normals.push(0,0,1, 0,0,1, 0,0,1);
  uvs.push(0,0, 1,0, 0,1);
  colors.push(1,1,1,1, 1,1,1,1, 1,1,1,1);
 }
 normals[3*6]=.1;
 uvs[2*9]=.5;
 colors[4*12+3]=.5;
 positions[3*15]=.00001;
 const indices=new Uint32Array([0,1,2, 4,5,3, 0,2,1, 6,7,8, 9,10,11, 12,13,14, 15,16,17,...Array(128).fill([3,4,5]).flat()]);
 const source=new Geometry3D({positions:new Float32Array(positions),normals:new Float32Array(normals),
  uvs:new Float32Array(uvs),colors:new Float32Array(colors),indices,quantizeNormals:false});
 const matrix=new Matrix4(),original=indices.slice();
 const compact=leaseFlattenedGeometry(source,matrix,true,true);
 const plain=leaseFlattenedGeometry(source,matrix,true,false);
 const mirroredMatrix=new Matrix4();mirroredMatrix.elements[10]=-1;
 const mirrored=leaseFlattenedGeometry(source,mirroredMatrix,true,true);
 source.dynamic=true;
 const dynamic=leaseFlattenedGeometry(source,matrix,true,true);
 try{
  assert.deepEqual([...compact.geometry.indexBuffer.data],[0,1,2, 0,2,1, 6,1,2, 9,1,2, 12,1,2, 15,1,2]);
  assert.deepEqual([...mirrored.geometry.indexBuffer.data].slice(0,6),[0,2,1, 0,1,2]);
  assert.deepEqual(plain.geometry.indexBuffer.data,original);
  assert.deepEqual(dynamic.geometry.indexBuffer.data,original);
  assert.deepEqual(source.indexBuffer.data,original);
  assert.deepEqual(compact.bounds,plain.bounds);
  assert.deepEqual(compact.vertices,plain.vertices,'the clipping vertex table stays intact');
 }finally{compact.release();plain.release();mirrored.release();dynamic.release();source.destroy(true);}
});

test('only opaque or masked non-flag world meshes discard repeated faces',async()=>{
 const saved=globalThis.location;globalThis.location={search:''};
 try{for(const [name,alphaMode,expected]of [['Body','OPAQUE',1],['Leaves','MASK',1],['Glass','BLEND',128],['FlagWindA','OPAQUE',128]]){
  const root=new Container3D(),a=new Float32Array(Array(128).fill([0,0,0,1,0,0,0,1,0]).flat());
  const src=await parseGltf({asset:{version:'2.0'},buffers:[{byteLength:a.byteLength}],bufferViews:[{buffer:0,byteLength:a.byteLength}],
   accessors:[{bufferView:0,componentType:5126,count:a.length/3,type:'VEC3',min:[0,0,0],max:[1,1,0]}],
   materials:[{name,alphaMode}],meshes:[{primitives:[{attributes:{POSITION:0},material:0}]}],nodes:[{mesh:0}],scenes:[{nodes:[0]}],scene:0},[a.buffer]);
  let world;
  try{
   world=await loadWorldModels({region:'fixture',root,status(){},teamAt:()=> 'NONE',worldData:{prototypes:[
    {name:'Prop',file:'prop.glb',category:'structures',placements:[{actor:'prop',matrix:identity}]}]},
    json:async()=>({assets:{}}),loadModel:async()=>src});
   assert.deepEqual(world.counts.failed,[]);
   assert.equal(world.counts.triangles,expected,name);
  }finally{world?.dispose();root.destroy({children:true});src.destroy();}
 }}finally{globalThis.location=saved;}
});
