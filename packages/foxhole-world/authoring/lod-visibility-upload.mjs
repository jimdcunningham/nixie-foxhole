// Keep changed rows in a bitset per batch. Scanning set bits in row order
// avoids sorting, duplicate writes and allocating a list for every transition.
const maxRanges=256;
export function createVisibilityQueue(){
 const spans=new WeakMap(),pending=[],ranges=new Uint32Array(maxRanges*2);
 let count=0;
 function mark(batch,row){
  let span=spans.get(batch);
  if(!span){
   const store=batch.batch.storeBuffer;
   const words=Math.ceil(store.u32Data.length/(store.stride*32));
   span={batch,bits:new Uint32Array(words),min:Infinity,max:-1};
   spans.set(batch,span);
  }
  if(span.max<0)pending[count++]=span;
  span.min=Math.min(span.min,row);
  span.max=Math.max(span.max,row);
  span.bits[row>>>5]|=1<<(row&31);
 }
 function flush(){
  for(let i=0;i<count;i++){
   const span=pending[i],{batch,min,max,bits}=span;
   upload(batch.batch.storeBuffer,min,max,bits,ranges);
   bits.fill(0,min>>>5,(max>>>5)+1);
   span.min=Infinity;span.max=-1;
   batch.batch._visibilityDirtyId++;
   pending[i]=null;
  }
  count=0;
 }
 return {mark,flush};
}

function hasGpuBuffer(buffer){
 for(const key in buffer._gpuData)if(buffer._gpuData[key]?.gpuBuffer)return true;
 return false;
}

// Only upload changed rows. Preserve pending native matrix/material work.
function upload(store,min,max,bits,ranges){
 const buffer=store._buffer;
 if(store.foxholeSparseLodUploads!==false&&buffer&&!store._textureSource&&hasGpuBuffer(buffer)){
  store.update();
  if(!buffer._updateID){
   let n=0,end=min;
   ranges[0]=min;
   for(let w=min>>>5;w<=(max>>>5)&&n<maxRanges;w++){
    let word=bits[w];
    while(word){
     const row=w*32+31-Math.clz32(word&-word);
     if(row-end>4){
      ranges[n*2+1]=end;
      if(++n===maxRanges)break;
      ranges[n*2]=row;
     }
     end=row;
     word&=word-1;
    }
   }
   if(n<maxRanges){
    ranges[n*2+1]=end;
    for(let i=0;i<=n;i++){
     const a=ranges[i*2],z=ranges[i*2+1];
     buffer.update((z-a+1)*store.stride*4,a*store.stride*4);
     if(buffer._updateID)break;
    }
    if(!buffer._updateID)return;
   }
  }
 }
 store.markDirtyRange(min,max);
}
