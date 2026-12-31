import {BufferImageSource,Texture,UniformGroup,BindGroup} from 'pixi.js';
import {excavationVolume} from './terrain-excavations.mjs';

const GRID=[-1120,-960,32,70],ROWS=60,TEXTURE_WIDTH=256,MAX_TEXELS=131072;

// One bit per 8m square in a 32m cell. Round out by 1mm to cover float32
// rounding of both the bounds and the shader's grid-relative coordinates.
// This only rejects candidates. The original bounds and planes cut the soil.
function coverageMask(bounds,x,z){
 const left=GRID[0]+x*GRID[2],top=GRID[1]+z*GRID[2];
 const fromX=Math.max(0,Math.floor((bounds[0]-left-.001)/8)),toX=Math.min(3,Math.floor((bounds[2]-left+.001)/8));
 const fromZ=Math.max(0,Math.floor((bounds[1]-top-.001)/8)),toZ=Math.min(3,Math.floor((bounds[3]-top+.001)/8));
 if(fromX>toX||fromZ>toZ)return 0; // Only the vegetation padding reached this cell.
 const row=((1<<(toX-fromX+1))-1)<<fromX;
 let mask=0;
 for(let j=fromZ;j<=toZ;j++)mask|=row<<(j*4);
 return mask;
}

/** Vertical excavation reaches the surface, retaining the real floor and XY footprint.
 * Raising the structure above the soil still leaves the ground intact beneath it.
 */
// Metres. Include nearby roots in the lookup, but keep the exact bounds and
// planes in the GPU texture so soil, water and grid cutouts never widen.
const vegetationClearance=1.25;
function prepareExcavation(points,shapes,openTop,pad=0){
  const anchor=points[0],relative=points.map(p=>p.map((v,k)=>v-anchor[k])),shapeKey=JSON.stringify(relative);
  let shape=shapes.get(shapeKey);
  if(!shape){const top=Math.max(...relative.map(p=>p[1]))+1;
   shape=excavationVolume(openTop?[...relative,...relative.map(p=>[p[0],top,p[2]])]:relative);
   // The upward extrusion is open: a height cap is precisely what left soil
   // inside sloped bunker openings. Vertical footprint and lower faces remain.
   if(openTop)shape.planes=shape.planes.filter(p=>p[1]<=0);if(shapes.size>=512)shapes.delete(shapes.keys().next().value);shapes.set(shapeKey,shape);
  }
  const minX=shape.min[0]+anchor[0],maxX=shape.max[0]+anchor[0],minZ=shape.min[2]+anchor[2],maxZ=shape.max[2]+anchor[2];
  if(shape.planes.length<4||maxX<GRID[0]||minX>=GRID[0]+GRID[2]*GRID[3]||maxZ<GRID[1]||minZ>=GRID[1]+GRID[2]*ROWS)return null;
  const x0=Math.max(0,Math.floor((minX-pad-GRID[0])/GRID[2])),x1=Math.min(GRID[3]-1,Math.floor((maxX+pad-GRID[0])/GRID[2]));
  const z0=Math.max(0,Math.floor((minZ-pad-GRID[1])/GRID[2])),z1=Math.min(ROWS-1,Math.floor((maxZ+pad-GRID[1])/GRID[2]));
  // Cell IDs and masks depend only on the prism. Decide coverage before
  // rounding to GPU precision, including cells reached only by root padding.
  const bounds=[minX,minZ,maxX,maxZ],cells=[];
  for(let z=z0;z<=z1;z++)for(let x=x0;x<=x1;x++)cells.push(z*GRID[3]+x,coverageMask(bounds,x,z));
  const data=new Float32Array(8+4*shape.planes.length);
  data.set(bounds);data[4]=shape.planes.length;
  let at=8;
  for(const p of shape.planes){
   data[at++]=p[0];data[at++]=p[1];data[at++]=p[2];
   data[at++]=p[3]-p[0]*anchor[0]-p[1]*anchor[1]-p[2]*anchor[2];
  }
  return {cells,data};
}

