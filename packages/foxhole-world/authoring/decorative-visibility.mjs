// Rendering distances in metres. Only the normalized decorative layer opts
// in. Keep offscreen casters near the eye since they can shadow visible ground.
export const decorativeShadowReach=56;
const cellSize=16;

export function decorativeShadows(applyVisibility){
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
  return dx*dx+dy*dy+dz*dz<decorativeShadowReach**2;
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
  slot.shadowCell=cell;
 }
 function update(view){
  if(!cells.size)return;
  const [x,y,z]=view.position;
  if(camera&&view.orthographicHeight===camera.orthographicHeight&&
    (view.orthographicHeight||(x===camera.position[0]&&y===camera.position[1]&&z===camera.position[2])))return;
  camera={position:[x,y,z],orthographicHeight:view.orthographicHeight};
  for(const cell of cells.values()){
   const next=active(cell);
   if(next===cell.active)continue;
   cell.active=next;
   for(const slot of cell.slots)applyVisibility(slot);
  }
 }
 return {add,update};
}
