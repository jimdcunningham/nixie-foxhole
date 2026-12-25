import test from 'node:test';
import assert from 'node:assert/strict';
import {createTerrainPlanningOverlays} from '../authoring/terrain-planning-overlays.mjs';
test('activity images share the planning sampler and stable frames or pulse updates never upload images again',()=>{
 const overlay=createTerrainPlanningOverlays(),size=512,image=new Uint8ClampedArray(size*size*4),heat=new Uint8ClampedArray(image.length);
 image.set([230,50,10,200]);heat.set([255,180,20,120]);
 try{
  overlay.set({front:true,hotspots:true,frontImage:image,heatImage:heat,heatAlpha:.5});
  assert.equal(overlay.source.width,size);assert.equal(overlay.source.height,size*3+1);
  const bytes=overlay.source.resource;
  assert.deepEqual([...bytes.slice(size*(size+1)*4,size*(size+1)*4+4)],[230,50,10,200]);
  assert.deepEqual([...bytes.slice(size*(size*2+1)*4,size*(size*2+1)*4+4)],[255,180,20,120]);
  assert.equal(overlay.set({front:true,hotspots:true,frontImage:image,heatImage:heat,heatAlpha:.5}),false);
  assert.equal(overlay.set({front:true,hotspots:true,frontImage:image,heatImage:heat,heatAlpha:.6}),true);assert.equal(overlay.source.resource,bytes);
  overlay.set({front:false,hotspots:false});assert.equal(overlay.source.resource,bytes);
  const updated=new Uint8ClampedArray(image);updated[0]=123;overlay.set({front:true,frontImage:updated});assert.notEqual(overlay.source.resource,bytes);
 }finally{overlay.destroy();}
});

test('base coverage uses screen-space strokes independently of frontline pixels',()=>{
 const overlay=createTerrainPlanningOverlays(),baseRings=[[10,20,150,0xd2b48c],[11,18,100,0xd2b48c]];
 try{
  assert.ok(overlay.set({baseRings}));
  assert.ok(overlay.enabled);
  assert.deepEqual([...new Float32Array(overlay.source.resource.buffer,0,4)],baseRings[0]);
  assert.equal(overlay.activityInfo[3],2);
  assert.equal(overlay.set({baseRings}),false);
  for(const bit of [overlay.bit,overlay.waterBit,overlay.solidWaterBit]){
   for(const source of [bit.gl.fragment.end,bit.gpu.fragment.end]){
    assert.match(source,/baseOpacity=max/);
    assert.match(source,/baseOpacity=max[(]baseOpacity,opacity[)];\s*}\s*finalColor=mix[(]finalColor,baseTint/);
   }
   assert.match(bit.gl.fragment.end,/fwidth[(]distanceToRing[)]/);
   assert.doesNotMatch(bit.gpu.fragment.end,/for[(]int|planningScalar[(]i[*]4[+]3[)]/);
  }
  overlay.set({});assert.equal(overlay.enabled,false);
 }finally{overlay.destroy();}
});

test('harvest bands preserve base colors and reserve both records before RDZ exclusions',()=>{
 const overlay=createTerrainPlanningOverlays();
 try{
  overlay.set({baseRings:[[1,2,80,123],[3,4,27,456,15]]});
  assert.equal(overlay.activityInfo[3],3);
  assert.deepEqual([...new Float32Array(overlay.source.resource.buffer,0,12)],[1,2,80,123,3,4,-27,456,3,4,15,456]);
 }finally{overlay.destroy();}
});
