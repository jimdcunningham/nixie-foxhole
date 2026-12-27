import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {brotliDecompressSync} from 'node:zlib';
import {terrainSurfaceSampler} from '../authoring/terrain-surface.mjs';
import {decodeWordPlanar} from '../authoring/word-planar.mjs';
import {obstacleFaces} from '../authoring/obstacle-faces.mjs';
import {waterSurfaceSampler} from '../runtime/water-surface.mjs';
import {obstacleBlockers} from '../runtime/obstacle-blockers.mjs';
import profiles from '../runtime/obstacle-collision.json' with {type:'json'};
import faces from '../runtime/obstacle-faces.json' with {type:'json'};

test('every published native convex body has its own matching face indices',()=>{
 assert.deepEqual(Object.keys(profiles),Object.keys(faces));
 for(const [path,bodies] of Object.entries(profiles))
  assert.deepEqual(bodies.map(obstacleFaces),faces[path],path);
});

const frame={x:4000,y:-3000,scale:32};
function square(x,y,size=1){
 return [[x,y],[x+size,y],[x+size,y+size],[x,y+size]]
  .map(([u,v])=>({x:frame.x+frame.scale*u,y:frame.y+frame.scale*v}));
}
const wall={path:'War/Content/Meshes/Environment/Towns/Walls/CoverFullStoneWall2',placements:[
 {actor:'wall',matrix:[-1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]}
]};
for(const mode of ['preview','landscape']){
 test(mode+' follows sloping terrain, actor visibility and mirrored native walls',()=>{
  const points=new Float32Array([-4,0,4, 4,12,4, -4,0,-4, 4,12,-4]);
  const surface=mode==='preview'?waterSurfaceSampler(points,[0,1,2,1,3,2]):
   terrainSurfaceSampler({components:[{size:2,offset:0}]},points);
  let visible=true;
  const check=obstacleBlockers({prototypes:[wall]},frame,()=>visible,undefined,undefined,surface);
  assert.equal(check(square(-1,-.1,.2)),false);
  assert.equal(check(square(-3.7,-.1,.2)),true);
  assert.equal(check(square(-3.7,-1,6)),true);
  visible=false;
  assert.equal(check(square(-3.7,-.1,.2)),false);
 });
}

const root=new URL('../../extensions/foxhole/public/foxhole/assets/world/',import.meta.url);
test('King’s Cage G8–G10 reject buried portions while retaining exposed rocks on slopes',
 {skip:!existsSync(new URL('index.json',root))},()=>{
 const read=file=>readFileSync(new URL(file,root));
 const unpack=ref=>brotliDecompressSync(read(ref.path));
 const index=JSON.parse(read('index.json'));
 const manifest=JSON.parse(unpack(index.regions.kingscage.manifest));
 const resource=key=>manifest.resources['kingscage/'+key];
 const json=key=>JSON.parse(unpack(resource(key).resource));
 const terrain=resource('terrain.bin');
 const source=new Float32Array(decodeWordPlanar(unpack(terrain.resource),terrain.delta));
 const surface=terrainSurfaceSampler(json('terrain.json'),source);
 const check=obstacleBlockers(json('world.json'),frame,undefined,undefined,undefined,surface);
 for(const [x,y] of [[-328,-70],[-342,115],[-281,180]])assert.equal(check(square(x,y)),false,[x,y].join());
 for(const [x,y] of [[-342,-70],[-297,55],[-271,180],[-342,292]])assert.equal(check(square(x,y)),true,[x,y].join());
});

test('both ends of a placement interval constrain a native hull and cached contacts',()=>{
 const points=new Float32Array([-5,0,5, 5,0,5, -5,0,-5, 5,0,-5]);
 const surface=waterSurfaceSampler(points,[0,1,2,1,3,2]);
 const raised=structuredClone(wall);
 raised.placements[0].matrix[13]=4.25; // Native wall extends from -2 to 1.5 m.
 for(const sampler of [surface,undefined]){
  const check=obstacleBlockers({prototypes:[raised]},frame,undefined,undefined,()=>0,sampler);
  const query=(min,max)=>check(Object.assign(square(-1,-.1,.2),{placementHeightMetres:{min,max}}));
  assert.equal(check(square(-1,-.1,.2)),false);
  assert.equal(query(.02,2.7),true);
  assert.equal(query(6,8),false);
  assert.equal(query(0,1.54),false);
  assert.equal(query(.02,2.7),true);
 }
});
