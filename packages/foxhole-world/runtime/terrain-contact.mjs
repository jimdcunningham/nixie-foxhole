// Coordinates here are board XY with Z up. Each outward plane constrains
// the solid to n.p <= d. Orient after transforming, including mirrored actors.
function planes(points,faces,min,max) {
 const center={x:0,y:0,z:0};
 for(const p of points){center.x+=p.x;center.y+=p.y;center.z+=p.z;}
 center.x/=points.length;center.y/=points.length;center.z/=points.length;
 const result=[];
 for(let i=0;i<faces.length;i+=3){
  const a=points[faces[i]],b=points[faces[i+1]],c=points[faces[i+2]];
  const ux=b.x-a.x,uy=b.y-a.y,uz=b.z-a.z,vx=c.x-a.x,vy=c.y-a.y,vz=c.z-a.z;
  let x=uy*vz-uz*vy,y=uz*vx-ux*vz,z=ux*vy-uy*vx;
  if(x*(center.x-a.x)+y*(center.y-a.y)+z*(center.z-a.z)>0){x=-x;y=-y;z=-z;}
  // Intersect each terrain sample's vertical interval with the solid.
  // The lower endpoint must be below every upper face and vice versa.
  result.push({x,y,z,d:x*a.x+y*a.y+z*a.z-z*(z<0?max:min)});
 }
 return result;
}

function clip(poly,x,y,z,d){
 let a=poly.at(-1),da=x*a.x+y*a.y+z*(a.z??0)-d;
 const out=[];
 for(const b of poly){
  const db=x*b.x+y*b.y+z*(b.z??0)-d;
  if((da>0)!==(db>0)){
   const t=da/(da-db);
   out.push({x:a.x+t*(b.x-a.x),y:a.y+t*(b.y-a.y),z:a.z===undefined?undefined:a.z+t*(b.z-a.z)});
  }
  if(db<=0)out.push(b);
  a=b;da=db;
 }
 return out;
}

function contact(triangle,outline,limits){
 let poly=triangle;
 for(let i=0;i<outline.length;i++){
  const a=outline[i],b=outline[(i+1)%outline.length],x=b.y-a.y,y=a.x-b.x;
  poly=clip(poly,x,y,0,x*a.x+y*a.y);
  if(poly.length<3)return null;
 }
 for(const {x,y,z,d} of limits){
  poly=clip(poly,x,y,z,d);
  if(poly.length<3)return null;
 }
 const a=poly[0];
 for(let i=2;i<poly.length;i++){
  const b=poly[i-1],c=poly[i];
  const area=(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
  if(Math.abs(area)>1e-9)return area>0?poly:poly.reverse();
 }
 return null;
}

// Bound the cache independently of region size. A region replaces this
// closure when its preview is refined or the asset generation changes.
export function terrainContact(frame,surface){
 const {x,y,scale}=frame;
 const cache=new Map();
 let count=0;
 return (item,polygon,l,t,r,b,min,max)=>{
  // Evict old hulls incrementally so a long drag never flushes the whole region.
  while(cache.size>=512||count>=16384){
   const oldest=cache.keys().next().value;
   count-=cache.get(oldest).patches.size;
   cache.delete(oldest);
  }
  let entry=cache.get(item);
  if(entry)cache.delete(item);
  // A patch clipped for a tall building cannot be reused for a shorter one.
  if(!entry||entry.min!==min||entry.max!==max){
   if(entry)count-=entry.patches.size;
   entry={min,max,limits:planes(item.vertices(),item.faces,min*scale,max*scale),patches:new Map()};
  }
  cache.set(item,entry);
  const point=(v,i)=>({x:x+scale*v[i],y:y-scale*v[i+2],z:scale*v[i+1]});
  return surface.someTriangle((l-x)/scale,(y-b)/scale,(r-x)/scale,(y-t)/scale,(v,i,j,k,key)=>{
   let patch=entry.patches.get(key);
   if(patch===undefined){
    const lo=Math.min(v[i+1],v[j+1],v[k+1]),hi=Math.max(v[i+1],v[j+1],v[k+1]);
    patch=item.high<(lo+min)*scale||item.low>(hi+max)*scale?null:
     contact([point(v,i),point(v,j),point(v,k)],item.shape,entry.limits);
    if(count<16384){entry.patches.set(key,patch);count++;}
   }
   if(!patch)return false;
   const intersection=contact(polygon,patch,[]);
   if(!intersection)return false;
   // Overlapping landscape components render the highest surface.
   let cx=0,cy=0;
   for(const p of intersection){cx+=p.x;cy+=p.y;}
   const u=(cx/intersection.length-x)/scale,w=(y-cy/intersection.length)/scale;
   const top=surface(u,w);
   const ax=v[j]-v[i],az=v[j+2]-v[i+2],bx=v[k]-v[i],bz=v[k+2]-v[i+2];
   const dx=u-v[i],dz=w-v[i+2],det=ax*bz-az*bx;
   const h=v[i+1]+((dx*bz-dz*bx)*(v[j+1]-v[i+1])+(dz*ax-dx*az)*(v[k+1]-v[i+1]))/det;
   return top==null||top<=h+1e-4;
  });
 };
}
