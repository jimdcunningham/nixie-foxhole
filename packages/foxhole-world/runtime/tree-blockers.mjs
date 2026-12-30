import profiles from './tree-collision.json' with {type:'json'};
import {worldPlacementMatrix} from '../authoring/world-placement.mjs';

// SceneProbe.Matrix stores native X, Z, -Y basis columns. TreeCollisionProbe
// retains native centimetres, including the local rotation of each capsule.
export function projectTreeShape(shape,m,frame){
 const point=([x,y,z])=>[
  frame.x+frame.scale*(m[12]+(m[0]*x-m[8]*y+m[4]*z)/100),
  frame.y-frame.scale*(m[14]+(m[2]*x-m[10]*y+m[6]*z)/100),
  frame.scale*(m[13]+(m[1]*x-m[9]*y+m[5]*z)/100),
 ];
 if(shape.type==='convex')return {type:'convex',indices:shape.indices,vertices:shape.vertices.map(point)};
 // Keep a circular inner radius under nonuniform scale. Tilting a trunk
 // rotates its axis but must not collapse its cross section.
 const scale=Math.min(Math.hypot(m[0],m[1],m[2]),Math.hypot(m[4],m[5],m[6]),Math.hypot(m[8],m[9],m[10]));
 return {type:'capsule',a:point(shape.a),b:point(shape.b),radius:shape.radius*scale*frame.scale/100};
}

export function* treePlacementShapes(data,frame){
 for(const p of data.prototypes){
  if(p.category!=='trees'&&p.category!=='vegetation')continue;
  const shapes=profiles[p.path?.split('.')[0]];
  if(!shapes?.[0]?.type)continue;
  for(const row of p.placements){
   const matrix=worldPlacementMatrix(p,row);
   for(const shape of shapes)yield {...projectTreeShape(shape,matrix,frame),base:matrix[13]*frame.scale};
  }
 }
}

function inside(poly,x,y){
 let hit=false;
 for(let i=0,j=poly.length-1;i<poly.length;j=i++){
  const a=poly[j],b=poly[i];
  if((a.y>y)!==(b.y>y)&&x<a.x+(y-a.y)*(b.x-a.x)/(b.y-a.y))hit=!hit;
 }
 return hit;
}

const clamp=t=>Math.max(0,Math.min(1,t));

// The shortest distance from the trunk axis to a vertical wall is piecewise
// quadratic. Split where either closest coordinate reaches a wall edge.
function capsuleHit({a,b,radius},poly,low,high){
 const [x,y,z]=a,dx=b[0]-x,dy=b[1]-y,dz=b[2]-z,r2=radius*radius;
 const cuts=[0,1];
 if(dz)cuts.push(clamp((low-z)/dz),clamp((high-z)/dz));
 for(const t of cuts){
  const h=z+t*dz;
  if(h>low-radius&&h<high+radius&&inside(poly,x+t*dx,y+t*dy))return true;
 }
 for(let i=0,j=poly.length-1;i<poly.length;j=i++){
  const u=poly[j],v=poly[i],ex=v.x-u.x,ey=v.y-u.y,len=ex*ex+ey*ey||1;
  const s=((x-u.x)*ex+(y-u.y)*ey)/len,ds=(dx*ex+dy*ey)/len;
  const times=cuts.slice();
  if(ds)times.push(clamp(-s/ds),clamp((1-s)/ds));
  times.sort((a,b)=>a-b);
  for(let k=1;k<times.length;k++){
   const start=times[k-1],end=times[k];
   if(end===start)continue;
   const t=(start+end)/2,f=s+ds*t,h=z+dz*t;
   const offset=f<=0?0:f>=1?1:s,rate=f<=0||f>=1?0:ds;
   const px=x-u.x-ex*offset,py=y-u.y-ey*offset,pz=h<low?z-low:h>high?z-high:0;
   const vx=dx-ex*rate,vy=dy-ey*rate,vz=h<low||h>high?dz:0;
   const closest=Math.max(start,Math.min(end,-(px*vx+py*vy+pz*vz)/(vx*vx+vy*vy+vz*vz||1)));
   if((px+vx*closest)**2+(py+vy*closest)**2+(pz+vz*closest)**2<r2)return true;
  }
 }
 return false;
}

