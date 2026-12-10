import {resolveWorldCatalogModel,retainWorldAsset} from './asset-locations.mjs';
import {Assets} from 'pixi.js';
import {loadCatalogModel,prepareCatalogModel} from './catalog-model.mjs';
import {createSourceLeasePool} from './source-leases.mjs';
import {stripMapTextures} from './solid-map-materials.mjs';
const pool=createSourceLeasePool();
const deliveryPool=createSourceLeasePool();
export function createCatalogModelLease({compactModelTextures=false,solidMap=false,renderer,onAsset=()=>{},load=loadCatalogModel,unload=url=>Assets.unload(url)}={}){
 const lease=pool.lease({load,unload}),held=new Map(),deliveries=new Map();
 const split=deliveryPool.lease({
  load:key=>prepareCatalogModel(()=>deliveries.get(key).load()),
  unload:(_key,result)=>result.release(),
 });
 let released=false;
 function getLegacy(url,path){
  if(released)return lease.get(url);
  if(path)onAsset(url);
  if(solidMap)url=new URL('#solid-map',url).href;
  else if(compactModelTextures&&!url.endsWith('#solid-map'))url=new URL('#scenery-256',url).href;
  if(!held.has(url))held.set(url,retainWorldAsset(url.replace(/#(?:solid-map|scenery-256)$/, "")));
  return lease.get(url);
 }
 return {
  get(url,path){
   if(released)return lease.get(url);
   let delivery;
   if(path){
    try{delivery=resolveWorldCatalogModel(path,{solidMap,renderer,onAsset,stripTextures:stripMapTextures});}
    catch{return getLegacy(url,path);}
   }
   if(!delivery)return getLegacy(url,path);
   deliveries.set(delivery.key,delivery);
   return split.get(delivery.key).then(result=>result.source,()=>getLegacy(url,path));
  },
  release(){if(released)return;released=true;lease.release();split.release();for(const release of held.values())release();held.clear();}};
}
