import test from 'node:test';
import assert from 'node:assert/strict';
import {createContourFilter} from '../runtime/terrain-contour-filter.mjs';
import {buildTerrainLod} from '../runtime/terrain-geometry-lod.mjs';
import {terrainLodAllocation} from '../runtime/terrain-chunks.mjs';
import {liveTerrainTemplate,withContourHeight} from '../authoring/live-terrain-shader.mjs';
import {framedTerrainTemplate} from '../runtime/spatial-frame.mjs';

function surface(tiles,fn){
 const size=17,p=[],components=tiles.map(([x,y])=>{
  const sectionX=x*(size-1),sectionY=y*(size-1),offset=p.length/3;
  for(let j=0;j<size;j++)for(let i=0;i<size;i++){
   const u=sectionX+i,v=sectionY+j;
   p.push(u,fn(u,v),v);
  }
  return {sectionX,sectionY,size,offset};
 });
 const source=new Float32Array(p);
 return {components,source,contours:createContourFilter(components,source)};
}

test('contours bridge separately built tiles, including the corner of an incomplete landscape',async()=>{
 const {components,source,contours}=surface([[0,0],[1,0],[1,1],[2,1]],(x,y)=>x+y>27?4:-6);
 const shared=new Map();
 for(const c of components){
  const {heights}=await buildTerrainLod({components:[c]},source,1,{contours});
  for(let j=0;j<c.size;j++)for(let i=0;i<c.size;i++){
   const id=[i+c.sectionX,j+c.sectionY].join(),value=heights[i+j*c.size];
   assert.ok(Number.isFinite(value));
   if(shared.has(id))assert.equal(shared.get(id),value,id);
   shared.set(id,value);
  }
 }
 assert.ok(shared.get('16,11')>-6&&shared.get('16,11')<4);
});

test('filter preserves planar slopes, terrain beds, normals and indices at all detail levels',async()=>{
 const {components,source,contours}=surface([[0,0]],(x,y)=>x*.25+y*.125-3);
 const original=source.slice();
 for(const step of [1,2,4,8,16,32]){
  const mesh=await buildTerrainLod({components},source,step,{contours});
  const raw=await buildTerrainLod({components},source,step);
  assert.equal(mesh.bytes,terrainLodAllocation(components,step,true).bytes);
  for(const key of ['positions','indices','normals'])assert.deepEqual(mesh[key],raw[key]);
  if(step===1)assert.equal(mesh.heights[8*17+8],0);
  assert.ok(mesh.heights.every(Number.isFinite));
 }
 assert.deepEqual(source,original);
});

test('oblique contours retain cliff heights on native and framed terrain',()=>{
 for(const framed of [false,true]){
  const base=withContourHeight(liveTerrainTemplate,framed);
  const t=framed?framedTerrainTemplate(base):base;
  for(const shader of [t.gl.vertex,t.gpu]){
   assert.ok(shader.includes('vContourHeight='));
   assert.ok(shader.includes('uViewMatrix['+(framed?2:1)+'][2]'));
   assert.ok(shader.includes('smoothstep(0.06,0.24'));
  }
 }
});
