import test from 'node:test';
import assert from 'node:assert/strict';
import {regionBorderDistance,rdzExemptions,inRapidDecayZone,contourDistance} from '../authoring/terrain-overlay-policy.mjs';
import {createTerrainPlanningOverlays,terrainPlanningOverlayBit} from '../authoring/terrain-planning-overlays.mjs';
import {LiveTerrainPass} from '../authoring/live-terrain.mjs';
const icon=(type,x,z)=>({iconType:type,x:x/2184+.5,y:.5-z/1890});

test('RDZ uses perpendicular metres on all six region edges, including diagonal edges',()=>{
 const k=546/945,n=Math.hypot(1,k);
 for(const sx of [-1,1])for(const sz of [-1,1]){
  for(const d of [0,149.99,150.01]){
   const x=sx*(819-d/n),z=sz*(472.5-d*k/n);
   assert.ok(Math.abs(regionBorderDistance(x,z)-d)<1e-8);
   assert.equal(inRapidDecayZone(x,z),d<=150);
  }
 }
 for(const sign of [-1,1]){assert.equal(inRapidDecayZone(0,sign*796),true);assert.equal(inRapidDecayZone(0,sign*794),false);assert.equal(inRapidDecayZone(0,sign*946),false);}
 assert.equal(inRapidDecayZone(0,0),false);
});

test('current war fields/mines/world bases cut exact 50 m holes; spawn candidates and ordinary facilities do not',()=>{
 for(const type of [20,21,23,27,32,35,38,40,45,46,47,56,57,58,61,62]){
  const circles=rdzExemptions({items:[icon(type,0,850)]});assert.equal(circles.length,1,String(type));
  assert.equal(inRapidDecayZone(49.9,850,circles),false);assert.equal(inRapidDecayZone(50.1,850,circles),true);
 }
 for(const type of [11,17,34,55,-2,75])assert.deepEqual(rdzExemptions({items:[icon(type,0,850)]}),[],'no unsupported exemption for '+type);
 assert.deepEqual(rdzExemptions(null),[]);
 assert.deepEqual(rdzExemptions({items:[icon(20,0,0),{iconType:20,x:NaN,y:0}]}),[]);
});

test('duplicate and reordered map snapshots retain exemption storage; turning RDZ off does not erase Topo',()=>{
 const overlay=createTerrainPlanningOverlays(),a=icon(20,0,850),b=icon(45,100,850);
 try{
  assert.equal(overlay.set({rdz:true,topo:true},{items:[a,b,a]}),true);assert.equal(overlay.info[2],2);
  const bytes=overlay.source.resource;assert.equal(overlay.set({rdz:true,topo:true},{items:[b,a]}),false);assert.equal(overlay.source.resource,bytes);
  assert.equal(overlay.set({topo:true},{items:[]}),true);assert.equal(overlay.info[0],0);assert.equal(overlay.info[1],1);
  overlay.set({rdz:true},{items:[]});assert.equal(overlay.info[2],0);
 }finally{overlay.destroy();overlay.destroy();}
 assert.equal(overlay.source.destroyed,true);
});

test('exemption storage grows without silently dropping circles and preserves float bytes',()=>{
 const items=Array.from({length:300},(_,i)=>icon(20,-100+i*.5,850));const overlay=createTerrainPlanningOverlays();
 try{overlay.set({rdz:true},{items});assert.equal(overlay.info[2],300);assert.equal(overlay.source.height,5);const data=new Float32Array(overlay.source.resource.buffer);assert.equal(data[0],-100);assert.equal(data[2],50);assert.equal(data[299*4],49.5);}finally{overlay.destroy();}
});

test('contour intervals include negative elevations and do not depend on camera distance',()=>{
 for(const h of [-50,-10,0,10,50])assert.ok(contourDistance(h)<1e-10);
 assert.ok(Math.abs(contourDistance(-9)-1)<1e-10);assert.equal(contourDistance(5),5);
});

