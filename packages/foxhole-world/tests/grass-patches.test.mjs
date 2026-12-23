import test from 'node:test';
import assert from 'node:assert/strict';
import {grassPatches} from '../runtime/grass-patches.mjs';

const data={
 cells:[{x:-32,y:-32,step:32,size:3,weights:btoa(String.fromCharCode(...Array(9).fill(255))),layer:'green'}],
 varieties:{green:[{density:100,scale:{Min:.5,Max:1},rotate:true,path:'blade'}]}
};
const camera={position:[0,8,0]};
test('native weights, terrain gaps and quality control blade placement',()=>{
 const sample=x=>x<0?null:2;
 const full=grassPatches(data,sample)(camera);
 const low=grassPatches(data,sample,'minimal')(camera);
 assert.ok(low.length && low.length<full.length);
 const keys=new Set(full.map(row=>row.point.join()));
 assert.ok(low.every(row=>keys.has(row.point.join())));
 assert.ok(full.every(({point:[x,h]})=>x>=0&&h===2));
 const cells=[{...data.cells[0],weights:btoa('\0'.repeat(9))}];
 assert.deepEqual(grassPatches({...data,cells},sample)(camera),[]);
});
test('cache nearby tiles and restore the same distribution after overview',()=>{
 const get=grassPatches(data,()=>0);
 const first=get(camera);
 assert.equal(first,get({position:[1,9,-1]}));
 const matrices=new Set(first.map(row=>row.matrix));
 assert.ok(get({position:[5,9,0]}).some(row=>matrices.has(row.matrix)));
 assert.equal(get({...camera,orthographicHeight:200}),null);
 assert.deepEqual(first,get(camera));
});

test('turning in place reallocates grass to the visible field in region space',()=>{
 const get=grassPatches(data,()=>0,'full',[400,-200,32]);
 const planes=new Float32Array(24);
 planes.set([1,0,0,-400]);
 const right=get({...camera,planes});
 assert.ok(right.length>0&&right.every(r=>r.point[0]>=-2));
 planes.set([-1,0,0,400]);
 const left=get({...camera,planes});
 assert.ok(left.length>0&&left.every(r=>r.point[0]<=2));
 assert.equal(left,get({...camera,planes}));
});
test('distant ground beyond the old circle thins and tapers before the cutoff',()=>{
 const field={...data,cells:[{...data.cells[0],step:64,x:-64,y:-64}]};
 const get=grassPatches(field,()=>0);
 const rows=get({position:[-32,5,0]});
 const count=x=>rows.filter(r=>Math.abs(r.point[0]-x)<5);
 assert.ok(count(20).length>count(45).length);
 assert.ok(count(45).length&&count(45).every(r=>r.fade>0&&r.fade<.5));
 assert.ok(rows.every(r=>r.point[0]<64));
});

test('moving selections reuse alternate rows without changing the last uploaded view',()=>{
 const get=grassPatches(data,()=>0);
 const a=get(camera),snapshot=structuredClone(a),objects=new Set(a);
 const b=get({position:[4,8,0]});
 assert.notEqual(a,b);assert.deepEqual(a,snapshot);
 const c=get(camera);
 assert.equal(c,a);assert.deepEqual(c,snapshot);
 assert.ok(c.every(row=>objects.has(row)));
 assert.equal(get(camera),c);
});
