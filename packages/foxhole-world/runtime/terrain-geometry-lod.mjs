
// Display geometry only. Ground queries keep the original landscape triangles.
export const TERRAIN_GEOMETRY_STEPS=[1,2,4,8,16,32];
const axisFor=(size,step)=>{const axis=[];for(let i=0;i<size-1;i+=step)axis.push(i);axis.push(size-1);return axis;};
const yieldTask=()=>new Promise(resolve=>setTimeout(resolve,0));

export function terrainDistance({min,max},p){
 return Math.hypot(Math.max(min[0]-p[0],0,p[0]-max[0]),
  Math.max(min[1]-p[1],0,p[1]-max[1]),Math.max(min[2]-p[2],0,p[2]-max[2]));
}

export function terrainGeometryStep(camera,bounds,spacing=1,distance){
 if(!camera?.position||!(camera.height>0))return 32;
 let metresPerPixel;
 if(camera.orthographicHeight>0)metresPerPixel=camera.orthographicHeight/camera.height;
 else{distance??=terrainDistance(bounds,camera.position);metresPerPixel=2*Math.max(.1,distance)*Math.tan((camera.fov||45)*Math.PI/360)/camera.height;}
 const wanted=2*metresPerPixel/Math.max(.001,spacing);
 for(let i=TERRAIN_GEOMETRY_STEPS.length-1;i>0;i--){
  if(TERRAIN_GEOMETRY_STEPS[i]<=wanted)return TERRAIN_GEOMETRY_STEPS[i];
 }
 return 1;
}

// WebGPU can restart a full grid template with baseVertex. A mixed or
// skirted mesh can still use 16-bit indices if every vertex fits directly.
export function terrainIndexLength16(components,step,vertices,triangles,{repeatGrid,compact}){
 if(compact&&vertices<=65536)return triangles*3;
 const firstSize=components[0]?.size;
 if(!(repeatGrid||compact)||step!==1||!firstSize||firstSize>256||!components.every(c=>c.size===firstSize))return 0;
 return Math.min(components.length,Math.floor(65536/(firstSize*firstSize)))*6*(firstSize-1)**2;
}

/** Preserve component transforms, the final row/column and native fine topology. */
export async function buildTerrainLod(meta,source,step,{signal,yieldWork=yieldTask,repeatGrid=false,compact=false,onComponent,contours=null}={}){
 if(!TERRAIN_GEOMETRY_STEPS.includes(step))throw Error('Invalid terrain geometry step');
 let vertices=0,triangles=0,packedPositions=step===1&&source instanceof Float32Array;
 for(const c of meta.components){
  if(!Number.isInteger(c.size)||c.size<2||c.offset<0||(c.offset+c.size*c.size)*3>source.length)throw Error('Invalid terrain component');
  packedPositions&&=c.offset===vertices;
  const n=Math.ceil((c.size-1)/step)+1;vertices+=n*n+(step>1?8*n:0);triangles+=2*(n-1)**2+(step>1?8*(n-1):0);
 }
 // In source order, the full-detail render geometry and height sampler can
 // read the same positions. Reordered chunks and meshes with skirts copy.
 packedPositions&&=source.length===vertices*3;
 const shortLength=terrainIndexLength16(meta.components,step,vertices,triangles,{repeatGrid,compact});
 const indices=shortLength?new Uint16Array(shortLength):new Uint32Array(triangles*3);
 const repeat=indices.length<triangles*3;
 const positions=packedPositions?source:new Float32Array(vertices*3),normals=new Float32Array(vertices*3);let vo=0,io=0,slice=performance.now();
 const heights=contours?new Float32Array(vertices):null;
 let axis=[],lastSize;
 for(const c of meta.components){
  signal?.throwIfAborted();
  const size=c.size,rowStride=3*size,base=vo;
  if(size!==lastSize){axis=axisFor(size,step);lastSize=size;}
  const n=axis.length;
  // At overview LOD the mesh already skips more samples than the
  // filter radius. Avoid reading the full landscape for its coarse preview.
  if(heights&&step<=2)contours(c,axis,heights,base);
  // Neighbours are always one native sample away, even on decimated grids.
  // Compute offsets once rather than indexing the component for every scalar.
  for(let j=0;j<n;j++){
   const y=axis[j],row=c.offset*3+y*rowStride;
   const previous=y===0?0:rowStride,next=y===size-1?0:rowStride;
   for(let i=0;i<n;i++){
    const x=axis[i],src=row+x*3,p=vo++*3;
    if(heights&&step>2)heights[vo-1]=source[src+1];
    if(!packedPositions){
     positions[p]=source[src];positions[p+1]=source[src+1];positions[p+2]=source[src+2];
    }
    const x0=x===0?src:src-3,x1=x===size-1?src:src+3,y0=src-previous,y1=src+next;
    const ux=source[x1]-source[x0],uy=source[x1+1]-source[x0+1],uz=source[x1+2]-source[x0+2];
    const vx=source[y1]-source[y0],vy=source[y1+1]-source[y0+1],vz=source[y1+2]-source[y0+2];
    const nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;
    let len=Math.sqrt(nx*nx+ny*ny+nz*nz);
    if(ny<0)len=-len;
    normals[p]=len?nx/len:0;normals[p+1]=len?ny/len:1;normals[p+2]=len?nz/len:0;
   }
  }
  const firstIndex=io;
  if(io<indices.length)for(let y=0;y<n-1;y++)for(let x=0;x<n-1;x++){const a=base+y*n+x,b=a+1,d=a+n,e=d+1;indices[io++]=a;indices[io++]=b;indices[io++]=d;indices[io++]=b;indices[io++]=e;indices[io++]=d;}
  if(step>1){
   const at=(x,y,k)=>source[(c.offset+y*size+x)*3+k];
   const cell=Math.max(Math.hypot(at(c.size-1,0,0)-at(0,0,0),at(c.size-1,0,2)-at(0,0,2)),Math.hypot(at(0,c.size-1,0)-at(0,0,0),at(0,c.size-1,2)-at(0,0,2)))/(c.size-1),depth=Math.max(8,2*step*cell);
   const edges=[axis.map((_,i)=>base+i),axis.map((_,i)=>base+i*n+n-1),axis.map((_,i)=>base+(n-1)*n+n-1-i),axis.map((_,i)=>base+(n-1-i)*n)];
   for(const edge of edges){const start=vo;for(const id of edge){const from=id*3,top=vo++*3,bottom=vo++*3;for(let k=0;k<3;k++){positions[top+k]=positions[bottom+k]=positions[from+k];normals[top+k]=normals[bottom+k]=normals[from+k];}positions[bottom+1]-=depth;if(heights){heights[top/3]=heights[id];heights[bottom/3]=heights[id]-depth;}}for(let i=0;i<n-1;i++){const a=start+i*2;indices[io++]=a;indices[io++]=a+1;indices[io++]=a+2;indices[io++]=a+2;indices[io++]=a+1;indices[io++]=a+3;}}
  }
  // A repeated grid omits later index copies. Skirted grids include extra
  // vertices below the surface which must participate in visibility tests.
  onComponent?.(positions,base,vo,repeat?6*(n-1)**2:io-firstIndex);
  if(performance.now()-slice>4){await yieldWork();signal?.throwIfAborted();slice=performance.now();}
 }
 return {positions,normals,indices,heights,step,triangles,bytes:positions.byteLength+normals.byteLength+indices.byteLength+(heights?.byteLength??0)};
}

