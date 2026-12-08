import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {waterSurfaceSampler} from '../runtime/water-surface.mjs';

test('water follows its rendered triangle heights without spanning dry gaps',()=>{
 const p=new Float32Array([0,10,0, 10,20,0, 0,30,10, 20,8,0, 30,8,0, 20,8,10]);
 const sample=waterSurfaceSampler(p,new Uint32Array([0,1,2,3,4,5]));
 assert.equal(sample(2,3),18);assert.equal(sample(22,2),8);
 for(const point of [[8,8],[15,0],[-1,0],[NaN,0]])assert.equal(sample(...point),null);
});
test('overlapping water selects the upper surface, including reversed winding and negative levels',()=>{
 const p=new Float32Array([-70,-10,-70, -60,-10,-70, -70,-10,-60, -70,-5,-70, -60,-5,-70, -70,-5,-60]);
 for(const indices of [[0,1,2,5,4,3],[5,4,3,0,1,2]])assert.equal(waterSurfaceSampler(p,new Uint32Array(indices))(-68,-68),-5);
});

test('water keeps shared edges and highest hits across signed bin boundaries',()=>{
 const p=new Float32Array([63,2,-65,65,2,-65,63,2,-63,65,2,-63,63,7,-65,65,7,-65,63,7,-63]);
 const sample=waterSurfaceSampler(p,new Uint32Array([0,1,2,1,3,2,6,5,4]));
 assert.equal(sample(64,-64),7,'the top triangle covers the same edge as both lower faces');
 assert.equal(sample(64.5,-63.5),2,'an inland point outside the upper face still takes the lower surface');
 assert.ok(Math.abs(sample(64+1e-8,-64)-7)<1e-6,'the edge tolerance is preserved');
 assert.equal(sample(65.5,-64),null,'a dry point in an occupied bin stays dry');
 assert.equal(sample(160,-64),null,'an empty bin in an occupied row stays dry');
 assert.equal(sample(64,160),null,'an empty row stays dry');
});

test('water ranges cover interpolated and overlapping heights across bins', () => {
 const points = new Float32Array([63, -3, -65, 65, 17, -65, 63, 4, -63, 64, 22, -64, 65, 24, -64, 65, 28, -63]);
 const sample = waterSurfaceSampler(points, new Uint32Array([0, 1, 2, 3, 4, 5]));
 const range = sample.heightRange(63, -65, 65, -63);
 assert.ok(range.min <= -3 && range.max >= 28);
 for (let x = 63; x <= 65; x += 0.125) for (let z = -65; z <= -63; z += 0.125) {
  const height = sample(x, z);
  assert.ok(height === null || (height >= range.min && height <= range.max));
 }
 assert.equal(sample.heightRange(0, 0, 4, 4), null);
});

test('water bins skip low triangles while preserving the highest qualifying surface', () => {
 const points = new Float32Array([0, 2, 0, 20, 3, 0, 0, 4, 20, 0, 7, 0, 20, 8, 0, 0, 9, 20]);
 const sample = waterSurfaceSampler(points, new Uint32Array([0, 1, 2, 3, 4, 5]));
 const height = sample(3, 4);
 assert.ok(height > 7);
 assert.equal(sample(3, 4, 6), height);
 assert.equal(sample(3, 4, height), null);
 assert.equal(sample(3, 4, 12), null);
});

test('regional water samples follow the board frame, layer visibility and disposal',()=>{
 const source=readFileSync(new URL('../runtime/load-compact-region.mjs',import.meta.url),'utf8');
 const method=source.match(/  sampleWater\(x,y,minimum=-Infinity\)\{[\s\S]*?\n  \},/)[0].trim().slice(0,-1);
 const calls=[],state={disposed:false,frame:{x:1000,y:-500,scale:32},layerFlags:{},sampleWater:(x,z,minimum)=>{calls.push([x,z,minimum]);return 5;}};
 const query=runInNewContext('({'+method+'}).sampleWater',state);
 assert.equal(query(1064,-596),160);assert.deepEqual(calls,[[2,3,-Infinity]]);
 assert.equal(query(1064,-596,128),160);
 assert.ok(calls[1][2]<4&&calls[1][2]>3.99);
 assert.equal(query(1064,-596,160),null);
 state.layerFlags.water=false;assert.equal(query(1064,-596),null);
 state.layerFlags.water=true;state.disposed=true;assert.equal(query(1064,-596),null);
 state.disposed=false;assert.equal(query(1e9,1e9),null);
 state.sampleWater=null;assert.equal(query(1064,-596),null);
});
