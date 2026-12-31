import {createContourFilter} from './terrain-contour-filter.mjs';
import {buildTerrainLod,terrainDistance,terrainGeometryStep,terrainIndexLength16,TERRAIN_GEOMETRY_STEPS} from './terrain-geometry-lod.mjs';
import {terrainGeometryBudgetFor} from './terrain-geometry-budget.mjs';

export function terrainLodAllocation(components,step,contours=false,compact=false){
 let vertices=0,triangles=0;
 for(const c of components){
  const n=Math.ceil((c.size-1)/step)+1;
  vertices+=n*n+(step>1?8*n:0);
  triangles+=2*(n-1)**2+(step>1?8*(n-1):0);
 }
 const shortLength=terrainIndexLength16(components,step,vertices,triangles,{compact});
 return {vertices,triangles,bytes:vertices*(contours?28:24)+(shortLength?shortLength*2:triangles*12)};
}

/** Exact source bounds include tilted/warped and overlapping components. */
export async function partitionTerrain(meta,source,{size=256,signal,yieldWork=()=>new Promise(r=>setTimeout(r,0))}={}){
 const groups=new Map();let slice=performance.now();
 for(const c of meta.components){
  signal?.throwIfAborted();if(!Number.isInteger(c.size)||c.size<2||!Number.isInteger(c.offset)||c.offset<0||(c.offset+c.size*c.size)*3>source.length)throw Error('Invalid terrain component');
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];for(let i=c.offset*3,end=(c.offset+c.size*c.size)*3;i<end;i+=3)for(let k=0;k<3;k++){min[k]=Math.min(min[k],source[i+k]);max[k]=Math.max(max[k],source[i+k]);}
  const a=c.offset*3,b=(c.offset+c.size-1)*3,d=(c.offset+(c.size-1)*c.size)*3;
  const spacing=Math.min(Math.hypot(source[b]-source[a],source[b+2]-source[a+2]),Math.hypot(source[d]-source[a],source[d+2]-source[a+2]))/(c.size-1)||1;
  const skirt=Math.max(8,64*Math.max(Math.hypot(source[b]-source[a],source[b+2]-source[a+2]),Math.hypot(source[d]-source[a],source[d+2]-source[a+2]))/(c.size-1));
  const key=Math.floor((min[0]+max[0])/2/size)+','+Math.floor((min[2]+max[2])/2/size);let chunk=groups.get(key);
  if(!chunk){chunk={key,components:[],bounds:{min:[Infinity,Infinity,Infinity],max:[-Infinity,-Infinity,-Infinity]},spacing:Infinity};groups.set(key,chunk);}
  chunk.components.push(c);chunk.spacing=Math.min(chunk.spacing,spacing);for(let k=0;k<3;k++){chunk.bounds.min[k]=Math.min(chunk.bounds.min[k],min[k]-(k===1?skirt:0));chunk.bounds.max[k]=Math.max(chunk.bounds.max[k],max[k]);}
  if(performance.now()-slice>4){await yieldWork();signal?.throwIfAborted();slice=performance.now();}
 }
 let indexStart=0;for(const chunk of groups.values()){chunk.indexStart=indexStart;chunk.indexCount=terrainLodAllocation(chunk.components,32).triangles*3;indexStart+=chunk.indexCount;}
 return [...groups.values()];
}

/** Transform world frustum planes into metres/Y-up once per region. */
export function nativeTerrainPlanes(planes,frame,out=new Float64Array(24)){
 if(!planes||planes.length!==24)return null;
 for(let i=0;i<24;i+=4){const a=planes[i],b=planes[i+1],c=planes[i+2],d=planes[i+3];if(!Number.isFinite(a+b+c+d))return null;if(frame){out[i]=a*frame[2];out[i+1]=c*frame[2];out[i+2]=b*frame[2];out[i+3]=d+a*frame[0]+b*frame[1];}else{out[i]=a;out[i+1]=b;out[i+2]=c;out[i+3]=d;}}
 return out;
}
export function terrainBoundsVisible(bounds,planes){
 if(!planes)return true;
 for(let i=0;i<24;i+=4){const a=planes[i],b=planes[i+1],c=planes[i+2];const reach=a*(a>=0?bounds.max[0]:bounds.min[0])+b*(b>=0?bounds.max[1]:bounds.min[1])+c*(c>=0?bounds.max[2]:bounds.min[2])+planes[i+3];if(reach<-.01)return false;}return true;
}