// Serialize display refinements so several camera updates cannot allocate fine
// meshes at once. Every build cooperatively yields and can be retired mid-build.
let queue=Promise.resolve();
export function createTerrainGeometryLod({meta,source,create,release,apply,signal,build=buildTerrainLod,now=()=>performance.now()}){
 const bounds={min:meta.min,max:meta.max};let spacing=1;
 if(meta.components.length){const c=meta.components[0],a=c.offset*3,b=(c.offset+c.size-1)*3;spacing=Math.hypot(source[b]-source[a],source[b+2]-source[a+2])/(c.size-1)||1;}
 let base,current,pending,disposed=false,candidate=32,since=0,retryAt=0;
 const stats={step:32,triangles:0,bytes:0,pending:false,error:null};
 const cancelled=()=>{signal?.throwIfAborted();if(disposed)throw new DOMException('Terrain retired','AbortError');};
 function request(step){
  if(disposed||pending||current?.step===step)return pending?.promise||Promise.resolve(current?.geometry);
  const lifetime=new AbortController(),abort=()=>lifetime.abort(signal?.reason);signal?.addEventListener('abort',abort,{once:true});
  const job={step,lifetime};pending=job;stats.pending=true;
  const work=async()=>{cancelled();lifetime.signal.throwIfAborted();const mesh=step===32&&base?null:await build(meta,source,step,{signal:lifetime.signal});cancelled();lifetime.signal.throwIfAborted();const next=mesh?{geometry:create(mesh),step,triangles:mesh.triangles,bytes:mesh.bytes}:base;const old=current;if(step===32)base=next;current=next;apply(next.geometry);Object.assign(stats,{step,triangles:next.triangles,bytes:next.bytes,error:null});if(old&&old!==base&&old!==next)release(old.geometry);return next.geometry;};
  job.promise=queue.then(work);queue=job.promise.catch(()=>{});
  job.promise=job.promise.catch(error=>{if(error.name!=='AbortError'){stats.error=String(error);retryAt=now()+10000;}throw error;}).finally(()=>{signal?.removeEventListener('abort',abort);if(pending===job){pending=null;stats.pending=false;}});
  return job.promise;
 }
 return {stats,initialize:()=>request(32),update(camera,visible=true){
  if(disposed||!current)return;const wanted=visible?terrainGeometryStep(camera,bounds,spacing):32,time=now();
  if(wanted!==candidate){candidate=wanted;since=time;if(pending&&pending.step!==wanted)pending.lifetime.abort();}
  if(wanted!==current.step&&!pending&&time>=retryAt&&time-since>=(wanted<current.step?200:800))void request(wanted).catch(()=>{});
 },destroy(){if(disposed)return;disposed=true;pending?.lifetime.abort();if(current&&current!==base)release(current.geometry);if(base)release(base.geometry);current=base=null;}};
}