const cross=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);

// Native stump hulls contain vertices only. Intersect all chords with the
// slab. Their convex hull includes every cut edge and no exterior points.
function convexHit(vertices,poly,low,high){
 const points=[];
 for(let i=0;i<vertices.length;i++){
  const [x,y,z]=vertices[i];
  if(z>=low&&z<=high)points.push({x,y});
  for(let j=0;j<i;j++){
   const [a,b,c]=vertices[j];
   for(const h of [low,high])if((h-z)*(h-c)<0){
    const t=(h-z)/(c-z);
    points.push({x:x+t*(a-x),y:y+t*(b-y)});
   }
  }
 }
 if(points.length<3)return false;
 points.sort((a,b)=>a.x-b.x||a.y-b.y);
 function side(){
  const chain=[];
  for(const p of points){
   while(chain.length>1&&cross(chain.at(-2),chain.at(-1),p)<=0)chain.pop();
   chain.push(p);
  }
  chain.pop();
  return chain;
 }
 const outline=side();
 points.reverse();
 outline.push(...side());
 if(outline.length<3)return false;
 if(inside(poly,outline[0].x,outline[0].y)||inside(outline,poly[0].x,poly[0].y))return true;
 return outline.some((a,i)=>{
  const b=outline[(i+1)%outline.length];
  return poly.some((c,j)=>{
   const d=poly[(j+1)%poly.length];
   return cross(a,b,c)*cross(a,b,d)<0&&cross(c,d,a)*cross(c,d,b)<0;
  });
 });
}

export function treeBlockers(data,frame,ground=()=>null){
 const cells=new Map(),size=16*frame.scale;
 for(const shape of treePlacementShapes(data,frame)){
  let l=Infinity,r=-Infinity,t=Infinity,b=-Infinity,min=Infinity,max=-Infinity;
  const radius=shape.radius??0;
  for(const [x,y,z] of shape.vertices??[shape.a,shape.b]){
   l=Math.min(l,x-radius);r=Math.max(r,x+radius);t=Math.min(t,y-radius);b=Math.max(b,y+radius);
   min=Math.min(min,z-radius);max=Math.max(max,z+radius);
  }
  if(!Number.isFinite(l+r+t+b+min+max))continue;
  const item={shape,l,r,t,b,min,max};
  for(let i=Math.floor(l/size);i<=Math.floor(r/size);i++)
   for(let j=Math.floor(t/size);j<=Math.floor(b/size);j++){
    const key=i+','+j;
    if(!cells.has(key))cells.set(key,[]);
    cells.get(key).push(item);
   }
 }
 let query=0;
 return polygon=>{
  if(polygon.length<3)return false;
  const id=++query;
  let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
  for(const {x,y} of polygon){
   left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
  }
  if(!Number.isFinite(left+right+top+bottom))return false;
  const height=polygon.placementHeightMetres;
  const hits=list=>list.some(item=>{
   const {shape,l,r,t,b,min,max}=item;
   if(item.last===id||l>=right||r<=left||t>=bottom||b<=top)return false;
   item.last=id;
   // projectedBox carries absolute world heights. Until every footprint
   // exports them, estimate the first two metres above current terrain at
   // the overlap, falling back to the tree base while terrain is loading.
   const low=height?height.min*frame.scale:
    ground((Math.max(left,l)+Math.min(right,r))/2,(Math.max(top,t)+Math.min(bottom,b))/2)??shape.base;
   const high=height?height.max*frame.scale:low+2*frame.scale;
   if(max<=low||min>=high)return false;
   return shape.type==='capsule'?capsuleHit(shape,polygon,low,high):convexHit(shape.vertices,polygon,low,high);
  });
  if((right-left)/size>128||(bottom-top)/size>128){
   for(const list of cells.values())if(hits(list))return true;
   return false;
  }
  for(let i=Math.floor(left/size);i<=Math.floor(right/size);i++)
   for(let j=Math.floor(top/size);j<=Math.floor(bottom/size);j++)
    if(hits(cells.get(i+','+j)??[]))return true;
  return false;
 };
}
