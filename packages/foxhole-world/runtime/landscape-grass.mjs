import {ImageSource,Texture} from 'pixi.js';
import {BatchedMesh3D,Geometry3D,Material3D,Matrix4,RenderPassBit} from '@pixi/3d';
import {parseGlb} from '../authoring/terrain-tools.mjs';
import {setBatchPasses} from './batch-passes.mjs';
import {grassPatches} from './grass-patches.mjs';

const bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));

// A fixed pool per native blade mesh. No scene objects per tuft and no shadow pass.
export async function createLandscapeGrass(root,data,sample,excavations,density,signal,windMaterials,frame){
 const patches=grassPatches(data,sample,density,frame);
 const textures=new Map(),pools=new Map(),matrix=new Matrix4();
 const stats={instances:0,triangles:0,updates:0};
 const destroy=()=>{
  for(const {batch,geometry,material,wind} of pools.values()){
   batch.removeFromParent();batch.destroy();geometry.destroy();wind?.release();material.destroy();
  }
  for(const texture of textures.values()){const bitmap=texture.source.resource;texture.destroy(true);bitmap.close();}
 };
 try{
  for(const [name,encoded] of Object.entries(data.atlas)){
   const bitmap=await createImageBitmap(new Blob([bytes(encoded)],{type:'image/png'}));
   textures.set(name,new Texture({source:new ImageSource({resource:bitmap,autoGenerateMipmaps:true})}));
   signal.throwIfAborted();
  }
  for(const [name,asset] of Object.entries(data.assets)){
   const model=parseGlb(bytes(asset.glb).buffer),part=model.json.meshes[0].primitives[0];
   const {POSITION,NORMAL,TEXCOORD_0}=part.attributes;
   const indices=model.view(part.indices);
   const geometry=new Geometry3D({positions:model.view(POSITION),normals:model.view(NORMAL),uvs:model.view(TEXCOORD_0),indices});
   const material=new Material3D({baseColorTexture:textures.get(asset.texture),alphaMode:'mask',alphaCutoff:.333,doubleSided:true,roughness:1,metallic:0});
   const size=Math.min(4800,Math.floor(240000/(indices.length/3)));
   const batch=new BatchedMesh3D({size,cull:'gpu',label:'Landscape '+name.split('/').pop()});
   const positions=model.view(POSITION);
   let bottom=Infinity,top=-Infinity;
   for(let j=1;j<positions.length;j+=3){
    bottom=Math.min(bottom,positions[j]);top=Math.max(top,positions[j]);
   }
   const wind=windMaterials?.acquire({category:'vegetation',path:name},[
    {material,bounds:{min:[0,bottom],max:[0,top]}}
   ]);
   pools.set(name,{batch,wind,geometry,material,size,count:0,triangles:indices.length/3});
   batch.visible=false;
   for(let i=0;i<size;i++){
    batch.setGeometryAt(i,geometry);batch.setMaterialAt(i,wind?.parts[0].material??material);setBatchPasses(batch,i,0);
   }
   root.addChild(batch);
  }
 }catch(error){destroy();throw error;}
 let dirty=true,last=null;
 return {destroy,stats,invalidate(){dirty=true;},update(camera,enabled){
  const rows=enabled?patches(camera):null;
  if(rows===last&&!dirty)return;
  dirty=false;last=rows;stats.instances=stats.triangles=0;stats.updates++;
  for(const p of pools.values()){p.previous=p.count;p.count=0;}
  if(rows)for(const row of rows){
   const pool=pools.get(row.path);
   if(!pool||pool.count>=pool.size||stats.triangles+pool.triangles>420000)continue;
   if(excavations.occupied(row.point[0],row.point[2])&&excavations.clearsVegetation(row.point,0.8))continue;
   const i=pool.count++;
   // Taper masked meshes around their roots without a transparent pass.
   matrix.fromArray(row.matrix);
   const m=matrix.elements;
   m[0]*=row.fade;m[2]*=row.fade;m[5]*=row.fade;m[8]*=row.fade;m[10]*=row.fade;
   pool.batch.setMatrixAt(i,matrix);
   if(i>=pool.previous)setBatchPasses(pool.batch,i,RenderPassBit.OPAQUE);
   stats.instances++;stats.triangles+=pool.triangles;
  }
  for(const pool of pools.values()){
   for(let i=pool.count;i<pool.previous;i++)setBatchPasses(pool.batch,i,0);
   pool.batch.visible=pool.count>0;
  }
 }};
}
