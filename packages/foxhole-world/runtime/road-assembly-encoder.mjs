import {encodeRoadAssembly} from './recipe-cache.mjs';

// Compression can monopolize a thread for seconds. Keep it separate from the
// resource worker so unrelated map reads can proceed. Cache writes and leases
// stay with the provider, so cancellation here can only discard a private copy.
export async function encodeOwnedRoadAssembly(bytes,signal){
 if(signal?.aborted)return;
 if(!(bytes instanceof ArrayBuffer)||typeof Worker!=='function')return encodeRoadAssembly(bytes);
 let worker,timer,abort,sent=false;
 try{
  worker=new Worker(new URL('./road-assembly-worker.mjs',import.meta.url),{type:'module'});
  return await new Promise((resolve,reject)=>{
   abort=()=>resolve(undefined);
   signal?.addEventListener('abort',abort,{once:true});
   timer=setTimeout(()=>reject(Error('Road cache encoder timed out')),30000);
   worker.onerror=event=>{event.preventDefault?.();reject(Error(event.message||'Road cache encoder failed'));};
   worker.onmessageerror=()=>reject(Error('Unreadable road cache response'));
   worker.onmessage=({data})=>{
    if(data?.kind==='foxhole-worker-ready'){
     if(sent||signal?.aborted)return;
     try{worker.postMessage(bytes,[bytes]);sent=true;}catch(error){reject(error);}
    }else if(sent&&data?.compressed instanceof ArrayBuffer&&data.compressed.byteLength
     &&typeof data.outputHash==='string'&&/^[a-f0-9]{64}$/.test(data.outputHash))resolve(data);
    else reject(Error(data?.error||'Invalid road cache response'));
   };
  });
 }catch(error){
  if(signal?.aborted)return;
  // A failed launch leaves the input intact. After transfer we can only skip
  // this optional write; never encode a detached or reconstructed buffer.
  if(!sent&&bytes.byteLength)return encodeRoadAssembly(bytes);
  throw error;
 }finally{
  clearTimeout(timer);
  if(abort)signal?.removeEventListener('abort',abort);
  worker?.terminate();
 }
}
