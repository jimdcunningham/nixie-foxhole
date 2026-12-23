import test from 'node:test';
import assert from 'node:assert/strict';
import {buildTerrainLod} from '../runtime/terrain-geometry-lod.mjs';
import {createChunkedTerrainLod} from '../runtime/terrain-chunks.mjs';

const size=25, meta={components:[{size,offset:0}],min:[0,-6,0],max:[24,6,24]};
const source=new Float32Array(size*size*3);
for(let j=0;j<size;j++)for(let i=0;i<size;i++)source.set([i,i*.5-6,j],3*(j*size+i));
const contours=(_,axis,heights,base)=>{
 for(const j of axis)for(const i of axis)heights[base++]=i*.5-5.96;
};
test('label crossings follow the filtered contour on the actual sloped surface, excluding skirts',async()=>{
 for(const step of [1,2]){
  const {labelTiles}=await buildTerrainLod(meta,source,step,{contours});
  const points=labelTiles[0]();
  assert.equal(points,labelTiles[0]());
  for(const level of [-5,0,5])assert.ok(points.some(a=>a.level===level));
  for(const {x,y,level,dx,dz} of points){
   assert.equal(Math.abs(level%5),0);
   assert.ok(Math.abs(dx)<1e-6 && Math.abs(dz)===1);
   assert.ok(Math.abs(x*.5-5.96-level)<1e-5);
   assert.ok(Math.abs(y-(x*.5-6))<1e-5);
  }
 }
 assert.deepEqual((await buildTerrainLod(meta,source,1)).labelTiles,[]);
 assert.deepEqual((await buildTerrainLod(meta,source,32,{contours})).labelTiles,[]);
});
test('resident labels retire with the terrain',async()=>{
 const manager=createChunkedTerrainLod({meta,source,adaptive:false,contours:true,create:m=>m,release(){},apply(){}});
 await manager.initialize();
 assert.equal([...manager.contourTiles()].length,1);
 manager.destroy();
 assert.deepEqual([...manager.contourTiles()],[]);
});
