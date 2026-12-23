// Rendering distances in metres. Only the normalized decorative layer opts
// in. Keep offscreen casters near the eye since they can shadow visible ground.
export const decorativeShadowReach=56;
const cellSize=16;
// A conservative margin lets the shader animate continuously between CPU
// selections. A skipped group cannot enter visible range inside this margin.
const margin=8;

// Keep the shader and CPU submission boundary in sync.
const baseReach=96,extraPerMetre=48;
export const decorativeReachExpression=baseReach.toFixed(1)+' + '+extraPerMetre.toFixed(1)+' * clamp(material.foliageShape.y - 0.5,0.0,3.0)';

// A batch can cross a native LOD boundary while invisible. Record the latest
// LOD decision so returning to the field never revives an inactive level.
const faded=new WeakMap();
export function setLodBatchVisible(batch,visible){
 if(faded.has(batch))faded.set(batch,visible);
 else batch.visible=visible;
}
function updateBatch({batch,min,max,reach,padded2},camera){
 const [x,y,z]=camera.position;
 const dx=Math.max(min[0]-x,x-max[0],0),dy=Math.max(min[1]-y,y-max[1],0),dz=Math.max(min[2]-z,z-max[2],0);
 const hidden=camera.orthographicHeight?camera.orthographicHeight>=reach:dx*dx+dy*dy+dz*dz>=padded2;
 if(hidden===faded.has(batch))return;
 if(hidden){
  faded.set(batch,batch.visible);
  batch.visible=false;
 }else{
  batch.visible=faded.get(batch);
  faded.delete(batch);
 }
}

export function decorativeVisibility(applyVisibility){
 const batches=[];
 function addBatch(batch,slots){
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  let reach=0;
  for(const {matrix,material} of slots){
   // Mixed or rigid batches must retain every non-fading plant.
   const height=material.data?.foliageShape?.[1];
   if(!Number.isFinite(height))return;
   reach=Math.max(reach,baseReach+extraPerMetre*Math.max(0,Math.min(3,height-.5)));
   for(let i=0;i<3;i++){
    const value=matrix.elements[12+i];
    min[i]=Math.min(min[i],value);
    max[i]=Math.max(max[i],value);
   }
  }
  const entry={batch,min,max,reach,padded2:(reach+margin)**2};
  batches.push(entry);
  if(camera)updateBatch(entry,camera);
 }
 const cells=new Map();
 let camera;
 function active(cell){
  if(!camera)return true;
  if(camera.orthographicHeight)return camera.orthographicHeight<decorativeShadowReach;
  const [x,y,z]=camera.position;
  // Use the whole cell, including every anchor along the vertical axis.
  const dx=Math.max(0,Math.abs(x-cell.x)-cellSize/2);
  const dy=Math.max(0,Math.abs(y-cell.y)-cellSize/2);
  const dz=Math.max(0,Math.abs(z-cell.z)-cellSize/2);
  return dx*dx+dy*dy+dz*dz<(decorativeShadowReach+margin)**2;
 }
 function add(slot,matrix){
  const i=Math.floor(matrix[12]/cellSize),j=Math.floor(matrix[13]/cellSize),k=Math.floor(matrix[14]/cellSize);
  const key=i+','+j+','+k;
  let cell=cells.get(key);
  if(!cell){
   cell={x:(i+.5)*cellSize,y:(j+.5)*cellSize,z:(k+.5)*cellSize,slots:[]};
   cell.active=active(cell);
   cells.set(key,cell);
  }
  cell.slots.push(slot);
  return cell.active;
 }
 function update(view){
  if(!cells.size)return;
  const [x,y,z]=view.position;
  if(camera&&view.orthographicHeight===camera.orthographicHeight){
   const p=camera.position;
   if(view.orthographicHeight||(x-p[0])**2+(y-p[1])**2+(z-p[2])**2<margin**2)return;
  }
  camera={position:[x,y,z],orthographicHeight:view.orthographicHeight};
  for(const entry of batches)updateBatch(entry,camera);
  for(const cell of cells.values()){
   const next=active(cell);
   if(next===cell.active)continue;
   cell.active=next;
   for(const slot of cell.slots)applyVisibility(slot,next);
  }
 }
 return {add,addBatch,update};
}
