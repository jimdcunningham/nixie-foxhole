import {worldPlacementMatrix} from '../authoring/world-placement.mjs';
import profiles from './obstacle-collision.json' with {type:'json'};
import faces from './obstacle-faces.json' with {type:'json'};
import {terrainContact} from './terrain-contact.mjs';
import {catalogBindingFor,selectFixedAsset} from '../authoring/catalog-world-policy.mjs';
import fixed from './fixed-collision.json' with {type:'json'};

// Native X,Y,Z map to renderer X,Z,-Y. The board reverses renderer Z.
function projected(m,x,y,z,frame){
 return {x:frame.x+frame.scale*(m[12]+m[0]*x-m[8]*y+m[4]*z),
         y:frame.y-frame.scale*(m[14]+m[2]*x-m[10]*y+m[6]*z),
         z:frame.scale*(m[13]+m[1]*x-m[9]*y+m[5]*z)};
}
const cross=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
function hull(points){
 points.sort((a,b)=>a.x-b.x||a.y-b.y);
 function side(list){
  const chain=[];
  for(const p of list){
   while(chain.length>1&&cross(chain.at(-2),chain.at(-1),p)<=0)chain.pop();
   chain.push(p);
  }
  chain.pop();return chain;
 }
 return side(points).concat(side(points.reverse()));
}
function contains(shape,p){
 let inside=false;
 for(let i=0,j=shape.length-1;i<shape.length;j=i++){
  const a=shape[i],b=shape[j];
  if((a.y>p.y)!==(b.y>p.y)&&p.x<(b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x)inside=!inside;
 }
 return inside;
}
function overlap(a,b){
 if(a.some(p=>contains(b,p))||b.some(p=>contains(a,p)))return true;
 for(let i=0;i<a.length;i++){
  const p=a[i],q=a[(i+1)%a.length];
  for(let j=0;j<b.length;j++){
   const u=b[j],v=b[(j+1)%b.length];
   if(cross(p,q,u)*cross(p,q,v)<0&&cross(u,v,p)*cross(u,v,q)<0)return true;
  }
 }
 return false;
}
function bounds(points){
 let l=Infinity,r=-Infinity,t=Infinity,b=-Infinity;
 for(const {x,y} of points){l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);}
 return {l,r,t,b};
}

// bIgnoreBuiltRoads is for constructed roads. Native road exceptions
// follow https://foxhole.wiki.gg/wiki/Road until an equivalent field is
// exported. Trench connectors can convey upgrades across a road.
const allowsRoadCrossing=kind=>/^(?:gatet[123]|barbedwirespline|sandbag(?:half|full)spline|tankstop|firepitt[12]|signpost|deployedtripod|trenchconnector(?:t[123]|buildsite)|infantrymineproxy|tankmineproxy)$/i.test(kind??'');

