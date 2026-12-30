import test from 'node:test';
import assert from 'node:assert/strict';
import {Container3D} from '@pixi/3d';
import {createTreeCollisionDebug} from '../runtime/tree-collision-debug.mjs';
import {treeBlockers,treePlacementShapes} from '../runtime/tree-blockers.mjs';
import {normalizeWorldModelLayers} from '../authoring/world-model-layers.mjs';
import {applyRegionFrame} from '../runtime/spatial-frame.mjs';
import profiles from '../runtime/tree-collision.json' with {type:'json'};

// A rotated, scaled, translated instance of every exported collision family.
const matrix=[0,0,-2,0, 0,2,0,0, 2,0,0,0, 450,22,-871,1];
const prototypes=Object.keys(profiles).map(path=>({
 path,category:profiles[path][0].vegetation?'vegetation':'trees',placements:[{matrix}],
}));
const frame={x:-90000,y:23000,scale:32};
const distance=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));

// Umbral Wildwood M13k5, by the Aircraft Depot. In-game storage box checks
// accepted both upright trunks and reported AREA OBSTRUCTED on the fallen log.
// These transforms come from the compact world export. Both ruined pines have
// cooked triangles but no simple shape, despite sharing FoliageBlocking with the log.
test('only the fallen log blocks a storage box and appears in the Umbral collision overlay',t=>{
 const instance=(name,matrix)=>({
  name,path:`War/Content/Meshes/Environment/Foliage/${name}.${name}`,category:'vegetation',placements:[{matrix}],
 });
 const data=normalizeWorldModelLayers({prototypes:[
  instance('Pine01Ruined',[-.6524353,-.026743889,-.69873047,0, -.029418945,.9613514,-.009033203,0, .6986389,.015227318,-.65289307,0, 456.6282,8.454,-618.3641,1]),
  instance('Pine02Ruined',[.82611084,.07108688,.55462646,0, -.058929443,.9955673,-.039733887,0, -.55599976,0,.82818604,0, 454.70343,7.9526577,-619.19,1]),
  instance('DeadTree03',[-.8118286,.07291031,.38226318,0, .06604004,.9031496,-.030944824,0, -.38345337,0,-.8144531,0, 455.57538,7.952655,-625.23096,1]),
 ]});
 const blocks=treeBlockers(data,frame);
 for(const {name,placements} of data.prototypes){
  const [east,elevation,north]=placements[0].matrix.slice(12);
  // BPStorageBoxGhost.BuildFootprint has 90/45/45 cm half-extents and a +42 cm Z offset.
  const footprint=[[-.9,-.45],[.9,-.45],[.9,.45],[-.9,.45]].map(([dx,dy])=>({
   x:frame.x+(east+dx)*frame.scale,y:frame.y+(-north+dy)*frame.scale,
  }));
  footprint.placementHeightMetres={min:elevation-.03,max:elevation+.87};
  assert.equal(blocks(footprint),name==='DeadTree03',name);
 }
 const debug=createTreeCollisionDebug(data);
 t.after(()=>debug.dispose());
 assert.equal(debug.root.children.length,1);
 assert.equal(debug.root.children[0].size,1);
 const shapes=[...treePlacementShapes(data,frame)];
 assert.equal(shapes.length,1);
 assert.equal(shapes[0].type,'capsule');
});

test('debug mesh tips, radii and hull vertices coincide with the placement shapes in board space',()=>{
 const data={prototypes},shapes=[...treePlacementShapes(data,frame)];
 assert.equal(shapes.length,Object.values(profiles).flat().length);
 const debug=createTreeCollisionDebug(data),batch=debug.root.children[0];
 assert.equal(batch.size,shapes.length);
 assert.equal(batch.cull,'gpu');
 const {data:transforms,offset,stride}=batch.matrices;
 shapes.forEach((shape,i)=>{
  const m=transforms.subarray(offset+i*stride,offset+i*stride+16);
  const geometry=batch.items[i].geometry;
  const pos=geometry.attributes.aPosition.buffer.data;
  const board=(x,y,z)=>[frame.x+x*frame.scale,frame.y-z*frame.scale,y*frame.scale];
  if(shape.type==='convex'){
   assert.deepEqual([...geometry.indexBuffer.data],shape.indices);
   shape.vertices.forEach((v,j)=>assert.ok(distance(board(...pos.slice(j*3,j*3+3)),v)<.003));
  }else{
   const half=Math.max(...pos.filter((_,j)=>j%3===1));
   const axis=shape.b.map((v,j)=>v-shape.a[j]),length=Math.hypot(...axis);
   assert.ok(Math.abs(Math.hypot(m[0],m[1],m[2])*frame.scale-shape.radius)<.001);
   for(const sign of [-1,1]){
    const tip=board(...[0,1,2].map(j=>m[12+j]+sign*m[4+j]*half));
    const expected=(sign<0?shape.a:shape.b).map((v,j)=>v+sign*shape.radius*axis[j]/length);
    assert.ok(distance(tip,expected)<.003);
   }
  }
 });
 debug.dispose();
});

test('debug toggling releases shared geometry, reflected geometry and materials exactly once',t=>{
 const parent=new Container3D();
 const debug=createTreeCollisionDebug({prototypes:[...prototypes,...prototypes]});
 parent.addChild(debug.root);
 const batch=debug.root.children[0];
 const resources=new Set(batch.items.flatMap(item=>[item.geometry,item.material]));
 assert.ok(resources.size<batch.size);
 applyRegionFrame({root:parent,materials:[],terrainPass:{}},frame);
 for(const item of batch.items)resources.add(item.geometry);
 const releases=[...resources].map(resource=>t.mock.method(resource,'destroy'));
 debug.dispose();
 debug.dispose();
 assert.equal(parent.children.length,0);
 for(const release of releases)assert.equal(release.mock.callCount(),1);
 parent.destroy();
});

test('no batch is allocated for an empty region',()=>{
 const debug=createTreeCollisionDebug({prototypes:[]});
 assert.equal(debug.root.children.length,0);
 debug.dispose();
});
