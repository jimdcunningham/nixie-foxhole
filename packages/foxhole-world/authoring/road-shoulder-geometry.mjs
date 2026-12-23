import {nativeTerrainPlanes,terrainBoundsVisible} from '../runtime/terrain-chunks.mjs';

// Native road chunks can carry tens of thousands of triangles across many
// streets. Bound smaller consecutive runs while assembling the original index
// buffer so that culling never reorders transparent shoulders or splits a face.
const runIndices=2048*3;
export function assembleRoadShoulderIndices(parts){
 const indices=new Uint32Array(parts.reduce((n,part)=>n+part.ix.length,0));
 const chunks=[];
 let vertexOffset=0,indexOffset=0;
 for(const {p,ix} of parts){
  for(let start=0;start<ix.length;start+=runIndices){
   const end=Math.min(start+runIndices,ix.length);
   let x0=Infinity,y0=Infinity,z0=Infinity,x1=-Infinity,y1=-Infinity,z1=-Infinity;
   for(let i=start;i<end;i++){
    const id=ix[i],v=id*3,x=p[v],y=p[v+1],z=p[v+2];
    indices[indexOffset+i]=vertexOffset+id;
    x0=Math.min(x0,x);y0=Math.min(y0,y);z0=Math.min(z0,z);
    x1=Math.max(x1,x);y1=Math.max(y1,y);z1=Math.max(z1,z);
   }
   chunks.push({min:[x0,y0,z0],max:[x1,y1,z1],start:indexOffset+start,size:end-start});
  }
  vertexOffset+=p.length/3;
  indexOffset+=ix.length;
 }
 return {indices,visibleRanges:roadShoulderRanges(chunks,indices.length)};
}

function roadShoulderRanges(chunks,total){
 const ranges=[],planes=new Float64Array(24);
 const full=total?[{start:0,size:total}]:[];
 return function visibleRanges(worldPlanes,frame){
  const local=nativeTerrainPlanes(worldPlanes,frame,planes);
  if(!local)return full;
  let previousEnd=-1,range,count=0;
  for(const chunk of chunks){
   if(!terrainBoundsVisible(chunk,local))continue;
   if(chunk.start!==previousEnd){
    range=ranges[count++]??={start:0,size:0};
    range.start=chunk.start;range.size=0;
   }
   range.size+=chunk.size;
   previousEnd=chunk.start+chunk.size;
  }
  ranges.length=count;
  return ranges;
 };
}

export function shoulderChunk({p,indices,distance,sample}){
 const count=p.length/3,remap=new Int32Array(count).fill(-1),distances=new Float64Array(count),seen=new Uint8Array(count);
 const positions=new Float32Array(p.length),normals=new Float32Array(p.length),uvs=new Float32Array(count*2),keep=new Uint32Array(indices.length);let vertices=0,indexCount=0;
 const distanceAt=id=>{if(!seen[id]){distances[id]=distance(p[id*3],p[id*3+2]);seen[id]=1;}return distances[id];};
 for(let i=0;i<indices.length;i+=3){const a=indices[i],b=indices[i+1],c=indices[i+2];
  if(distanceAt(a)>2.3&&distanceAt(b)>2.3&&distanceAt(c)>2.3&&distance((p[a*3]+p[b*3]+p[c*3])/3,(p[a*3+2]+p[b*3+2]+p[c*3+2])/3)>2.3)continue;
  for(let k=0;k<3;k++){const id=indices[i+k];let mapped=remap[id];if(mapped===-1){mapped=vertices++;remap[id]=mapped;
   const x=p[id*3],z=p[id*3+2],ground=sample(x,z),above=ground===null?10000:p[id*3+1]+.045-ground,y=ground??0,dx=(sample(x+.5,z)??y)-(sample(x-.5,z)??y),dz=(sample(x,z+.5)??y)-(sample(x,z-.5)??y),len=Math.hypot(dx,1,dz),j=mapped*3;
   positions[j]=x;positions[j+1]=p[id*3+1]+.060;positions[j+2]=z;normals[j]=-dx/len;normals[j+1]=1/len;normals[j+2]=-dz/len;uvs[mapped*2]=above;
  }keep[indexCount++]=mapped;}
 }
 return indexCount?{p:positions.slice(0,vertices*3),n:normals.slice(0,vertices*3),uv:uvs.slice(0,vertices*2),ix:keep.slice(0,indexCount)}:null;
}