test('Plain and Map terrain keep geometry and bindings while toggles and war exemptions update in place',async()=>{
 for(const surface of ['plain','map']){
  const pass=new LiveTerrainPass(),geometry={},paint={source:{style:{}}};
  await pass.load('fixture',geometry,{surface,status(){},texture:async()=>paint});
  const current=pass.current,group=current.group;
  pass.setPlanningOverlays({rdz:true,topo:true},{items:[icon(20,0,850)]});
  assert.equal(pass.current,current);assert.equal(pass.current.geometry,geometry);assert.equal(pass.current.group,group);
  assert.equal(current.uniforms.uniforms.terrainOverlayInfo,pass.planning.info);assert.equal(pass.planning.info[2],1);
  pass.setPlanningOverlays({rdz:true,topo:false},{items:[]});assert.equal(pass.planning.info[2],0);
  pass.destroy();assert.equal(pass.planning.source.destroyed,true);
 }
});

test('flat riverbeds reject float32 noise without losing real shallow slopes at high zoom',()=>{
 for(const api of ['gpu','gl'])for(const filtered of [false,true]){
  const shader=terrainPlanningOverlayBit({filtered})[api].fragment.end;
  const scale=Number(shader.match(/contourNoise=max\(1\.0,abs\(contourHeight\)\)\*([\d.]+);/)?.[1]);
  assert.match(shader,/planningWidth>contourNoise\)/);
  assert.match(shader,/contourAlpha=max\(thinLines,boldLines\)\*smoothstep\(contourNoise,contourNoise\*2\.0,planningWidth\)/);
  // Deadlands has flat beds at precisely -20 m and -10 m. Adjacent pixels
  // can round in opposite directions on a perspective-correct varying.
  for(const height of [-20,-10,0,2,30]){
   const noise=Math.max(1,Math.abs(height))*scale;
   const step=2**(Math.floor(Math.log2(Math.max(1,Math.abs(height))))-23);
   assert.ok(Math.hypot(2*step,2*step)<noise);
   assert.ok(noise*2<0.00005);
  }
 }
});

for(const api of ['gpu','gl'])test(api+' terrain contours preserve native heights and fade dense lines before they alias',()=>{
 const shader=terrainPlanningOverlayBit()[api].fragment.end;
 assert.match(shader,/contourStep\*0\.1,planningWidth/);
 assert.match(shader,/contourStep\*0\.5,planningWidth/);
 assert.match(shader,/contourStep\*5\.0,planningWidth/);
 assert.match(shader,/planningWidth=length\(/);
 assert.match(shader,api==='gpu'?/dpdx\(contourHeight\)/:/dFdx\(contourHeight\)/);
 const filtered=terrainPlanningOverlayBit({filtered:true});
 assert.equal(filtered.attributes.aContourHeight,'float32');
 assert.match(filtered[api].fragment.end,api==='gpu'?/input\.vContourHeight/:/=vContourHeight/);
 assert.match(filtered[api].header,/h-round\(h\/interval\)\*interval/);
 assert.doesNotMatch(terrainPlanningOverlayBit({water:true})[api].fragment.end,/vContourHeight/);
 assert.match(shader,/smoothstep\(0\.12,0\.26,planningWidth\)/);
 assert.doesNotMatch(shader,/planningScale/);
 assert.match(shader,/darkInk=vec3(?:<f32>)?\(0\.045\)/);
 assert.match(shader,/mix\(lightInk,darkInk/);
 assert.match(shader,/divisionWidth=clamp\(surfacePixel,0\.00001,12\.0\)/);
 assert.match(shader,api==='gpu'?/dpdx\(borderDistance\)/:/dFdx\(borderDistance\)/);
 assert.match(shader,/max\(thinLines,boldLines\)/);
 assert.ok(contourDistance(-3,1)<1e-10);
 assert.ok(contourDistance(5,5)<1e-10);
});
