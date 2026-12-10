import {configureWorldAssetLocations} from '../runtime/asset-locations.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {createCatalogModelLease} from '../runtime/catalog-model-leases.mjs';
const flush=()=>new Promise(r=>setTimeout(r,0));
test('catalog owners isolate compact scenery from full detail but retain the same physical asset',async t=>{
 const url='https://fixture.test/factory.glb?version=1',retained=[],unloaded=[];
 configureWorldAssetLocations({retain:key=>{retained.push(key);return()=>retained.splice(retained.indexOf(key),1);}});
 const options={load:async key=>({key}),unload:async key=>unloaded.push(key)};
 const full=createCatalogModelLease(options),a=createCatalogModelLease({...options,compactModelTextures:true}),b=createCatalogModelLease({...options,compactModelTextures:true});
 t.after(()=>{full.release();a.release();b.release();configureWorldAssetLocations(null);});
 const original=await full.get(url),compact=await a.get(url);
 assert.equal(original.key,url);
 assert.equal(compact.key,url+'#scenery-256');
 assert.equal(await b.get(url),compact);
 assert.deepEqual(retained,[url,url,url]);
 const solid=await a.get(url+'#solid-map');
 assert.equal(solid.key,url+'#solid-map');
 assert.equal(await full.get(url+'#solid-map'),solid,'solid models have no texture variant');
 a.release();await flush();
 assert.deepEqual(unloaded,[]);
 b.release();await flush();
 assert.deepEqual(unloaded,[compact.key]);
 assert.equal(await full.get(url),original);
 full.release();await flush();
 assert.deepEqual(retained,[]);
 assert.deepEqual(unloaded.sort(),[compact.key,original.key,solid.key].sort());
});

test('catalog sources decode once and unload only after the final owner retires',async()=>{
 let loads=0,unloads=0,resolve;const options={load:()=>{loads++;return new Promise(r=>resolve=r);},unload:async()=>{unloads++;}};
 const a=createCatalogModelLease(options),b=createCatalogModelLease(options),first=a.get('fixture-shared');assert.equal(first,b.get('fixture-shared'));await flush();a.release();resolve({});await first;await flush();assert.equal(loads,1);assert.equal(unloads,0);b.release();await flush();assert.equal(unloads,1);
});
test('reacquiring an in-flight source prevents premature disposal; rejection can retry',async()=>{
 let unloads=0,resolve;const options={load:()=>new Promise(r=>resolve=r),unload:async()=>unloads++};const a=createCatalogModelLease(options),first=a.get('fixture-pending');await flush();a.release();const b=createCatalogModelLease(options);assert.equal(b.get('fixture-pending'),first);resolve({});await first;await flush();assert.equal(unloads,0);b.release();await flush();assert.equal(unloads,1);
 const failed=createCatalogModelLease({load:async()=>{throw Error('missing');},unload:async()=>{}});await assert.rejects(failed.get('fixture-error'));failed.release();await flush();const retry=createCatalogModelLease({load:async()=>42,unload:async()=>{}});assert.equal(await retry.get('fixture-error'),42);retry.release();await flush();
});

test('a new owner waits for an already-started cache unload before decoding the same URL',async()=>{
 let loads=0,release;const options={load:async()=>++loads,unload:()=>new Promise(resolve=>release=resolve)};const a=createCatalogModelLease(options);await a.get('fixture-retiring');a.release();await flush();const b=createCatalogModelLease(options),pending=b.get('fixture-retiring');await flush();assert.equal(loads,1);release();assert.equal(await pending,2);b.release();await flush();release();await flush();
});

test('native catalog owners retain disk usage until their final release',async()=>{
 const active=new Map();configureWorldAssetLocations({resolve:path=>path,fetch:fetch,retain:url=>{active.set(url,(active.get(url)||0)+1);let done=false;return()=>{if(done)return;done=true;active.set(url,active.get(url)-1);};}});
 try{const options={load:async()=>({}),unload:async()=>{}},a=createCatalogModelLease(options),b=createCatalogModelLease(options);
  await a.get('fixture-resident');await a.get('fixture-resident');await b.get('fixture-resident');assert.equal(active.get('fixture-resident'),2);
  a.release();assert.equal(active.get('fixture-resident'),1);b.release();assert.equal(active.get('fixture-resident'),0);b.release();assert.equal(active.get('fixture-resident'),0);await flush();
 }finally{configureWorldAssetLocations(null);}
});

test('world substitutions share split sources by material mode and never request the legacy GLB',async t=>{
 const events=[],native='types/structures/staticcrane/staticcrane.glb';
 configureWorldAssetLocations({
  retain:()=>{throw Error('Legacy source was retained');},
  catalogModel(path,{solidMap,onAsset,stripTextures}){
   assert.equal(path,native);
   const mode=solidMap?'solid':'textured';
   return {key:'fixture-plan:'+mode,async load(){
    const document={images:[{uri:'textures/0'}],materials:[{}]};
    if(solidMap)stripTextures(document);
    onAsset('plan');
    onAsset('geometry');
    if(document.images)onAsset('image');
    return {source:{document},async release(){events.push('release:'+mode);}};
   }};
  },
 });
 const options={onAsset:url=>events.push(url),load:async()=>{throw Error('Legacy source was loaded');}};
 const a=createCatalogModelLease({...options,solidMap:true}),b=createCatalogModelLease({...options,solidMap:true}),c=createCatalogModelLease(options);
 t.after(()=>{a.release();b.release();c.release();configureWorldAssetLocations(null);});
 const legacy='https://fixture.test/'+native;
 const first=await a.get(legacy,native);
 assert.equal(first,await b.get(legacy,native));
 assert.deepEqual(events,['plan','geometry']);
 assert.equal(first.document.images,undefined);
 assert.notEqual(await c.get(legacy,native),first);
 assert.deepEqual(events,['plan','geometry','plan','geometry','image']);
 a.release();await flush();
 assert.ok(!events.includes('release:solid'));
 b.release();c.release();await flush();
 assert.deepEqual(events.slice(-2),['release:solid','release:textured']);
});

test('a failed split world source uses the shared legacy lease and preserves the solid mode',async t=>{
 const events=[],url='https://fixture.test/verified-model.glb';
 configureWorldAssetLocations({
  retain:key=>{events.push(['retain',key]);return()=>events.push(['release',key]);},
  catalogModel:()=>({key:'failed-world-model-fixture',async load(){
   events.push(['split']);
   throw Error('Split geometry failed verification');
  }}),
 });
 const options={solidMap:true,load:async key=>{events.push(['legacy',key]);return {key};},async unload(key){events.push(['unload',key]);}};
 const a=createCatalogModelLease(options),b=createCatalogModelLease(options);
 t.after(()=>{a.release();b.release();configureWorldAssetLocations(null);});
 const [first,second]=await Promise.all([a.get(url,'model.glb'),b.get(url,'model.glb')]);
 assert.equal(first,second);
 assert.deepEqual(events,[['split'],['retain',url],['retain',url],['legacy',url+'#solid-map']]);
 a.release();b.release();await flush();
 assert.deepEqual(events.slice(-3),[['release',url],['release',url],['unload',url+'#solid-map']]);
});
