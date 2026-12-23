import profiles from './tree-collision.json' with {type:'json'};

// TreeCollisionProbe exports trunk capsules and stump hulls. Never use the crown
// bounds or treat every mesh with physics (e.g. tall grass) as a build blocker.
export function treeBlockers(data, frame) {
 const cells=new Map(), size=16*frame.scale;
 for(const p of data.prototypes){
  if(p.category!=='trees')continue;
  const shapes=profiles[p.path?.split('.')[0]];
  if(!shapes)continue;
  for(const {matrix:m} of p.placements)for(const [u,v,r] of shapes){
   const x=frame.x+frame.scale*(m[12]+(m[0]*u+m[8]*v)/100);
   const y=frame.y-frame.scale*(m[14]+(m[2]*u+m[10]*v)/100);
   const radius=frame.scale*r/100*Math.min(Math.hypot(m[0],m[2]),Math.hypot(m[8],m[10]));
   if(!(radius>0)||![x,y,radius].every(Number.isFinite))continue;
   for(let i=Math.floor((x-radius)/size);i<=Math.floor((x+radius)/size);i++)
    for(let j=Math.floor((y-radius)/size);j<=Math.floor((y+radius)/size);j++){
     const key=i+','+j;
     if(!cells.has(key))cells.set(key,[]);
     cells.get(key).push({x,y,radius});
    }
  }
 }
 return polygon=>{
  if(polygon.length<3)return false;
  let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
  for(const {x,y} of polygon){
   left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
  }
  if(![left,right,top,bottom].every(Number.isFinite))return false;
  const hits=list=>list.some(({x,y,radius})=>{
   let inside=false;
   for(let k=0;k<polygon.length;k++){
    const a=polygon[k],b=polygon[(k+1)%polygon.length],dx=b.x-a.x,dy=b.y-a.y;
    const t=Math.max(0,Math.min(1,((x-a.x)*dx+(y-a.y)*dy)/(dx*dx+dy*dy||1)));
    if(Math.hypot(x-a.x-dx*t,y-a.y-dy*t)<radius)return true;
    if((a.y>y)!==(b.y>y)&&x<a.x+dx*(y-a.y)/dy)inside=!inside;
   }
   return inside;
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
