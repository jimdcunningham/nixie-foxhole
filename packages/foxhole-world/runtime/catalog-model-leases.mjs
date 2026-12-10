import {retainWorldAsset} from './asset-locations.mjs';
import {Assets} from 'pixi.js';
import {loadCatalogModel} from './catalog-model.mjs';
import {createSourceLeasePool} from './source-leases.mjs';
const pool=createSourceLeasePool();
export function createCatalogModelLease({compactModelTextures=false,load=loadCatalogModel,unload=url=>Assets.unload(url)}={}){
 const lease=pool.lease({load,unload}),held=new Map();let released=false;
 return {get(url){if(compactModelTextures&&!url.endsWith('#solid-map'))url=new URL('#scenery-256',url).href;if(released)return lease.get(url);if(!held.has(url))held.set(url,retainWorldAsset(url.replace(/#(?:solid-map|scenery-256)$/, "")));return lease.get(url);},
  release(){if(released)return;released=true;lease.release();for(const release of held.values())release();held.clear();}};
}
