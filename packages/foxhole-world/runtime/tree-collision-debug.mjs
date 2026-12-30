import {BatchedMesh3D,CapsuleGeometry,Container3D,FlatMaterial,Geometry3D,Matrix4,Quaternion,RenderPassBit,Vector3} from '@pixi/3d';
import {treePlacementShapes} from './tree-blockers.mjs';
import {setBatchPasses} from './batch-passes.mjs';

// The region root already applies the board frame. Request metre coordinates
// from the same projection as validation, then restore the region's X,Z,-Y axes.
const localFrame={x:0,y:0,scale:1};
const local=([x,y,z])=>[x,z,-y];
const up={x:0,y:1,z:0};

export function createTreeCollisionDebug(data){
 const root=new Container3D({label:'Tree collision',eventMode:'none'});
 const material=color=>new FlatMaterial({baseColor:color,alpha:.55,alphaMode:'blend',doubleSided:true,fog:false});
 const trunk=material(0x00f5ff),hull=material(0xffa41b);
 const capsules=new Map(),geometries=new Set();
 const matrix=new Matrix4(),rotation=new Quaternion(),center=new Vector3(),axis=new Vector3(),scale=new Vector3();
 const rows=[...treePlacementShapes(data,localFrame)].filter(s=>s.type==='capsule'?s.radius>0:s.indices?.length);
 if(rows.length){
  const batch=new BatchedMesh3D({size:rows.length,cull:'gpu',label:'Tree collision volumes',eventMode:'none'});
  root.addChild(batch);
  rows.forEach((shape,i)=>{
   let geometry;
   if(shape.type==='capsule'){
    const [x,y,z]=local(shape.a),[u,v,w]=local(shape.b),r=shape.radius;
    const length=Math.hypot(u-x,v-y,w-z);
    // Bucket similar shells to avoid thousands of nearly identical GPU
    // buffers. The axial correction preserves both tips and the full radius.
    // Only the cap curvature varies by at most 0.5% (0.01 / (aspect + 2)).
    const aspect=Math.round(length/r*50)/50;
    geometry=capsules.get(aspect);
    if(!geometry){
     geometry=new CapsuleGeometry({radius:1,height:aspect+2,radialSegments:12,heightSegments:1});
     capsules.set(aspect,geometry);
    }
    center.set((x+u)/2,(y+v)/2,(z+w)/2);
    axis.set(u-x,v-y,w-z);
    rotation.setFromUnitVectors(up,length?axis.normalize():up);
    scale.set(r,(length+2*r)/(aspect+2),r);
    matrix.compose(center,rotation,scale);
   }else{
    geometry=new Geometry3D({positions:new Float32Array(shape.vertices.flatMap(local)),indices:new Uint32Array(shape.indices)});
    matrix.identity();
   }
   geometries.add(geometry);
   batch.setGeometryAt(i,geometry);
   batch.setMaterialAt(i,shape.type==='capsule'?trunk:hull);
   batch.setMatrixAt(i,matrix);
   batch.items[i].receiveShadow=false;
   setBatchPasses(batch,i,RenderPassBit.TRANSPARENT);
  });
 }
 let disposed=false;
 return {root,dispose(){
  if(disposed)return;
  disposed=true;
  if(!root.destroyed){root.removeFromParent();root.destroy({children:true});}
  for(const geometry of geometries)if(!geometry.destroyed)geometry.destroy(true);
  geometries.clear();
  if(!trunk.destroyed)trunk.destroy();
  if(!hull.destroyed)hull.destroy();
 }};
}
