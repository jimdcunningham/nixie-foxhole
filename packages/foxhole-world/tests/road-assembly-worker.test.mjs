import assert from 'node:assert/strict';
import test from 'node:test';
import {memoryWorldCaches} from './cache-fixture.mjs';
import {createCompactProvider} from '../runtime/compact-provider.mjs';
import {encodeRoadAssembly,readCachedRoadAssembly,roadKey} from '../runtime/recipe-cache.mjs';
import {packRoadAssembly,unpackRoadAssembly} from '../runtime/road-assembly-pack.mjs';

const base='https://test.invalid/world/',hash='b'.repeat(64),cacheName='foxhole-world-recipes-v1';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function until(condition){
 for(let i=0;i<100&&!condition();i++)await tick();
 assert.ok(condition(),'controlled operation did not start');
}
async function fixture(t){
 const storage=memoryWorldCaches(),workers=[];
 class Worker{
  constructor(url){assert.ok(url.href.endsWith('/road-assembly-worker.mjs'));workers.push(this);}
  ready(){this.onmessage({data:{kind:'foxhole-worker-ready'}});}
  postMessage(bytes,transfer){this.input=structuredClone(bytes,{transfer});}
  async reply(){this.onmessage({data:await encodeRoadAssembly(this.input)});}
  terminate(){this.stopped=true;}
 }
 for(const [key,value] of Object.entries({Worker,location:{href:base},caches:storage.api})){
  const previous=Object.getOwnPropertyDescriptor(globalThis,key);
  Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
  t.after(()=>{if(previous)Object.defineProperty(globalThis,key,previous);else delete globalThis[key];});
 }
 const provider=await createCompactProvider({baseUrl:base,deferTerrainDetail:true,
  entry:{id:'fixture',manifest:{hash},terrainPreview:true,terrainPreviewResources:{}}});
 t.after(async()=>{provider.destroy();await provider.whenDisposed();});
 const rows=storage.rows(cacheName);
 return {provider,workers,storage,rows,read:()=>readCachedRoadAssembly(base,hash,{cachesApi:storage.api})};
}

test('only the owned road copy transfers and writes the same cache entry as a borrowed input',async t=>{
 const {provider,workers,rows,read}=await fixture(t);
 const snapshot={version:1,chunks:[{shoulder:{p:new Float32Array([1,2,3]),ix:new Uint32Array([0,1,2])}}]};
 const copy=packRoadAssembly(snapshot),expected=copy.slice(0);
 await provider.writeRoadAssembly(expected);
 const raw=()=>rows.get(roadKey(base,hash)).clone().arrayBuffer();
 const before=await raw();
 assert.equal(workers.length,0);
 const task=provider.writeRoadAssembly(copy,{transfer:true});
 await until(()=>workers.length);
 const worker=workers[0];worker.ready();
 assert.equal(copy.byteLength,0);
 assert.deepEqual(worker.input,expected);
 assert.deepEqual(unpackRoadAssembly(worker.input),snapshot);
 await worker.reply();await task;
 assert.ok(worker.stopped);
 assert.deepEqual(await raw(),before);
 assert.deepEqual(await read(),expected);
 assert.equal(provider.metrics.decodeMs,0);
 assert.equal(provider.metrics.cacheWriteFailures,0);
});

test('an unavailable encoder or a borrowed view still uses the original cache writer',async t=>{
 const {provider,workers,read}=await fixture(t);
 const bytes=new Uint8Array([7,2,3,8]);
 await provider.writeRoadAssembly(bytes.subarray(1,3),{transfer:true});
 assert.deepEqual(new Uint8Array(await read()),new Uint8Array([2,3]));
 assert.equal(workers.length,0);
 globalThis.Worker=class {constructor(){throw Error('blocked by host');}};
 await provider.writeRoadAssembly(bytes.buffer,{transfer:true});
 assert.deepEqual(new Uint8Array(await read()),bytes);
 assert.equal(bytes.byteLength,4);
 assert.equal(provider.metrics.cacheWriteFailures,0);
});

test('failed transferred jobs cannot replace the existing road cache or fail the layer',async t=>{
 const {provider,workers,read}=await fixture(t);
 const previous=new Uint8Array([1,2,3]).buffer;
 await provider.writeRoadAssembly(previous);
 for(const fail of [
  worker=>worker.onerror({message:'worker failed'}),
  worker=>worker.onmessage({data:{error:'compression failed'}}),
  worker=>worker.onmessage({data:{compressed:new ArrayBuffer(5),outputHash:'invalid'}}),
 ]){
  const count=workers.length;
  const task=provider.writeRoadAssembly(previous.slice(0),{transfer:true});
  await until(()=>workers.length>count);
  const worker=workers[count];worker.ready();fail(worker);
  await task;
  assert.ok(worker.stopped);
  assert.deepEqual(await read(),previous);
  assert.equal(provider.metrics.cacheWriteFailures,count+1);
 }
});

for(const ready of [false,true])test('disposal releases a road encoder '+(ready?'after':'before')+' transfer',async t=>{
 const {provider,workers,rows}=await fixture(t);
 const bytes=new ArrayBuffer(4);
 const task=provider.writeRoadAssembly(bytes,{transfer:true});
 await until(()=>workers.length);
 if(ready)workers[0].ready();
 provider.destroy();await task;await provider.whenDisposed();
 assert.equal(bytes.byteLength,ready?0:4);
 assert.ok(workers[0].stopped);
 assert.equal(rows.size,0);
 assert.equal(provider.metrics.cacheWriteFailures,0);
});

test('provider disposal waits for the retained road cache write after encoding',async t=>{
 const {provider,storage,workers,read}=await fixture(t);
 const open=storage.api.open,gate=Promise.withResolvers();
 let writing=false,disposed=false;
 storage.api.open=async name=>{
  const cache=await open(name),put=cache.put;
  if(name===cacheName)cache.put=async(...args)=>{writing=true;await gate.promise;return put(...args);};
  return cache;
 };
 const bytes=new Uint8Array([2,3,4]).buffer;
 const task=provider.writeRoadAssembly(bytes.slice(0),{transfer:true});
 try{
  await until(()=>workers.length);
  workers[0].ready();await workers[0].reply();
  await until(()=>writing);
  provider.destroy();provider.whenDisposed().then(()=>disposed=true);
  await tick();assert.equal(disposed,false);
 }finally{gate.resolve();}
 await task;await provider.whenDisposed();
 assert.deepEqual(await read(),bytes);
});