// Build once per region. Do not fill gaps between separate pieces of masonry
// or infer collisions from a visual bounding box, roofs or interaction zones.
export function obstacleBlockers(data,sourceFrame,visible=()=>true,assets=new Map(),ground=()=>null,surface,warState){
 const frame={x:sourceFrame.x,y:sourceFrame.y,scale:sourceFrame.scale};
 const cells=new Map(),size=32*frame.scale;
 const intersects=surface?.someTriangle&&terrainContact(frame,surface);
 let query=0;
 function add(item){
  const {l,r,t,b}=item;
  if(!Number.isFinite(l+r+t+b)||(l===r||t===b))return;
  for(let x=Math.floor(l/size);x<=Math.floor(r/size);x++)
   for(let y=Math.floor(t/size);y<=Math.floor(b/size);y++){
    const key=x+','+y;
    if(!cells.has(key))cells.set(key,[]);
    cells.get(key).push(item);
   }
 }
 function addBody(vertices,indices,actor,m){
  if(vertices.length<9)return;
  // A region contains many bodies outside any plan. Index their exact extents
  // in one pass and defer sorting the projected hull until the first nearby query.
  const pointAt=i=>projected(m,vertices[i]/100,vertices[i+1]/100,vertices[i+2]/100,frame);
  let l=Infinity,r=-Infinity,t=Infinity,b=-Infinity,low=Infinity,high=-Infinity;
  for(let i=0;i<vertices.length;i+=3){
   const {x,y,z}=pointAt(i);
   l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);
   low=Math.min(low,z);high=Math.max(high,z);
  }
  const transform=()=>{
   const points=[];
   for(let i=0;i<vertices.length;i+=3)points.push(pointAt(i));
   return points;
  };
  add({l,r,t,b,actor,faces:indices,vertices:transform,shape:null,low,high});
 }
 for(const p of data.prototypes){
  const path=p.path?.split('.')[0],shapes=profiles[path];
  const binding=p.catalogBinding?.kind==='fixed'?p.catalogBinding:null;
  if(!shapes&&!binding)continue;
  const variants=binding&&p.name&&fixed.assets[binding.asset]?catalogBindingFor(p,fixed):binding;
  for(const row of p.placements){
   const {actor}=row,matrix=worldPlacementMatrix(p,row);
   // Deferred hulls must use the same placement as their indexed bounds.
   const m=matrix===row.matrix?matrix.slice():matrix;
   for(let j=0;j<(shapes?.length??0);j++)addBody(shapes[j],faces[path][j],actor,m);
   if(!binding)continue;
   const id=selectFixedAsset({...variants,matrix:row.matrix},warState);
   const floors=assets.get(id)?.footprintPolygons;
   // Dedicated build restrictions still apply. The host excludes interaction
   // volumes from legacy floor data before passing it to the map.
   if(!floors?.length){
    for(const component of fixed.assets[id]??[]){
     for(const part of component.parts)addBody(part.vertices,part.faces,actor,m);
    }
   }
   for(const {shape} of floors??[]){
    const points=[];
    for(let i=0;i<shape.length;i+=2)points.push(projected(m,shape[i],shape[i+1],0,frame));
    if(points.length>=3)add({...bounds(points),actor,shape:points,low:-Infinity,high:Infinity});
   }
  }
 }
 return polygon=>{
  if(polygon.length<3)return false;
  // Legacy estimate only for polygons with no verified FoxWatch vertical bounds.
  const {min,max}=polygon.placementHeightMetres??{min:0,max:2};
  const id=++query;
  const {l,r,t,b}=bounds(polygon);
  if(!Number.isFinite(l+r+t+b))return false;
  const hit=item=>{
   if(item.lastQuery===id)return false;
   item.lastQuery=id;
   if(item.l>=r||item.r<=l||item.t>=b||item.b<=t||item.actor&&!visible(item.actor))return false;
   item.shape??=hull(item.vertices());
   if(item.shape.length<3)return false;
   if(Number.isFinite(item.low)){
    if(intersects)return overlap(item.shape,polygon)&&intersects(item,polygon,
     Math.max(l,item.l),Math.max(t,item.t),Math.min(r,item.r),Math.min(b,item.b),min,max);
    const height=ground((Math.max(l,item.l)+Math.min(r,item.r))/2,(Math.max(t,item.t)+Math.min(b,item.b))/2);
    if(height!=null&&(item.high<height+min*frame.scale||item.low>height+max*frame.scale))return false;
   }
   return overlap(item.shape,polygon);
  };
  if(r-l>128*size||b-t>128*size){
   for(const list of cells.values())if(list.some(hit))return true;
   return false;
  }
  for(let x=Math.floor(l/size);x<=Math.floor(r/size);x++)
   for(let y=Math.floor(t/size);y<=Math.floor(b/size);y++)
    if(cells.get(x+','+y)?.some(hit))return true;
  return false;
 };
}

