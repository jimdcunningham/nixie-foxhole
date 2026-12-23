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
 assert.ok(get({position:[5,9,0]}).some(row=>first.includes(row)));
 assert.equal(get({...camera,orthographicHeight:200}),null);
 assert.deepEqual(first,get(camera));
});