// Count references first so each cell can write straight to its final span.
// A moving preview used to allocate 4,200 lists and copy a growing JS array
// into a second float buffer on every pointer update.
function packExcavationGrid(volumes,prepare,allocate=size=>new Float32Array(size),counts=new Uint32Array(GRID[3]*ROWS)){
 const entries=[];
 counts.fill(0);
 let size=counts.length*4,refs=0;
 for(const points of volumes){
  const prepared=prepare(points);
  if(!prepared)continue;
  entries.push(prepared);
  const {cells,data}=prepared;
  size+=data.length;refs+=cells.length*2;
  if(size+refs>MAX_TEXELS*4)throw Error('The terrain excavation mask exceeds its storage budget.');
  for(let i=0;i<cells.length;i+=2)counts[cells[i]]++;
 }
 let next=size;
 const rows=allocate(size+refs);
 for(let cell=0;cell<counts.length;cell++){
  const count=counts[cell];if(!count)continue;
  rows[cell*4]=next/4;rows[cell*4+1]=count;
  counts[cell]=next;next+=count*4;
 }
 let offset=counts.length*4;
 for(const {cells,data} of entries){
  rows.set(data,offset);
  for(let i=0;i<cells.length;i+=2){
   // Spare lanes in the existing header and reference keep the texture size
   // unchanged. A single scalar fetch rejects a whole empty square.
   const cell=cells[i],mask=cells[i+1];
   rows[cell*4+2]|=mask;
   rows[counts[cell]]=offset/4;rows[counts[cell]+1]=mask;counts[cell]+=4;
  }
  offset+=data.length;
 }
 return rows;
}

export function buildExcavationGrid(volumes,ceiling,shapes=new Map(),openTop=true){
 return packExcavationGrid(volumes,points=>prepareExcavation(points,shapes,openTop));
}

// Keep all parts and distance levels of each plant in sync with its root.
// Revisit only occupied cells and cells that need to restore previous cuts.
export function vegetationCutouts(apply){
 const cells=new Map();
 let mask;
 return {
  add(slot,matrix){
   const x=matrix[12],z=matrix[14];
   const key=Math.floor((x-GRID[0])/GRID[2])+','+Math.floor((z-GRID[1])/GRID[2]);
   let cell=cells.get(key);
   if(!cell)cells.set(key,cell={x,z,slots:[],occupied:false});
   cell.slots.push(slot);
   if(mask?.occupied(x,z)){cell.occupied=true;return mask;}
  },
  update(next){
   mask=next;
   for(const cell of cells.values()){
    const active=mask.occupied(cell.x,cell.z);
    if(active||cell.occupied)for(const slot of cell.slots)apply(slot,active?mask:null);
    cell.occupied=active;
   }
  }
 };
}

/** CPU oracle for the exact float32 grid and planes read by both shaders. */
export function excavationGridContains(data,[x,y,z],pad=0){
 const cx=Math.floor((x-GRID[0])/GRID[2]),cz=Math.floor((z-GRID[1])/GRID[2]);
 if(cx<0||cx>=GRID[3]||cz<0||cz>=ROWS)return false;
 const cell=(cz*GRID[3]+cx)*4;
 for(let i=0;i<data[cell+1];i++){
  const offset=data[(data[cell]+i)*4]*4;
  if(x<data[offset]-pad||z<data[offset+1]-pad||x>data[offset+2]+pad||z>data[offset+3]+pad)continue;
  let inside=true;
  for(let p=0;p<data[offset+4];p++){const at=offset+8+p*4;
   const distance=data[at]*x+data[at+1]*y+data[at+2]*z+data[at+3];
   // Only expand horizontally. An elevated floor must not clear plants below it.
   if(distance>0.0001&&(!pad||distance>pad*Math.hypot(data[at],data[at+2])+0.0001)){inside=false;break;}}
  if(inside)return true;
 }
 return false;
}

