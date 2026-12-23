import assert from 'node:assert/strict';
import test from 'node:test';
import {createVisibilityQueue} from '../authoring/lod-visibility-upload.mjs';
function fixture(){
 const data=new Uint32Array(100000*24),gpu=data.slice(),writes=[];
 const store={u32Data:data,stride:24,_textureSource:null,_minDirty:Infinity,_maxDirty:-Infinity,markDirtyRange(a,z){this._minDirty=Math.min(this._minDirty,a);this._maxDirty=Math.max(this._maxDirty,z);},update(){if(this._minDirty<=this._maxDirty){this._buffer.update((this._maxDirty-this._minDirty+1)*96,this._minDirty*96);this._minDirty=Infinity;this._maxDirty=-Infinity;}}};
 store._buffer={_gpuData:{1:{gpuBuffer:{}}},_updateID:0,update(bytes,offset){writes.push({bytes,offset});gpu.set(data.subarray(offset/4,(offset+bytes)/4),offset/4);this._updateID=0;}};
 const queue=createVisibilityQueue(),batch={batch:{storeBuffer:store,_visibilityDirtyId:0}};
 function upload(rows){
  for(const row of rows)queue.mark(batch,row);
  queue.flush();
 }
 return {store,data,gpu,writes,upload,batch};
}
test('sparse LOD changes retain all CPU/GPU bits without uploading intervening rows',()=>{
 const {store,data,gpu,writes,upload}=fixture();data[19]=1;data[90000*24+19]=1;
 upload([90000,0]);assert.deepEqual(gpu,data);assert.equal(writes.reduce((n,w)=>n+w.bytes,0),192);assert.equal(writes.length,2);assert.equal(store._minDirty,Infinity);
});
test('pending native transform and material edits are flushed before sparse visibility',()=>{
 const {store,data,gpu,writes,upload}=fixture();data[50*24+12]=0x80000000;data[50*24+18]=15;store.markDirtyRange(50,50);data[90000*24+19]=1;
 upload([90000]);assert.deepEqual(gpu,data);assert.equal(writes.length,2);assert.equal(writes[0].offset,50*96);
});
test('adjacent and duplicate rows merge, dense changes use one upload',()=>{
 const {data,gpu,writes,upload}=fixture();for(const i of [10,11,14,15])data[i*24+19]=1;
 upload([15,10,14,11,11]);assert.deepEqual(gpu,data);assert.equal(writes.length,1);assert.equal(writes[0].bytes,6*96);
});
for(const mode of ['webgl','unallocated','deferred','baseline'])test(`${mode} retains native upload fallback`,()=>{
 const {store,data,gpu,writes,upload}=fixture();data[19]=1;data[90000*24+19]=1;
 if(mode==='webgl')store._textureSource={};if(mode==='unallocated')store._buffer._gpuData={};if(mode==='deferred')store._buffer._updateID=1;if(mode==='baseline')store.foxholeSparseLodUploads=false;
 upload([0,90000]);assert.equal(writes.length,0);assert.equal(store._minDirty,0);assert.equal(store._maxDirty,90000);store.update();assert.deepEqual(gpu,data);
});

test('bit 31, repeated updates and overflow leave no stale dirty rows',()=>{
 const {writes,upload,batch,store}=fixture();
 upload([95,64,31,32,31]);
 assert.deepEqual(writes.map(w=>w.offset/96),[31,64,95]);
 upload([]);assert.equal(batch.batch._visibilityDirtyId,1);
 writes.length=0;
 upload(Array.from({length:257},(_,i)=>i*8));
 assert.equal(writes.length,0);assert.equal(store._maxDirty,2048);
 store.update();writes.length=0;
 upload([2048,0]);
 assert.deepEqual(writes.map(w=>w.offset/96),[0,2048]);
 assert.equal(batch.batch._visibilityDirtyId,3);
});
