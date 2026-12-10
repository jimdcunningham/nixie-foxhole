// The GPU still culls individual plants. Choose the geometry once per spatial
// batch, using the nearest point of its bounds and its largest plant. This
// deliberately favors full detail when a group straddles a distance boundary.
export function createFoliageLod(){
 const groups=new Map();
 // Reuse the instance buffer, materials and transforms. Only slots in a
 // cell that crosses the threshold need to be touched during a camera move.
 function apply({mesh,far,alternate},distant){
  if(alternate){
   mesh.visible=!distant;
   alternate.visible=distant;
   return;
  }
  const geometries=distant?far:mesh.clearanceGeometry;
  for(let i=0;i<geometries.length;i++)mesh.setGeometryAt(i,geometries[i]);
 }
 function add(key,slots,mesh,alternate){
  // A multi-part plant can straddle the 512-slot limit. Switch every batch
  // in the same cell together so trunks and leaves always use the same level.
  let group=groups.get(key);
  if(!group){
   group={min:[Infinity,Infinity,Infinity],max:[-Infinity,-Infinity,-Infinity],diameter:0,batches:[],distant:false};
   groups.set(key,group);
  }
  const {min,max}=group;
  for(const {row,plantBounds} of slots){
   const m=row.matrix;
   let diagonal2=0;
   for(let i=0;i<3;i++){
    let lo=m[12+i],hi=lo;
    for(let j=0;j<3;j++){
     const a=m[4*j+i]*plantBounds.min[j],b=m[4*j+i]*plantBounds.max[j];
     lo+=Math.min(a,b);hi+=Math.max(a,b);
    }
    min[i]=Math.min(min[i],lo);max[i]=Math.max(max[i],hi);
    diagonal2+=(hi-lo)**2;
   }
   group.diameter=Math.max(group.diameter,Math.sqrt(diagonal2));
  }
  // Road tours need the original bounds regardless of the active camera.
  if(!alternate)mesh.clearanceGeometry=slots.map(slot=>slot.geometry);
  const batch={mesh,alternate,far:alternate?null:slots.map(slot=>slot.distant)};
  group.batches.push(batch);
  if(alternate||group.distant)apply(batch,group.distant);
 }
 function update({position,height,fov,orthographicHeight,full=false}){
  const ortho=orthographicHeight>0;
  const projection=height/(ortho?orthographicHeight:2*Math.tan(fov*Math.PI/360));
  let changed=false;
  for(const group of groups.values()){
   const {min,max,diameter}=group;
   let distance2=0;
   if(!ortho)for(let i=0;i<3;i++)distance2+=Math.max(min[i]-position[i],position[i]-max[i],0)**2;
   // Hysteresis avoids switching back and forth while orbiting at the boundary.
   // Keep full geometry within 120 m and for large on-screen plants.
   // Orthographic size depends on the lens alone, regardless of camera height.
   const pixels=group.distant?64:52;
   const threshold=diameter*projection/pixels;
   const distant=!full&&projection>0&&(ortho?threshold<1:distance2>Math.max(group.distant?120:145,threshold)**2);
   if(group.distant===distant)continue;
   group.distant=distant;
   for(const batch of group.batches)apply(batch,distant);
   changed=true;
  }
  return changed;
 }
 return {add,update};
}
