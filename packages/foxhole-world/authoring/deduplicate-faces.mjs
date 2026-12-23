// Compact the copied index list, leaving the source vertex table intact for
// clipping, mirrored geometry and bounds. The table is shared by all instances.
// Only exact attribute matches within a single material may share indices.
export function deduplicateFaces(indices,positions,normals,uvs,readColor){
 const count=positions.length/3,aliases=new Uint32Array(count);
 const p=new Uint32Array(positions.buffer,positions.byteOffset,positions.length);
 const n=new Uint32Array(normals.buffer,normals.byteOffset,normals.length);
 const u=new Uint32Array(uvs.buffer,uvs.byteOffset,uvs.length);
 function sameVertex(i,j){
  const a=i*3,b=j*3;
  if(p[a]!==p[b]||p[a+1]!==p[b+1]||p[a+2]!==p[b+2]
   ||n[a]!==n[b]||n[a+1]!==n[b+1]||n[a+2]!==n[b+2]
   ||u[i*2]!==u[j*2]||u[i*2+1]!==u[j*2+1])return false;
  if(readColor)for(let k=0;k<4;k++)if(readColor(i,k)!==readColor(j,k))return false;
  return true;
 }
 // Reuse one open-addressed table for vertices and faces. Hash collisions
 // only cost a probe; both passes check equality before removing anything.
 const size=2**Math.ceil(Math.log2(2*Math.max(Math.min(count,indices.length),indices.length/3)));
 const table=new Uint32Array(size),mask=size-1;
 // Native submeshes often address a small part of a shared vertex buffer.
 for(let offset=0;offset<indices.length;offset++){
  const i=indices[offset];
  if(aliases[i])continue;
  const a=i*3;
  let h=Math.imul(p[a],73856093)^Math.imul(p[a+1],19349663)^Math.imul(p[a+2],83492791);
  h^=Math.imul(n[a],17)^Math.imul(n[a+1],31)^n[a+2]^u[2*i]^Math.imul(u[2*i+1],13);
  let key=(h^(h>>>16))&mask;
  while(table[key]&&!sameVertex(i,table[key]-1))key=(key+1)&mask;
  if(!table[key])table[key]=i+1;
  aliases[i]=table[key];
 }
 table.fill(0);
 let out=0;
 for(let i=0;i<indices.length;i+=3){
  const a=aliases[indices[i]]-1,b=aliases[indices[i+1]]-1,c=aliases[indices[i+2]]-1;
  // A symmetric hash picks the same bucket for all rotations. Match in cyclic order
  // to keep opposite-facing triangles and the first face's vertex order.
  let key=(Math.imul(a+b+c,0x9e3779b1)^Math.imul(a,b)^Math.imul(b,c)^Math.imul(c,a))&mask;
  while(table[key]){
   const j=table[key]-1,x=indices[j],y=indices[j+1],z=indices[j+2];
   if(a===x&&b===y&&c===z||a===y&&b===z&&c===x||a===z&&b===x&&c===y)break;
   key=(key+1)&mask;
  }
  if(table[key])continue;
  table[key]=out+1;
  indices[out++]=a;indices[out++]=b;indices[out++]=c;
 }
 return out===indices.length?indices:indices.slice(0,out);
}
