import {nativeTerrainPlanes} from './terrain-chunks.mjs';

// Unreal supplies density per 100 square metres and a weight at each
// landscape vertex. Reproduce the distribution with stable local sampling,
// without requiring Unreal's runtime random stream or a hex-wide point list.
const side=4;
const reach=96;
const radius=Math.ceil(reach/side);
function fade(start,end,d){
 const t=Math.max(0,Math.min(1,(d-start)/(end-start)));
 return 1-t*t*(3-2*t);
}
function visible(planes,x,y,z,margin){
 if(planes)for(let i=0;i<24;i+=4){
  if(planes[i]*x+planes[i+1]*y+planes[i+2]*z+planes[i+3]<-margin)return false;
 }
 return true;
}
function rng(seed){
 return ()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296;};
}
function weight(cell,x,y){
 const {size:n,step}=cell;
 const u=(x-cell.x)/step,v=(y-cell.y)/step;
 if(u<0||v<0||u>=n-1||v>=n-1)return 0;
 const w=cell.values??=Uint8Array.from(atob(cell.weights),c=>c.charCodeAt(0));
 const i=Math.floor(u),j=Math.floor(v),a=u-i,b=v-j,k=j*n+i;
 return ((1-b)*((1-a)*w[k]+a*w[k+1])+b*((1-a)*w[k+n]+a*w[k+n+1]))/255;
}
export function grassPatches({cells,varieties},sample,density='full',frame=null){
 const buckets=new Map(),factor=density==='minimal'?.15:density==='reduced'?.5:1;
 for(const c of cells){
  const span=c.step*(c.size-1);
  for(let i=Math.floor(c.x/64);i<Math.ceil((c.x+span)/64);i++)
   for(let j=Math.floor(c.y/64);j<Math.ceil((c.y+span)/64);j++){
    const k=i+4096*j;
    if(!buckets.has(k))buckets.set(k,[]);
    buckets.get(k).push({...c});
   }
 }
 function build(tx,ty){
  const ox=tx*side,oy=ty*side,rows=[];
  const list=buckets.get(Math.floor(ox/64)+4096*Math.floor(oy/64))??[];
  for(const c of list){
   const span=c.step*(c.size-1);
   if(ox>=c.x+span||oy>=c.y+span||ox+side<=c.x||oy+side<=c.y)continue;
   for(const v of varieties[c.layer]){
    let seed=Math.imul(tx,73856093)^Math.imul(ty,19349663);
    for(const ch of c.layer+v.path)seed=Math.imul(seed^ch.charCodeAt(0),16777619);
    const rand=rng(seed),count=Math.floor(v.density*side*side/100+rand());
    for(let i=0;i<count;i++){
     const x=ox+side*rand(),y=oy+side*rand(),chance=rand(),angle=v.rotate?rand()*Math.PI*2:0;
     const s=v.scale.Min+rand()*(v.scale.Max-v.scale.Min);
     const fade=rand();
     if(chance>=factor*weight(c,x,y))continue;
     const z=-y;
     if(Math.abs(z)>945||Math.abs(x)+Math.abs(z)*.577777778>1092)continue;
     const h=sample(x,z);
     if(h==null||!Number.isFinite(h))continue;
     const a=Math.cos(angle)*s,b=Math.sin(angle)*s;
     rows.push({path:v.path,point:[x,h,z],matrix:[a,0,b,0,0,s,0,0,-b,0,a,0,x,h,z,1],chance:fade});
    }
   }
  }
  return rows;
 }
 // Use the terrain's region-local frustum. A small guard band covers blade
 // width, wind and camera movement between selections.
 const scratch=new Float64Array(24),previous=new Float64Array(24);
 const bins=Array.from({length:128},()=>[]);
 // Landscape grass compares selection identity to skip unchanged uploads.
 // Alternate two lists so the last selection stays valid during an update.
 let spare=null;
 let cache=new Map(),rows=null,lastX,lastZ,lastSpan,hadPlanes=false;
 return camera=>{
  const [x,y,z]=camera.position;
  const ortho=camera.orthographicHeight;
  const span=ortho||Math.abs(y-(sample(x,z)??0));
  if(!Number.isFinite(span)||span>=reach){
   if(rows){cache.clear();rows=spare=null;for(const bin of bins)bin.length=0;}
   return null;
  }
  const planes=nativeTerrainPlanes(camera.planes,frame,scratch);
  const scale=frame?.[2]??1;
  let moved=false;
  if(planes)for(let i=0;i<24;i++){
   if(Math.abs(planes[i]-previous[i])>scale*(i%4===3 ? .8 : .01)){moved=true;break;}
  }
  if(rows&&hadPlanes===!!planes&&!moved&&Math.abs(span-lastSpan)<1.25
     &&Math.hypot(x-lastX,z-lastZ)<(planes ? .8 : 2))return rows;
  if(planes)previous.set(planes);
  hadPlanes=!!planes;lastX=x;lastZ=z;lastSpan=span;
  const next=new Map(),selection=spare||[],cx=Math.floor(x/side),cy=Math.floor(-z/side);
  let count=0;
  for(let i=cx-radius;i<=cx+radius;i++)for(let j=cy-radius;j<=cy+radius;j++){
   const mx=(i+.5)*side,mz=-(j+.5)*side;
   if((mx-x)**2+(mz-z)**2>(reach+3)**2)continue;
   const k=i+4096*j;
   let patch=cache.get(k);
   if(!patch){
    if(!buckets.has(Math.floor(i*side/64)+4096*Math.floor(j*side/64)))continue;
    const h=sample(mx,mz);
    if(h!=null&&!visible(planes,mx,h,mz,12*scale))continue;
    patch=build(i,j);
   }
   next.set(k,patch);
   for(const item of patch){
    const [px,py,pz]=item.point;
    if(!visible(planes,px,py,pz,2*scale))continue;
    const d2=(px-x)**2+(pz-z)**2+(ortho?0:(py-y)**2);
    if(d2>=reach*reach)continue;
    // Stable per-tuft thresholds thin distant grass progressively. Interleave
    // patches by score so a full mesh pool can't cut a hard edge across a field.
    const distance=Math.sqrt(d2);
    const coverage=fade(24,reach,distance)*fade(54,reach,span)/(1+d2/900);
    if(item.chance>=coverage)continue;
    const score=item.chance/coverage;
    const size=fade(.65,1,score)*fade(45,reach,distance)*fade(66,reach,span);
    if(size>.01){
     const row=selection[count++]??{};
     row.point=item.point;row.matrix=item.matrix;row.path=item.path;row.fade=size;
     bins[Math.floor(score*bins.length)].push(row);
    }
   }
  }
  cache=next;
  spare=rows;rows=selection;
  let index=0;
  for(const bin of bins){for(const row of bin)rows[index++]=row;bin.length=0;}
  rows.length=index;
  return rows;
 };
}
