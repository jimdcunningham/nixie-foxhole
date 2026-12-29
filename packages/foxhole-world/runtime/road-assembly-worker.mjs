import {encodeRoadAssembly} from './recipe-cache.mjs';

self.onmessage=async({data})=>{
 try{
  const result=await encodeRoadAssembly(data);
  self.postMessage(result,[result.compressed]);
 }catch(error){self.postMessage({error:String(error)});}
};
self.postMessage({kind:'foxhole-worker-ready'});
