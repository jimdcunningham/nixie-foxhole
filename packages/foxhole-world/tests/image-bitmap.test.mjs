import test from 'node:test';
import assert from 'node:assert/strict';
import {decodeWorldImage} from '../runtime/image-bitmap.mjs';
test('compact scenery scales the longest edge to 256 and closes only replaced bitmaps',async t=>{
 const original=globalThis.createImageBitmap;
 t.after(()=>{globalThis.createImageBitmap=original;});
 for(const [width,height,expectedWidth,expectedHeight] of [[1024,512,256,128],[301,600,128,256],[1,2048,1,256]]){
  let closed=0;
  const full={width,height,close(){closed++;}},small={width:expectedWidth,height:expectedHeight},calls=[];
  globalThis.createImageBitmap=async(input,options)=>{calls.push({input,options});return input===full?small:full;};
  const bytes=new Uint8Array([1]);
  assert.equal(await decodeWorldImage(bytes),full,'unflagged images retain full resolution');
  assert.equal(closed,0);
  assert.equal(await decodeWorldImage(bytes,'no-premultiply-alpha',true),small);
  assert.equal(calls.length,3);
  assert.equal(calls[2].input,full);
  assert.deepEqual(calls[2].options,{premultiplyAlpha:'none',colorSpaceConversion:'none',resizeWidth:expectedWidth,resizeHeight:expectedHeight,resizeQuality:'high'});
  assert.equal(closed,1);
 }
});

test('compact scenery leaves small images and unsupported resizes usable',async t=>{
 const original=globalThis.createImageBitmap;
 t.after(()=>{globalThis.createImageBitmap=original;});
 const full={width:256,height:128,close(){assert.fail('the returned bitmap must stay open');}};
 let resizes=0;
 globalThis.createImageBitmap=async input=>{
  if(input===full){resizes++;throw new Error('resize unavailable');}
  return full;
 };
 assert.equal(await decodeWorldImage(new Blob(),undefined,true),full);
 assert.equal(resizes,0);
 full.width=512;
 assert.equal(await decodeWorldImage(new Blob(),undefined,true),full);
 assert.equal(resizes,1);
});

test('world image decode associates upload-premultiplied colors and preserves data maps',async()=>{
 const previous=globalThis.createImageBitmap,calls=[];globalThis.createImageBitmap=async(blob,options)=>{calls.push({blob,options});return 'bitmap';};
 try{const blob=new Blob([new Uint8Array([1,2,3])]);assert.equal(await decodeWorldImage(blob),'bitmap');await decodeWorldImage(new Uint8Array([1,2,3]),'no-premultiply-alpha');await decodeWorldImage(blob,'premultiplied-alpha');assert.equal(calls[0].blob,blob);assert.deepEqual(calls.map(c=>c.options.premultiplyAlpha),['premultiply','none','none']);assert.ok(calls.every(c=>c.options.colorSpaceConversion==='none'));assert.deepEqual(new Uint8Array(await calls[1].blob.arrayBuffer()),new Uint8Array([1,2,3]));}finally{globalThis.createImageBitmap=previous;}
});

test('image decoding bounds overlapping native allocations and drains queued work',async()=>{
 const original=globalThis.createImageBitmap,gates=[];let calls=0,active=0,peak=0;
 globalThis.createImageBitmap=()=>new Promise(resolve=>{calls++;peak=Math.max(peak,++active);gates.push(()=>{active--;resolve({width:32,height:32});});});
 try{
  const tasks=Array.from({length:5},()=>decodeWorldImage(new Uint8Array([1])));
  await new Promise(setImmediate);assert.equal(calls,2);assert.equal(peak,2);
  gates.shift()();await new Promise(setImmediate);assert.equal(calls,3);assert.equal(active,2);
  while(calls<5||gates.length){gates.shift()?.();await new Promise(setImmediate);}
  assert.equal((await Promise.all(tasks)).length,5);assert.equal(peak,2);
 }finally{globalThis.createImageBitmap=original;}
});
