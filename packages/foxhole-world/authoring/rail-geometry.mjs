import{Geometry3D,Material3D,Mesh3D,Container3D}from'@pixi/3d';
import {solidRailColor} from '../runtime/solid-map-materials.mjs';
export async function loadRailGeometry({region,json,zipped,root,texture,solidMap=false,geo,mat,hexBit,weatherSurfaceBit,weatherMaterial}){const prefix=region+'/world-fixes/rails/',meta=await json(prefix+'render.json');if(!meta.chunks.length)return{visibleConnectors:0,hiddenConnectors:meta.hiddenConnectors,triangles:0,instances:0,verticesOutsideHex:0};const unzip=file=>zipped(prefix+file),[vb,ib]=await Promise.all([unzip('vertices.bin.gz'),unzip('indices.bin.gz')]),vertices=new Float32Array(vb),indices=new Uint32Array(ib),materials=new Map(),group=new Container3D({label:'Native Rail Tracks'});
 for(const [key,m] of Object.entries(meta.materials)){
  const [t,n,orm]=solidMap?[]:await Promise.all([
   m.file?texture((m.region||region)+'/'+m.file,true):undefined,
   m.normalFile?texture((m.region||region)+'/'+m.normalFile,true):undefined,
   m.ormFile?texture((m.region||region)+'/'+m.ormFile,true):undefined,
  ]);
  materials.set(key,mat(weatherMaterial(new Material3D({
   baseColorTexture:t,normalTexture:n,metallicRoughnessTexture:orm,
   baseColor:solidMap?solidRailColor(key):0xffffff,normalScale:1,
   roughness:solidMap?1:m.roughness,metallic:solidMap?0:m.metallic,
   doubleSided:true,extraBits:[hexBit,weatherSurfaceBit],
  }))));
 }
 for(const c of meta.chunks){const p=new Float32Array(c.vertexCount*3),n=new Float32Array(c.vertexCount*3),uv=new Float32Array(c.vertexCount*2);for(let i=0;i<c.vertexCount;i++){const at=(c.vertexOffset+i)*8;p.set(vertices.subarray(at,at+3),i*3);n.set(vertices.subarray(at+3,at+6),i*3);uv.set(vertices.subarray(at+6,at+8),i*2);}group.addChild(new Mesh3D({geometry:geo(new Geometry3D({positions:p,normals:n,uvs:uv,indices:indices.slice(c.indexOffset,c.indexOffset+c.indexCount)})),material:materials.get(c.material),castShadow:true}));}root.addChild(group);return{visibleConnectors:meta.visibleConnectors,hiddenConnectors:meta.hiddenConnectors,metres:meta.metres,instances:meta.instances,triangles:meta.triangles,chunks:meta.chunks.length,verticesOutsideHex:meta.verticesOutsideHex,method:meta.method,limitations:meta.limitations};}