// A resident region keeps all its vertices, even when only a few components
// intersect the camera. Bounds come from the actual rendered positions. A
// component can be warped, rotated or stored out of order in the source.
function terrainComponentRanges(){
 const components=[],ranges=[];
 let nextIndex=0;
 function add(positions,baseVertex,endVertex,count){
  let x0=Infinity,y0=Infinity,z0=Infinity,x1=-Infinity,y1=-Infinity,z1=-Infinity;
  for(let i=baseVertex*3,end=endVertex*3;i<end;i+=3){
   const x=positions[i],y=positions[i+1],z=positions[i+2];
   x0=Math.min(x0,x);y0=Math.min(y0,y);z0=Math.min(z0,z);
   x1=Math.max(x1,x);y1=Math.max(y1,y);z1=Math.max(z1,z);
  }
  components.push({min:[x0,y0,z0],max:[x1,y1,z1],start:nextIndex,count,baseVertex});
  nextIndex+=count;
 }
 function append(result,geometry,capacity,planes,stats){
  const repeat=capacity<nextIndex,first=result.length;
  let previousEnd=-1,range,visible=0,indices=0;
  for(const component of components){
   if(planes&&!terrainBoundsVisible(component,planes))continue;
   // Combine adjacent source components without copying or uploading indices.
   // WebGL uses an absolute index offset. WebGPU can restart a shared template
   // at any component by offsetting its vertex fetches instead.
   if(component.start!==previousEnd||range.size+component.count>capacity){
    range=ranges[result.length-first]??={geometry,start:0,baseVertex:0,size:0};
    range.start=repeat?0:component.start;
    range.baseVertex=repeat?component.baseVertex:0;
    range.size=0;
    result.push(range);
   }
   range.size+=component.count;previousEnd=component.start+component.count;
   visible++;indices+=component.count;
  }
  if(indices===capacity&&result.length===first+1&&!range.baseVertex)result[first]=geometry;
  if(stats){stats.visibleChunks=visible;stats.draws=result.length;stats.triangles=indices/3;}
  return indices/3;
 }
 return {add,append,get count(){return components.length;}};
}

const jobs=[];let working=false;
function enqueue(run,priority,signal){return new Promise((resolve,reject)=>{
 const job={run,priority,resolve,reject,signal};const abort=()=>{const index=jobs.indexOf(job);if(index>=0){jobs.splice(index,1);signal.removeEventListener('abort',abort);reject(signal.reason);}};job.abort=abort;jobs.push(job);signal.addEventListener('abort',abort,{once:true});queueMicrotask(pump);
});}
async function pump(){if(working)return;working=true;try{while(jobs.length){jobs.sort((a,b)=>b.priority-a.priority);const job=jobs.shift();job.signal.removeEventListener('abort',job.abort);try{job.signal.throwIfAborted();job.resolve(await job.run());}catch(error){job.reject(error);}}}finally{working=false;}}

/** Chunked direct draws share one material, exact source heights and coarse
 * vertex buffers. Off-screen detail can be evicted without removing relief. */
