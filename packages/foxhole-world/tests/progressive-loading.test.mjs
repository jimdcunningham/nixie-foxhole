import test from 'node:test';
import assert from 'node:assert/strict';
import {createRegionRevealQueue,prepareRegionChunks,readyAssets,prioritizeRegionPrototypes} from '../runtime/progressive-loading.mjs';
import {createLayerDemand} from '../runtime/layer-demand.mjs';

test('cold chunks stay ordered and resume with a fresh time budget',async()=>{
 let time=0;
 const calls=[];
 await prepareRegionChunks([1,2,3,4,5],async id=>{
  calls.push(id);await Promise.resolve();time+=16;
 },{progressive:true,now:()=>time,yieldWork:async()=>{calls.push('yield');time+=500;}});
 assert.deepEqual(calls,[1,2,'yield',3,4,'yield',5]);
});

test('non-progressive assembly and short batches never schedule extra work',async()=>{
 const calls=[];
 await prepareRegionChunks([1,2],id=>calls.push(id),{progressive:false,now:assert.fail,yieldWork:assert.fail});
 await prepareRegionChunks([3,4],id=>calls.push(id),{progressive:true,now:()=>0,yieldWork:assert.fail});
 assert.deepEqual(calls,[1,2,3,4]);
});

test('switching a layer off at a chunk boundary discards the partial load and allows a retry',async()=>{
 const attempts=[],published=[];
 let time=0;
 const demand=createLayerDemand({tasks:{roads:{
  needed:layers=>layers.roads,
  async load(signal){
   const parts=[];attempts.push(parts);
   await prepareRegionChunks([1,2,3],part=>{parts.push(part);time+=40;},{
    signal,progressive:true,now:()=>time,
    async yieldWork(){if(attempts.length===1)demand.setLayers({roads:false});}
   });
   published.push(parts);
  }
 }}});
 try{
  demand.setLayers({roads:true});await demand.whenIdle();
  assert.deepEqual(attempts,[[1]]);assert.deepEqual(published,[]);
  demand.setLayers({roads:true});await demand.whenIdle();
  assert.deepEqual(attempts,[[1],[1,2,3]]);assert.deepEqual(published,[[1,2,3]]);
 }finally{demand.dispose();}
});

test('cancellation before the first chunk or inside the final chunk prevents publication',async()=>{
 const controller=new AbortController(),options={signal:controller.signal,progressive:true};
 await assert.rejects(prepareRegionChunks([1],()=>controller.abort(),options),{name:'AbortError'});
 await assert.rejects(prepareRegionChunks([2],assert.fail,options),{name:'AbortError'});
});

test('canceling while waiting on a throttled fallback timer releases the chunk queue',async t=>{
 const controller=new AbortController(),calls=[];
 let time=0;
 const prior=Object.getOwnPropertyDescriptor(globalThis,'scheduler');
 Object.defineProperty(globalThis,'scheduler',{configurable:true,value:undefined});
 t.after(()=>{if(prior)Object.defineProperty(globalThis,'scheduler',prior);else delete globalThis.scheduler;});
 const pending={};
 const timer=t.mock.method(globalThis,'setTimeout',()=>pending);
 const cancel=t.mock.method(globalThis,'clearTimeout',()=>{});
 const work=prepareRegionChunks([1,2],id=>{calls.push(id);time+=40;},{
  signal:controller.signal,progressive:true,now:()=>time
 });
 await Promise.resolve();
 assert.equal(timer.mock.callCount(),1);
 controller.abort();
 await assert.rejects(work,{name:'AbortError'});
 assert.equal(cancel.mock.calls[0].arguments[0],pending);
 assert.deepEqual(calls,[1]);
});

test('reveal work is budgeted, yields, and abort rejects unpublished batches',async()=>{
 const controller=new AbortController(),turns=[],events=[];let time=0;
 const queue=createRegionRevealQueue({signal:controller.signal,budgetMs:4,now:()=>time,schedule:fn=>(turns.push(fn),turns.length),cancel(){}});
 const jobs=Array.from({length:3},(_,i)=>queue.run(()=>{events.push(i);time+=3;return i;}));
 const settled=Promise.allSettled(jobs);
 assert.deepEqual(events,[]);turns.shift()();assert.deepEqual(events,[0,1]);assert.equal(turns.length,1);
 controller.abort();turns.shift()();const result=await settled;
 assert.deepEqual(result.map(row=>row.status),['fulfilled','fulfilled','rejected']);assert.deepEqual(events,[0,1]);
 await assert.rejects(queue.run(()=>events.push(4)),{name:'AbortError'});
});

test('complete assets can be consumed while a slower sibling is still downloading',async()=>{
 let release;const slow=new Promise(resolve=>{release=resolve;});const seen=[];
 const run=(async()=>{for await(const asset of readyAssets(['slow','fast'],asset=>asset==='slow'?slow:Promise.resolve(),{progressive:true})){seen.push(asset);if(asset==='fast')release();}})();
 await run;assert.deepEqual(seen,['fast','slow']);
 const atomic=[];for await(const asset of readyAssets(['slow','fast'],()=>Promise.resolve()))atomic.push(asset);assert.deepEqual(atomic,['slow','fast']);
});

test('a failed asset drains outstanding siblings before cleanup',async()=>{
 let release,drained=false;const sibling=new Promise(resolve=>{release=()=>{drained=true;resolve();};});
 const task=(async()=>{for await(const _ of readyAssets(['broken','slow'],asset=>asset==='broken'?Promise.reject(Error('broken')):sibling,{progressive:true})){} })();
 let rejected=false;const finished=task.catch(error=>{rejected=true;assert.equal(error.message,'broken');assert.equal(drained,true);});
 await new Promise(resolve=>setTimeout(resolve,0));assert.equal(rejected,false);release();await finished;
});

test('nearby prototype sources are prioritized without changing native layout data',()=>{
 const prototype=(name,x)=>({name,placements:[{matrix:[...Array(12).fill(0),x,0,0,1]}]});
 const source=[prototype('far',1000),prototype('near',2),prototype('tie',-2)];
 assert.deepEqual(prioritizeRegionPrototypes(source,[0,100,0]).map(p=>p.name),['near','tie','far']);assert.equal(source[0].name,'far');assert.equal(prioritizeRegionPrototypes(source),source);
});
