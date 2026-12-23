// Unreal supplies density per 100 square metres and a weight at each
// landscape vertex. Reproduce the distribution with stable local sampling,
// without requiring Unreal's runtime random stream or a hex-wide point list.
const side=4;
// Visit the nearest tiles first when a dense patch exhausts the draw budget.
const offsets=[];
for(let i=-7;i<=7;i++)for(let j=-7;j<=7;j++){
 const d=Math.hypot(i,j);
 if(d<7)offsets.push([i,j,d]);
}
offsets.sort((a,b)=>a[2]-b[2]);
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
export function grassPatches({cells,varieties},sample,density='full'){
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
 let cache=new Map(),lastKey='',rows=null;
 return camera=>{
  const [x,y,z]=camera.position;
  const h=sample(x,z)??0;
  const span=camera.orthographicHeight||Math.abs(y-h);
  if(!Number.isFinite(span)||span>80){cache.clear();lastKey='';return null;}
  const cx=Math.floor(x/side),cy=Math.floor(-z/side),level=Math.floor(span/20);
  const key=cx+','+cy+','+level;
  if(key===lastKey)return rows;
  lastKey=key;
  const next=new Map();
  rows=[];
  for(const [i,j,d] of offsets){
   const k=(cx+i)+4096*(cy+j);
   const patch=cache.get(k)??build(cx+i,cy+j);
   next.set(k,patch);
   const keep=Math.min(1,(7-d)/3)/(1+level);
   for(const item of patch)if(item.chance<keep)rows.push(item);
  }
  cache=next;
  return rows;
 };
}