export function createChunkedTerrainLod({meta,source,create,release,createView,releaseView,apply,signal,frame,renderer,contours:filterContours=false,adaptive=true,indexedDraws=true,frustumCulling=true,budget=terrainGeometryBudgetFor(renderer),build=buildTerrainLod,now=()=>performance.now()}){
 const contours=filterContours?createContourFilter(meta.components,source):null;
 const compact=!!(indexedDraws&&renderer?.gpu);
 let chunks=[],base,baseMesh,releaseBase,disposed=false,pending,lastUpdate=-Infinity;const work=new Set();
 let resident=!adaptive&&indexedDraws?terrainComponentRanges():null;
 function track(task){work.add(task);void task.then(()=>work.delete(task),()=>work.delete(task));return task;}
 const planeScratch=new Float64Array(24),drawPlaneScratch=new Float64Array(24);
 // Pixi updates the frustum in place. Reuse only the most recent draw list
 // for an identical native frustum and the same set of active geometries.
 const lastPlanes=new Float64Array(24);
 let lastDraws=null;
 function sameFrustum(planes){
  for(let i=0;i<24;i++)if(lastPlanes[i]!==planes[i])return false;
  return true;
 }
 const stats={step:32,chunks:0,visibleChunks:0,detailChunks:0,draws:0,triangles:0,residentTriangles:0,bytes:0,cachedBytes:0,cacheHits:0,pending:false,error:null,budget:budget.stats};
 const abort=()=>{pending?.controller.abort(signal?.reason);};signal?.addEventListener('abort',abort,{once:true});
 function drop(chunk,key='fine'){
  const mesh=chunk[key];
  if(!mesh)return;
  if(key==='fine')lastDraws=null;
  chunk[key]=null;
  release(mesh.geometry);
  mesh.token.release();
 }
 // A reverse zoom can immediately reuse the previous detail level, including its
 // GPU buffers. Keep it in the same renderer budget, behind all visible detail.
 function activate(chunk,next){
  lastDraws=null;
  const old=chunk.fine;
  chunk.fine=next;
  next.token.touch(chunk.priority);
  chunk.spare=old;
  old?.token.touch(0);
  chunk.retryAt=next.step===chunk.wanted?0:now()+1000;
  stats.error=null;
 }
 function snapshot(){
  let count=0,step=32,triangles=baseMesh?.triangles||0,bytes=(baseMesh?.bytes||0)+(baseMesh?.indices.byteLength||0),cachedBytes=0;
  for(const {fine,spare} of chunks){
   if(fine){count++;step=Math.min(step,fine.step);triangles+=fine.triangles;bytes+=fine.bytes;}
   if(spare){triangles+=spare.triangles;cachedBytes+=spare.bytes;}
  }
  stats.detailChunks=count;stats.step=step;stats.residentTriangles=triangles;stats.bytes=bytes+cachedBytes;stats.cachedBytes=cachedBytes;stats.pending=!!pending;
 }
 async function initialize(){
  if(!adaptive){
   baseMesh=await build(meta,source,1,{signal,contours,repeatGrid:!!(resident&&renderer?.gpu),onComponent:resident?.add});
   signal?.throwIfAborted();if(disposed)throw new DOMException('Terrain retired','AbortError');
   base=create(baseMesh);
   const count=resident?.count||1;
   Object.assign(stats,{step:1,chunks:count,visibleChunks:count,detailChunks:count,draws:Math.ceil(baseMesh.triangles*3/baseMesh.indices.length)||1,triangles:baseMesh.triangles,residentTriangles:baseMesh.triangles,bytes:baseMesh.bytes});
   apply(base);return base;
  }
  chunks=await partitionTerrain(meta,source,{signal});if(disposed)throw new DOMException('Terrain retired','AbortError');
  baseMesh=await build({...meta,components:chunks.flatMap(c=>c.components)},source,32,{signal,contours});signal?.throwIfAborted();if(disposed)throw new DOMException('Terrain retired','AbortError');
  base=create(baseMesh);
  for(const chunk of chunks){chunk.view=createView(base,baseMesh.indices.subarray(chunk.indexStart,chunk.indexStart+chunk.indexCount),chunk.bounds);chunk.wanted=chunk.candidate=32;chunk.since=0;chunk.retryAt=0;chunk.priority=0;}
  releaseBase=budget.retainBase(baseMesh.bytes+baseMesh.indices.byteLength);stats.chunks=chunks.length;snapshot();apply(base);return base;
 }
 function request(chunk){
  const controller=new AbortController(),job={chunk,controller,step:chunk.wanted};pending=job;snapshot();
  const run=async()=>{
   controller.signal.throwIfAborted();let step=job.step,token,allocation;
   const evict=()=>{
    controller.abort();
    if(chunk.fine?.token===token)drop(chunk);
    if(chunk.spare?.token===token)drop(chunk,'spare');
    snapshot();
   };
   while(step<32){allocation=terrainLodAllocation(chunk.components,step,contours,compact);token=budget.reserve(allocation.bytes,chunk.priority,evict);if(token)break;step=TERRAIN_GEOMETRY_STEPS[TERRAIN_GEOMETRY_STEPS.indexOf(step)+1];}
   if(!token||chunk.fine?.step===step){token?.release();chunk.retryAt=now()+1000;return;}
   const ranges=indexedDraws&&chunk.components.length>1?terrainComponentRanges():null;
   try{const mesh=await build({...meta,components:chunk.components},source,step,{signal:controller.signal,contours,compact,onComponent:ranges?.add});controller.signal.throwIfAborted();signal?.throwIfAborted();if(disposed)throw new DOMException('Terrain retired','AbortError');
    const geometry=create(mesh);if(!token.commit()){release(geometry);throw new DOMException('Terrain allocation retired','AbortError');}
    drop(chunk,'spare');
    activate(chunk,{geometry,step,bytes:mesh.bytes,triangles:mesh.triangles,indexCount:mesh.indices.length,token,ranges});
   }catch(error){token.release();throw error;}
  };
  track(enqueue(run,chunk.priority,controller.signal).catch(error=>{if(error?.name!=='AbortError'){stats.error=String(error);chunk.retryAt=now()+10000;}}).finally(()=>{if(pending===job)pending=null;snapshot();}));
 }
 return {stats,initialize:()=>track(initialize()),get frustumCulling(){return frustumCulling;},set frustumCulling(value){frustumCulling=value;},
  update(camera,visible=true,topo=false){
   if(!adaptive||disposed||!base||!camera?.position)return;const time=now();if(time-lastUpdate<50)return;lastUpdate=time;
   const planes=nativeTerrainPlanes(camera.planes,frame,planeScratch);
   let candidate;
   for(const chunk of chunks){const onScreen=visible&&terrainBoundsVisible(chunk.bounds,planes),distance=onScreen?terrainDistance(chunk.bounds,camera.position):0;chunk.priority=onScreen?1/(1+distance):0;
    // A coarse silhouette is sufficient for shading but erases hills and
    // inlets from contour maps. Keep filtered detail within the same budget.
    const wanted=onScreen?Math.min(topo?2:32,terrainGeometryStep(camera,chunk.bounds,chunk.spacing,distance)):32;
    chunk.wanted=wanted;chunk.fine?.token.touch(chunk.priority);
    if(wanted!==chunk.candidate){chunk.candidate=wanted;chunk.since=time;if(pending?.chunk===chunk&&pending.step!==wanted)pending.controller.abort();}
    // A return to the same resolution needs neither a rebuild nor the
    // refinement delay. Normal zoom changes still use hysteresis.
    if(!chunk.fine&&chunk.spare?.step===wanted){activate(chunk,chunk.spare);stats.cacheHits++;continue;}
    if(time-chunk.since<(wanted<(chunk.fine?.step||32)?200:800))continue;
    if(wanted===32){
     // Only cache detail that left the frustum. Zooming out or explicitly
     // hiding the terrain still releases detail, as does region retirement.
     if(visible&&!onScreen&&compact){
      if(chunk.fine){
       drop(chunk,'spare');
       lastDraws=null;chunk.spare=chunk.fine;chunk.fine=null;
      }
      if(chunk.spare?.token.park())continue;
     }
     drop(chunk);drop(chunk,'spare');continue;
    }
    if(chunk.spare?.step===wanted){activate(chunk,chunk.spare);stats.cacheHits++;continue;}
    if(chunk.fine?.step!==wanted&&time>=chunk.retryAt&&(!candidate||chunk.priority>candidate.priority))candidate=chunk;
   }
   if(!pending&&candidate)request(candidate);
   snapshot();
  },
  getDraws(worldPlanes){
   if(disposed||!base)return[];
   const planes=frustumCulling?nativeTerrainPlanes(worldPlanes,frame,drawPlaneScratch):null;
   if(planes&&lastDraws&&sameFrustum(planes))return lastDraws;
   lastDraws=null;
   if(planes)lastPlanes.set(planes);
   if(!adaptive){
    if(resident?.count){
     const draws=[];
     resident.append(draws,base,baseMesh.indices.length,planes,stats);
     if(planes)lastDraws=draws;
     return draws;
    }
    const visible=terrainBoundsVisible({min:meta.min,max:meta.max},planes);
    stats.visibleChunks=stats.draws=visible?1:0;stats.triangles=visible?baseMesh.triangles:0;return visible?[base]:[];
   }
   const draws=[];
   let triangles=0,coarse=true,visibleChunks=0;
   for(const chunk of chunks){
    if(!terrainBoundsVisible(chunk.bounds,planes))continue;
    if(chunk.fine)coarse=false;
    const fine=chunk.fine;
    if(fine?.ranges?.count===chunk.components.length&&(planes||fine.indexCount<fine.triangles*3)){
     const rendered=fine.ranges.append(draws,fine.geometry,fine.indexCount,planes);
     if(!rendered)continue;
     triangles+=rendered;
    }else{
     triangles+=fine?.triangles||chunk.indexCount/3;
     draws.push(fine?.geometry||chunk.view);
    }
    visibleChunks++;
   }
   stats.visibleChunks=visibleChunks;
   if(coarse&&draws.length===chunks.length){draws.length=1;draws[0]=base;}
   stats.draws=draws.length;stats.triangles=triangles;
   if(planes)lastDraws=draws;
   return draws;
  },
  async whenDisposed(){while(work.size)await Promise.allSettled([...work]);},
  destroy(){if(disposed)return;disposed=true;lastDraws=null;signal?.removeEventListener('abort',abort);pending?.controller.abort();for(const chunk of chunks){drop(chunk);drop(chunk,'spare');if(chunk.view)releaseView(chunk.view);}if(base)release(base);releaseBase?.();base=null;baseMesh=null;resident=null;chunks=[];snapshot();}
 };
}
