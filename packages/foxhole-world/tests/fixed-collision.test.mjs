import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync,existsSync} from 'node:fs';
import {brotliDecompressSync} from 'node:zlib';
import {catalogBindingFor,catalogPlacementAssets} from '../authoring/catalog-world-policy.mjs';
import {terrainSurfaceSampler} from '../authoring/terrain-surface.mjs';
import {decodeWordPlanar} from '../authoring/word-planar.mjs';
import {obstacleBlockers} from '../runtime/obstacle-blockers.mjs';
import {obstacleFaces} from '../authoring/obstacle-faces.mjs';
import fixed from '../runtime/fixed-collision.json' with {type:'json'};

const frame={x:0,y:0,scale:1};
const matrix=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
const ground=terrainSurfaceSampler({components:[{size:2,offset:0}]},
 new Float32Array([-40,0,40,40,0,40,-40,0,-40,40,0,-40]));
const probe=(x,y,r=.05)=>[{x:x-r,y:y-r},{x:x+r,y:y-r},{x:x+r,y:y+r},{x:x-r,y:y+r}];
function blocker(name,asset,state,visible,pose=matrix){
 const proto={name,catalogBinding:{kind:'fixed',asset},placements:[{matrix:pose,actor:'house'}]};
 return obstacleBlockers({prototypes:[proto]},frame,visible,new Map(),undefined,ground,state);
}

test('a King’s Cage house blocks masonry but leaves its use-area margin free',()=>{
 const check=blocker('VillageWSmallG1_C/$Catalog','villagewsmallg1');
 assert.equal(check(probe(-.7,3)),false);
 assert.equal(check(probe(.2,3)),true);
 assert.equal(check(probe(8.9,3)),false);
 const rotated=blocker('VillageWSmallG1_C/$Catalog','villagewsmallg1',null,undefined,
  [0,0,-1,0,0,1,0,0,1,0,0,0,10,0,-5,1]);
 assert.equal(rotated(probe(7,4.3)),false);
 assert.equal(rotated(probe(7,5.2)),true);
 assert.equal(blocker('VillageWSmallG1_C/$Catalog','villagewsmallg1',null,()=>false)(probe(.2,3)),false);
});

test('relic collision follows the active war state just like the rendered model',()=>{
 const check=flags=>blocker('BPDestroyedRelicBase1_C/$Catalog','destroyedrelicbase1',
  {items:[{iconType:45,x:.5,y:.5,flags}]});
 const built=check(0),destroyed=check(4);
 const authored=blocker('BPDestroyedRelicBase1_C/$Catalog','destroyedrelicbase1');
 let changed=0;
 for(let x=-8;x<=8;x+=.5)for(let y=-8;y<=8;y+=.5){
  const square=probe(x,y);
  assert.equal(authored(square),destroyed(square));
  if(built(square)!==destroyed(square))changed++;
 }
 assert.ok(changed>0);
});

const root=new URL('../../extensions/foxhole/public/foxhole/assets/',import.meta.url);
test('all fixed structures and selectable states in the compact maps have native geometry',
 {skip:!existsSync(new URL('world/index.json',root))},()=>{
 const read=file=>readFileSync(new URL(file,root));
 const unpack=ref=>JSON.parse(brotliDecompressSync(read('world/'+ref.path)));
 const catalog={assets:Object.fromEntries(JSON.parse(read('manifest.v1.json')).assets.map(a=>[a.id,a]))};
 const targets=new Set();
 for(const region of Object.values(JSON.parse(read('world/index.json')).regions)){
  const manifest=unpack(region.manifest);
  const world=unpack(manifest.resources[region.id+'/world.json'].resource);
  if(region.id==='kingscage'){
   const terrain=manifest.resources['kingscage/terrain.bin'];
   const bytes=brotliDecompressSync(read('world/'+terrain.resource.path));
   const sample=terrainSurfaceSampler(unpack(manifest.resources['kingscage/terrain.json'].resource),
    new Float32Array(decodeWordPlanar(bytes,terrain.delta)));
   const houses=world.prototypes.filter(p=>p.catalogBinding?.asset==='villagewsmallg1');
   const check=obstacleBlockers({prototypes:houses},frame,undefined,new Map(),undefined,sample);
   // Two 5 m foundations beside the rotated house. The first only touches
   // the legacy use area, while the second crosses the actual house.
   assert.equal(check(probe(-257.5,21.5,2.5)),false);
   assert.equal(check(probe(-248.5,21.5,2.5)),true);
  }
  for(const proto of world.prototypes){
   if(proto.catalogBinding?.kind!=='fixed')continue;
   for(const id of catalogPlacementAssets(catalogBindingFor(proto,catalog))){
    if(catalog.assets[id].isItem)assert.ok(!fixed.assets[id],id);
    else targets.add(id);
   }
  }
 }
 assert.deepEqual(new Set(Object.keys(fixed.assets)),targets);
 for(const id of targets){
  const bodies=fixed.assets[id].flatMap(c=>c.parts);
  assert.ok(bodies.length,id);
  for(const {vertices,faces} of bodies){
   assert.ok(vertices.every(Number.isFinite),id);
   assert.deepEqual(obstacleFaces(vertices),faces,id);
  }
 }
});
