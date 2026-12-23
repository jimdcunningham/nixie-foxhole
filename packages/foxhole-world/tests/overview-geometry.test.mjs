import test from 'node:test';
import assert from 'node:assert/strict';
import {Geometry3D} from '@pixi/3d';
import {createOverviewGeometry} from '../authoring/overview-geometry.mjs';
import {overviewIndices} from '../authoring/overview-indices.mjs';

function surface(){
 const positions=[],normals=[],uvs=[],indices=[];
 for(let i=0;i<=32;i++)for(let j=0;j<=32;j++){
  positions.push(i,j,0);normals.push(0,0,1);uvs.push(i/32,j/32);
  if(i&&j){const v=i*33+j;indices.push(v-34,v-1,v,v-34,v,v-33);}
 }
 const geometry=new Geometry3D({positions:new Float32Array(positions),normals:new Float32Array(normals),
  uvs:new Float32Array(uvs),indices:new Uint32Array(indices),quantizeNormals:false});
 return {geometry,indices:geometry.indexBuffer.data,material:{alphaMode:'opaque'},bounds:{min:[0,0,0],max:[32,32,0]}};
}

test('distant masonry reuses source vertices and material with an independent reduced index buffer',async()=>{
 const part=surface(),source=part.geometry,original=part.indices.slice();
 let calls=0;
 const build=createOverviewGeometry(data=>{calls++;return overviewIndices(data);});
 const asset={category:'structures',placements:Array(18)};
 try{
  const [medium,far]=await build(asset,[part]);
  assert.equal(medium[0],part);
  assert.equal(far[0].material,part.material);
  assert.equal(far[0].bounds,part.bounds);
  const g=far[0].geometry;
  assert.equal(g.attributes.aPosition.buffer,source.attributes.aPosition.buffer);
  assert.ok(g.indexBuffer.data.length<original.length*.8);
  assert.ok(g.indexBuffer.data.every(v=>v<source.vertexCount));
  await build(asset,[part]);assert.equal(calls,1);
  const index=g.indexBuffer;
  build.dispose();
  assert.ok(index.destroyed);
  assert.deepEqual(source.indexBuffer.data,original);
  assert.ok(!source.attributes.aPosition.buffer.destroyed);
 }finally{build.dispose();source.destroy(true);}
});

test('unsupported surfaces and worker failures leave all original draws intact',async()=>{
 const part=surface(),asset={category:'rocks',placements:Array(18)};
 let calls=0;
 const build=createOverviewGeometry(()=>{calls++;throw Error('no worker');});
 try{
  for(const change of [{flag:true},{material:{alphaMode:'blend'}},{material:{alphaMode:'mask'}}])
   assert.equal(await build(asset,[{...part,...change}]),null);
  assert.equal(await build({...asset,category:'trees'},[part]),null);
  assert.equal(await build({...asset,placements:[{}]},[part]),null);
  assert.equal(calls,0);
  assert.equal(await build(asset,[part]),null);
  assert.equal(calls,1);
 }finally{build.dispose();part.geometry.destroy(true);}
});
