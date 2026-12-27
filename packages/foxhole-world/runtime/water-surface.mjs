import { heightRangeInBins } from './height-range.mjs';

/** Exact heights on the rendered water triangles, indexed in native metre/XZ space. */
export function waterSurfaceSampler(positions, indices) {
 const bins=new Map(), cellSize=64;
 for(let i=0;i<indices.length;i+=3){
  const a=indices[i]*3,b=indices[i+1]*3,c=indices[i+2]*3;
  const ax=positions[a],az=positions[a+2],ux=positions[b]-ax,uz=positions[b+2]-az,vx=positions[c]-ax,vz=positions[c+2]-az;
  const determinant=ux*vz-uz*vx;if(!Number.isFinite(determinant)||Math.abs(determinant)<1e-12)continue;
  const minHeight = Math.min(positions[a + 1], positions[b + 1], positions[c + 1]);
  const maxHeight = Math.max(positions[a + 1], positions[b + 1], positions[c + 1]);
  const pad = (maxHeight - minHeight) * 4e-7 + 1e-6;
  const upperHeight = Number.isFinite(pad) ? maxHeight + pad : Infinity;
  const triangle={a,b,c,ax,az,ux,uz,vx,vz,determinant,upperHeight,id:i};
  const minX=Math.floor(Math.min(ax,positions[b],positions[c])/cellSize),maxX=Math.floor(Math.max(ax,positions[b],positions[c])/cellSize);
  const minZ=Math.floor(Math.min(az,positions[b+2],positions[c+2])/cellSize),maxZ=Math.floor(Math.max(az,positions[b+2],positions[c+2])/cellSize);
  for(let z=minZ;z<=maxZ;z++){
   let row=bins.get(z);if(!row)bins.set(z,row=new Map());
   for(let x=minX;x<=maxX;x++){
    let bucket = row.get(x);
    if (!bucket) row.set(x, bucket = { triangles: [], min: Infinity, max: -Infinity });
    bucket.triangles.push(triangle);
    if (Number.isFinite(pad)) {
     bucket.min = Math.min(bucket.min, minHeight - pad);
     bucket.max = Math.max(bucket.max, maxHeight + pad);
    }
   }
  }
 }
 const sample = (x,z,minimum=-Infinity)=>{
  if(!Number.isFinite(x)||!Number.isFinite(z))return null;
  const bucket=bins.get(Math.floor(z/cellSize))?.get(Math.floor(x/cellSize));
  if(!bucket||bucket.max<=minimum)return null;
  let highest=-Infinity;
  for(const t of bucket.triangles){
   if(t.upperHeight<=Math.max(minimum,highest))continue;
   const dx=x-t.ax,dz=z-t.az,u=(dx*t.vz-dz*t.vx)/t.determinant;
   // Skip the second division if even the smallest permitted v puts u+v outside.
   if(!(u>=-1e-7)||u-1e-7>1+1e-7)continue;
   const v=(dz*t.ux-dx*t.uz)/t.determinant;
   if(v>=-1e-7&&u+v<=1+1e-7)highest=Math.max(highest,positions[t.a+1]*(1-u-v)+positions[t.b+1]*u+positions[t.c+1]*v);
  }
  return Number.isFinite(highest)&&highest>minimum?highest:null;
 };
 sample.heightRange = (minX, minZ, maxX, maxZ) => heightRangeInBins(minX, minZ, maxX, maxZ, cellSize,
  (x, z) => bins.get(z)?.get(x));
 // Deferred map terrain uses this indexed mesh until the landscape loads.
 sample.someTriangle = (l,t,r,b,visit) => {
  for(let z=Math.floor(t/cellSize);z<=Math.floor(b/cellSize);z++)
   for(let x=Math.floor(l/cellSize);x<=Math.floor(r/cellSize);x++)
    for(const tri of bins.get(z)?.get(x)?.triangles??[]){
     const {a,b:second,c,id}=tri;
     if(Math.max(positions[a],positions[second],positions[c])<=l || Math.min(positions[a],positions[second],positions[c])>=r ||
        Math.max(positions[a+2],positions[second+2],positions[c+2])<=t || Math.min(positions[a+2],positions[second+2],positions[c+2])>=b)continue;
     if(visit(positions,a,second,c,id))return true;
    }
  return false;
 };
 return sample;
}