// Index the same post-bridge-cut triangles used for road materials and
// transitions. The brown shoulder pass reuses their outer triangles.
export function roadMeshBlockers(chunks,frame){
 const cells=new Map(),size=16*frame.scale;
 function visit(l,r,t,b,fn){
  for(let i=Math.floor(l/size);i<=Math.floor(r/size);i++)
   for(let j=Math.floor(t/size);j<=Math.floor(b/size);j++)
    if(fn(i+65536*j))return true;
  return false;
 }
 // Keep tight runs of adjacent triangles. Copy only positions
 // and indices, so a cached assembly cannot pin normal and texture buffers.
 for(const {groups} of chunks)for(const [,{p,ix}] of groups){
  const z=new Float32Array(p.length/3),xy=new Float32Array(p.length/3*2),indices=new Uint32Array(ix);
  for(let i=0,j=0;i<p.length;i+=3){z[i/3]=p[i+1]*frame.scale;xy[j++]=p[i];xy[j++]=-p[i+2];}
  for(let start=0;start<indices.length;start+=96){
   const end=Math.min(indices.length,start+96);
   let l=Infinity,r=-Infinity,t=Infinity,b=-Infinity;
   for(let i=start;i<end;i++){
    const v=indices[i]*2,x=frame.x+xy[v]*frame.scale,y=frame.y+xy[v+1]*frame.scale;
    l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);
   }
   if(!Number.isFinite(l+r+t+b))continue;
   const run={xy,z,indices,start,end,l,r,t,b};
   visit(l,r,t,b,key=>{
    if(!cells.has(key))cells.set(key,[]);
    cells.get(key).push(run);
   });
  }
 }
 const tri=[{},{},{}];
 const hit=(polygon,kind)=>{
  if(polygon.length<3||allowsRoadCrossing(kind))return false;
  const {l,r,t,b}=bounds(polygon);
  if(!Number.isFinite(l+r+t+b))return false;
  function check(key){
   const list=cells.get(key);
   if(!list)return false;
   for(const run of list){
    if(run.l>r||run.r<l||run.t>b||run.b<t)continue;
    const {xy,indices,start,end}=run;
    for(let i=start;i<end;i+=3){
     for(let j=0;j<3;j++){
      const v=indices[i+j]*2;
      tri[j].x=frame.x+xy[v]*frame.scale;tri[j].y=frame.y+xy[v+1]*frame.scale;
     }
     if(!cross(...tri))continue;
     if(overlap(tri,polygon))return true;
     // At first contact the corner can be exactly on an edge.
     for(const p of polygon){
      const a=cross(tri[0],tri[1],p),b=cross(tri[1],tri[2],p),c=cross(tri[2],tri[0],p);
      if(Math.min(a,b,c)>=0||Math.max(a,b,c)<=0)return true;
     }
    }
   }
   return false;
  }
  if(r-l>256*size||b-t>256*size){
   for(const key of cells.keys())if(check(key))return true;
   return false;
  }
  return visit(l,r,t,b,check);
 };
 // Reuse the placement index for ground artwork without changing snapping.
 hit.elevation=(x,y)=>{
  const runs=cells.get(Math.floor(x/size)+65536*Math.floor(y/size));
  if(!runs)return null;
  const u=(x-frame.x)/frame.scale,v=(y-frame.y)/frame.scale;
  let height=null;
  for(const {xy,z,indices,start,end,l,r,t,b} of runs){
   if(x<l||x>r||y<t||y>b)continue;
   for(let i=start;i<end;i+=3){
    const a=indices[i],d=indices[i+1],e=indices[i+2];
    const ax=xy[a*2],ay=xy[a*2+1],dx=xy[d*2]-ax,dy=xy[d*2+1]-ay,ex=xy[e*2]-ax,ey=xy[e*2+1]-ay;
    const det=dx*ey-dy*ex;
    if(Math.abs(det)<1e-10)continue;
    const f=((u-ax)*ey-(v-ay)*ex)/det,g=(dx*(v-ay)-dy*(u-ax))/det;
    if(f<-1e-7||g<-1e-7||f+g>1.0000001)continue;
    const h=z[a]+f*(z[d]-z[a])+g*(z[e]-z[a]);
    if(Number.isFinite(h)&&(height===null||h>height))height=h;
   }
  }
  return height;
 };
 return hit;
}