export function terrainExcavationBit(group='material',textureSlot='groundExcavations'){
 const sample=textureSlot[0].toUpperCase()+textureSlot.slice(1),native=group!=='material',water=textureSlot==='normal',gpu=`
 fn excavationScalar(index:i32,info:vec4<f32>)->f32{
  let pixel=vec2<i32>(index%256,index/256);
  let rgba=${native?'textureLoad(uGroundExcavations,pixel,0)':'sample'+sample+'Direct((vec2<f32>(pixel)+vec2<f32>(0.5))/info.xy)'};
  let bytes=vec4<u32>(round(rgba*255.0));return bitcast<f32>(bytes.x|(bytes.y<<8u)|(bytes.z<<16u)|(bytes.w<<24u));
 }
 fn excavationTexel(index:i32,info:vec4<f32>)->vec4<f32>{return vec4<f32>(excavationScalar(index*4,info),excavationScalar(index*4+1,info),excavationScalar(index*4+2,info),excavationScalar(index*4+3,info));}
 fn excavationContains(p:vec3<f32>,info:vec4<f32>)->bool{
  let grid=(p.xz-vec2<f32>(-1120.0,-960.0))/32.0;
  let cell=vec2<i32>(floor(grid));
  if(any(cell<vec2<i32>(0))||cell.x>=70||cell.y>=60){return false;}
  let subcell=vec2<u32>(fract(grid)*4.0);
  let bit=1u<<(subcell.y*4u+subcell.x);
  let header=(cell.y*70+cell.x)*4;
  if((u32(excavationScalar(header+2,info))&bit)==0u){return false;}
  let start=i32(excavationScalar(header,info))*4;
  let end=start+i32(excavationScalar(header+1,info))*4;
  for(var i=start;i<end;i+=4){
   if((u32(excavationScalar(i+1,info))&bit)==0u){continue;}
   let offset=i32(excavationScalar(i,info));let bounds=excavationTexel(offset,info);
   if(any(p.xz<bounds.xy)||any(p.xz>bounds.zw)){continue;}
   let count=i32(excavationTexel(offset+1,info).x);var inside=true;
   for(var j=0;j<count;j++){let plane=excavationTexel(offset+2+j,info);if(dot(plane.xyz,p)+plane.w>0.0001){inside=false;break;}}
   if(inside){return true;}
  }
  return false;
 }`,gl=`${native?'':'vec4 sample'+sample+'Direct(vec2 uv);'}
 float excavationScalar(int index,vec4 info){
  ivec2 pixel=ivec2(index%256,index/256);vec4 rgba=${native?'texelFetch(uGroundExcavations,pixel,0)':'sample'+sample+'Direct((vec2(pixel)+vec2(0.5))/info.xy)'};
  uvec4 bytes=uvec4(round(rgba*255.0));return uintBitsToFloat(bytes.x|(bytes.y<<8u)|(bytes.z<<16u)|(bytes.w<<24u));
 }
 vec4 excavationTexel(int index,vec4 info){return vec4(excavationScalar(index*4,info),excavationScalar(index*4+1,info),excavationScalar(index*4+2,info),excavationScalar(index*4+3,info));}
 bool excavationContains(vec3 p,vec4 info){
  vec2 grid=(p.xz-vec2(-1120.0,-960.0))/32.0;
  ivec2 cell=ivec2(floor(grid));
  if(any(lessThan(cell,ivec2(0)))||cell.x>=70||cell.y>=60)return false;
  uvec2 subcell=uvec2(fract(grid)*4.0);
  uint bit=1u<<(subcell.y*4u+subcell.x);
  int header=(cell.y*70+cell.x)*4;
  if((uint(excavationScalar(header+2,info))&bit)==0u)return false;
  int start=int(excavationScalar(header,info))*4;
  int end=start+int(excavationScalar(header+1,info))*4;
  for(int i=start;i<end;i+=4){
   if((uint(excavationScalar(i+1,info))&bit)==0u)continue;
   int offset=int(excavationScalar(i,info));vec4 bounds=excavationTexel(offset,info);
   if(any(lessThan(p.xz,bounds.xy))||any(greaterThan(p.xz,bounds.zw)))continue;
   int count=int(excavationTexel(offset+1,info).x);bool inside=true;
   for(int j=0;j<count;j++){vec4 plane=excavationTexel(offset+2+j,info);if(dot(plane.xyz,p)+plane.w>0.0001){inside=false;break;}}
   if(inside)return true;
  }
  return false;
 }`;
 // The framed native water material already uses the complete material row.
 // Its fixed-size stencil texture leaves the shader independent of another uniform.
 const waterHeight=MAX_TEXELS/TEXTURE_WIDTH;
 return {name:water?'nativeWaterStencil':'nativeGroundExcavation:'+group,
  ...(!native&&!water?{textures:[textureSlot]}:{}),
  ...(water?{}:{bindings:{[group]:{excavationInfo:'vec4<f32>',...(native?{uGroundExcavations:'texture_2d<f32>'}:{})}}}),
  gpu:{header:gpu,fragment:{material:water
   ?`if(excavationContains(input.vPosition,vec4<f32>(256.0,${waterHeight}.0,0.0,0.0))){discard;}`
   :`if(excavationContains(input.vPosition,${group}.excavationInfo)){discard;}`}},
  gl:{header:gl,fragment:{material:water
   ?`if(excavationContains(vPosition,vec4(256.0,${waterHeight}.0,0.0,0.0))){discard;}`
   :`if(excavationContains(vPosition,${native?'':'material.'}excavationInfo)){discard;}`}}};
}

