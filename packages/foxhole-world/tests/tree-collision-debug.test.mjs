import test from 'node:test';
import assert from 'node:assert/strict';
import {Container3D} from '@pixi/3d';
import {createTreeCollisionDebug} from '../runtime/tree-collision-debug.mjs';
import {treePlacementShapes} from '../runtime/tree-blockers.mjs';
import {applyRegionFrame} from '../runtime/spatial-frame.mjs';
import profiles from '../runtime/tree-collision.json' with {type:'json'};

// A rotated, scaled, translated instance of every exported collision family.
const matrix=[0,0,-2,0, 0,2,0,0, 2,0,0,0, 450,22,-871,1];
const prototypes=Object.keys(profiles).map(path=>({
 path,category:profiles[path][0].vegetation?'vegetation':'trees',placements:[{matrix}],
}));
const frame={x:-90000,y:23000,scale:32};
const distance=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));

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
