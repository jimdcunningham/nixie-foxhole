import {Geometry3D} from '@pixi/3d';
import {attributeReader} from './geometry-attributes.mjs';

function simplifierInput(g){
 const n=g.vertexCount,positions=new Float32Array(n*3),attributes=new Float32Array(n*5);
 const position=attributeReader(g,'aPosition',3,[0,0,0]);
 const normal=attributeReader(g,'aNormal',3,[0,1,0]);
 const uv=attributeReader(g,'aUV',2,[0,0]);
 for(let i=0;i<n;i++){
  for(let k=0;k<3;k++){
   positions[i*3+k]=position(i,k);
   attributes[i*5+k]=normal(i,k);
  }
  attributes[i*5+3]=uv(i,0);
  attributes[i*5+4]=uv(i,1);
 }
 return {indices:new Uint32Array(g.indexBuffer.data),positions,attributes};
}

// Only fill gaps in the native LOD manifest. Keep source bounds and all
// source vertices for clearance tests, close views and the intermediate tier.
export function createOverviewGeometry(simplify,signal){
 const generated=new Map(),release=[];
 async function variant(g){
  if(g.dynamic||g.morphTargetCount||g.indexBuffer.data.length<3*1024)return g;
  if(!generated.has(g))generated.set(g,(async()=>{
   const indices=await simplify(simplifierInput(g),signal);
   signal?.throwIfAborted();
   if(!indices)return g;
   const result=new Geometry3D({attributes:g.attributes,indices,topology:g.topology,bounds3D:g.bounds3D.clone()});
   const buffer=result.indexBuffer;
   release.push(()=>{result.destroy(false);if(!buffer.destroyed)buffer.destroy();});
   return result;
  })());
  return generated.get(g);
 }
 async function levels(prototype,parts){
  if(!simplify||!['structures','rocks','building'].includes(prototype.category)
    ||parts.some(p=>p.flag||p.material.vertexColors||p.material.alphaMode!=='opaque'||p.material._extraBits?.length)
    ||prototype.placements.length*parts.reduce((n,p)=>n+p.indices.length/3,0)<25000)return null;
  try{
   const far=await Promise.all(parts.map(async part=>({
    geometry:await variant(part.geometry),material:part.material,bounds:part.bounds,
   })));
   return far.some((p,i)=>p.geometry!==parts[i].geometry)?[parts,far]:null;
  }catch{
   signal?.throwIfAborted();
   return null;
  }
 }
 levels.dispose=()=>{for(const free of release)free();release.length=0;generated.clear();};
 return levels;
}