/** Exact float32 bytes in an ordinary RGBA8 slot keep both renderer backends compatible. */
export function createTerrainExcavationMask({openTop=true,stableVolumes=false}={}){
 const initialHeight=openTop?128:MAX_TEXELS/TEXTURE_WIDTH;
 let data=new Float32Array(TEXTURE_WIDTH*initialHeight),key='',disposed=false,used=0;const materials=new Set(),shapes=new Map(),info=new Float32Array([TEXTURE_WIDTH,initialHeight,0,0]);
 const prepared=stableVolumes?new WeakMap():null;
 let previousVolumes=[],previousCeiling;
 const prepare=points=>{
  if(!prepared)return prepareExcavation(points,shapes,openTop,openTop?vegetationClearance:0);
  let volume=prepared.get(points);
  if(volume===undefined){volume=prepareExcavation(points,shapes,openTop,openTop?vegetationClearance:0);prepared.set(points,volume);}
  return volume;
 };
 const source=new BufferImageSource({resource:new Uint8Array(data.buffer),width:TEXTURE_WIDTH,height:initialHeight,format:'rgba8unorm',alphaMode:'no-premultiply-alpha',autoGenerateMipmaps:false,scaleMode:'nearest'}),texture=new Texture({source});
 const uniforms=new UniformGroup({excavationInfo:{value:info,type:'vec4<f32>'}}),group=new BindGroup({0:uniforms,1:source});
 const counts=new Uint32Array(GRID[3]*ROWS);
 function allocate(size){
  if(size>data.length){
   let height=source.height;while(height*TEXTURE_WIDTH<size)height*=2;
   data=new Float32Array(TEXTURE_WIDTH*height);
   source.resource=new Uint8Array(data.buffer);source.resize(TEXTURE_WIDTH,height);
   info[1]=height;uniforms.update();
   for(const material of materials)material.data.excavationInfo=info;
  }else data.fill(0,0,used);
  used=size;
  return data;
 }
 // Water2 computes its normals from wave textures, leaving the base PBR normal slot available.
 const textureSlot=openTop?'groundExcavations':'normal';
 const bit=terrainExcavationBit('material',textureSlot);
 return {bit,nativeBit:terrainExcavationBit('excavation'),group,source,info,
  bind(material){if(openTop){materials.add(material);material.data.excavationInfo=info;}material.textures[textureSlot]=texture;},
  set(volumes,ceiling){
   if(disposed)return false;
   // Canvas snapshots replace only the moved prisms. Preserve the packed
   // planes for stationary prisms, even when insertion changes their offsets.
   if(stableVolumes&&ceiling===previousCeiling&&volumes.length===previousVolumes.length&&volumes.every((volume,i)=>volume===previousVolumes[i]))return false;
   const nextKey=stableVolumes?'':JSON.stringify([volumes,ceiling]);
   if(!stableVolumes&&key===nextKey)return false;
   packExcavationGrid(volumes,prepare,allocate,counts);
   source.update();key=nextKey;
   if(stableVolumes){previousVolumes=volumes.slice();previousCeiling=ceiling;}
   return true;
  },
  contains(point){return !disposed && excavationGridContains(data,point);},
  clearsVegetation(point,radius=vegetationClearance){
   return !disposed && excavationGridContains(data,point,Math.min(radius,vegetationClearance));
  },
  occupied(x,z){
   const col=Math.floor((x-GRID[0])/GRID[2]),row=Math.floor((z-GRID[1])/GRID[2]);
   return !disposed && col>=0 && col<GRID[3] && row>=0 && row<ROWS && data[(row*GRID[3]+col)*4+1]>0;
  },
  get bytes(){return data.byteLength;},
  destroy(){if(disposed)return;disposed=true;previousVolumes=[];materials.clear();shapes.clear();group.destroy();uniforms.buffer?.destroy();texture.destroy(true);data=null;}
 };
}
