// Contours are a cartographic overlay. Only its elevation varying is filtered.
// Each tile shares its last row/column with the next tile. Bring the adjacent
// samples into a small scratch border so an LOD chunk never cuts a contour.
const radius=4;
const weights=[70,56,28,8,1];
function blur(a,i,d){
 const value= (70*a[i]+56*(a[i-d]+a[i+d])+28*(a[i-2*d]+a[i+2*d])
  +8*(a[i-3*d]+a[i+3*d])+a[i-4*d]+a[i+4*d])/256;
 if(Number.isFinite(value))return value;
 // Open edge or missing tile. Only count samples inside the kernel.
 let sum=0,total=0;
 for(let j=-radius;j<=radius;j++){
  const h=a[i+j*d],w=weights[Math.abs(j)];
  if(Number.isFinite(h)){sum+=w*h;total+=w;}
 }
 return total?sum/total:NaN;
}

export function createContourFilter(components,positions){
 const index=new Map();
 for(const tile of components){
  if(Number.isFinite(tile.sectionX)&&Number.isFinite(tile.sectionY))
   index.set(tile.sectionX+','+tile.sectionY,tile);
 }
 let samples=new Float32Array(0),rows=new Float32Array(0);
 return (tile,axis,heights,base)=>{
  const {size,offset,sectionX,sectionY}=tile,last=size-1,stride=size+radius*2;
  if(samples.length<stride*stride){
   samples=new Float32Array(stride*stride);
   rows=new Float32Array(stride*stride);
  }
  const adjacent=(dx,dy)=>{
   if(!dx&&!dy)return tile;
   const other=index.get((sectionX+dx*last)+','+(sectionY+dy*last));
   if(other?.size!==size||last<radius)return null;
   // Section keys may repeat on unrelated or stacked landscapes.
   const a=(offset+Math.max(0,dy)*last*size+Math.max(0,dx)*last)*3;
   const b=(other.offset+Math.max(0,-dy)*last*size+Math.max(0,-dx)*last)*3;
   return positions[a]===positions[b]&&positions[a+1]===positions[b+1]&&positions[a+2]===positions[b+2]?other:null;
  };
  // Include shared end samples. Both sides of a seam must agree
  // even at a missing corner tile.
  samples.fill(NaN);
  for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
   const neighbor=adjacent(dx,dy);
   if(!neighbor)continue;
   const x0=Math.max(-radius,dx*last),x1=Math.min(last+radius,dx*last+last);
   const y0=Math.max(-radius,dy*last),y1=Math.min(last+radius,dy*last+last);
   for(let y=y0;y<=y1;y++){
    let p=(y+radius)*stride+x0+radius;
    let src=(neighbor.offset+(y-dy*last)*size+x0-dx*last)*3+1;
    for(let x=x0;x<=x1;x++,src+=3)samples[p++]=positions[src];
   }
  }
  // Separable Gaussian approximation at native spacing. Scratch is reused
  // across chunks. Do not retain another region-sized height map.
  for(let y=0;y<stride;y++)for(let i=0;i<axis.length;i++){
   const p=y*stride+axis[i]+radius;
   rows[p]=blur(samples,p,1);
  }
  for(let j=0;j<axis.length;j++)for(let i=0;i<axis.length;i++){
   const p=(axis[j]+radius)*stride+axis[i]+radius;
   heights[base++]=blur(rows,p,stride);
  }
 };
}
