import test from 'node:test';
import assert from 'node:assert/strict';
import {assembleRoadShoulderIndices,shoulderChunk} from '../authoring/road-shoulder-geometry.mjs';
test('shoulder vertices retain first-use indexing, native offsets and terrain normals',()=>{
 const p=new Float32Array([0,1,0,1,1,0,0,1,1,1,1,1]),indices=new Uint32Array([2,0,1,2,1,3]);
 const out=shoulderChunk({p,indices,distance:()=>0,sample:(x,z)=>2*x-z}),len=Math.sqrt(6);
 assert.deepEqual(out.ix,new Uint32Array([0,1,2,0,2,3]));
 assert.deepEqual(out.p,new Float32Array([0,1.06,1,0,1.06,0,1,1.06,0,1,1.06,1]));
 assert.deepEqual(out.n,new Float32Array(Array.from({length:4},()=>[-2/len,1/len,1/len]).flat()));
 assert.deepEqual(out.uv,new Float32Array([2.045,0,1.045,0,-.955,0,.045,0]));
 const missing=shoulderChunk({p,indices,distance:()=>0,sample:()=>null});
 assert.deepEqual(missing.uv,new Float32Array([10000,0,10000,0,10000,0,10000,0]));
 assert.equal(shoulderChunk({p,indices,distance:()=>3,sample:()=>0}),null);
});

test('shoulder draws preserve index order and coalesce adjacent visible parts',()=>{
 const part=(x,count=1)=>({p:new Float32Array([x,1,0,x+1,2,0,x,1,1]),ix:new Uint32Array(Array(count).fill([0,1,2]).flat())});
 const parts=[part(-5),part(0,2),part(1),part(7),part(2),part(6,2)];
 const draws=assembleRoadShoulderIndices(parts).visibleRanges;
 const planes=new Float32Array([1,0,0,0, -1,0,0,3, 0,1,0,0, 0,-1,0,4, 0,0,1,0, 0,0,-1,4]);
 assert.deepEqual(draws(planes),[{start:3,size:9},{start:15,size:3}]);
 assert.deepEqual(draws(null),[{start:0,size:24}]);
 assert.deepEqual(draws(new Float32Array(4)),[{start:0,size:24}]);
 planes[3]=-100;
 assert.deepEqual(draws(planes),[]);
 planes[3]=0;
 assert.deepEqual(draws(planes),[{start:3,size:9},{start:15,size:3}]);
 assert.deepEqual(assembleRoadShoulderIndices([]).visibleRanges(planes),[]);
});

test('shoulder bounds follow the region frame and retain triangles crossing the view edge',()=>{
 const part=z=>({p:new Float32Array([0,1,z,1,2,z,0,1,z+2]),ix:new Uint32Array([0,1,2])});
 const draws=assembleRoadShoulderIndices([part(-5),part(-1),part(4)]).visibleRanges;
 const frame=new Float32Array([1000,-500,32,0]);
 const planes=new Float32Array([1,0,0,-1000,-1,0,0,1032,0,1,0,500,0,-1,0,-480,0,0,1,-32,0,0,-1,64]);
 assert.deepEqual(draws(planes,frame),[{start:3,size:3}]);
 planes[0]=NaN;
 assert.deepEqual(draws(planes,frame),[{start:0,size:9}]);
});

test('a prepared shoulder pass draws visible ranges on the original buffers and respects the frustum toggle',async()=>{
 const {RoadShoulderPass}=await import('../authoring/road-shoulders.mjs');
 const terrainPass={current:{geometry:{},group:{},surface:'plain',meta:{region:'fixture'}},geometryLod:{frustumCulling:true}};
 const pass=new RoadShoulderPass({terrainPass,geo:g=>g,release:g=>g.destroy(true)});
 const part=x=>({p:new Float32Array([x,0,0,x+1,0,0,x,0,1]),ix:new Uint32Array([0,1,2]),n:new Float32Array(9),uv:new Float32Array(6)});
 pass.parts=[part(-20),part(0),part(50)];pass.summary={};pass.started=performance.now();pass.group={destroy(){}};pass.finish();
 const geometry=pass.geometry,indices=geometry.indexBuffer.data,draws=[],full=[];
 const pipe={renderGeometry:g=>full.push(g)};
 const renderer={gl:{},encoder:{draw:args=>draws.push(args)},renderPipes:{view3d:pipe},material3d:{compilePassShader:()=>({groups:[],destroy(){}})}};
 pipe.renderer=renderer;
 const planesData=new Float32Array([1,0,0,5,-1,0,0,5,0,1,0,5,0,-1,0,5,0,0,1,5,0,0,-1,5]);
 const session={renderer,view3d:{camera:{_cameraData:{bindGroup:{},frustum:{planesData}}}},globalBindGroup:{}};
 let draw;pass.build({addPass:value=>draw=value},{renderer});
 try{
  draw.render(session);
  assert.equal(pass.summary.drawnTriangles,1);
  terrainPass.geometryLod.frustumCulling=false;
  draw.render(session);
  assert.equal(pass.summary.drawnTriangles,3);
  assert.deepEqual(draws.map(({start,size})=>[start,size]),[[3,3],[0,9]]);
  assert.ok(draws.every(d=>d.geometry===geometry));
  assert.deepEqual([...indices],[0,1,2,3,4,5,6,7,8]);
  pass.visibleRanges=null;pass.summary=null;draw.render(session);
  assert.deepEqual(full,[geometry]);
 }finally{draw.destroy();pass.destroy();}
});

test('large shoulder parts cull unseen runs without changing vertex references or blending order',()=>{
 const p=new Float32Array([0,1,0,1,2,0,0,1,1, 10,1,0,11,2,0,10,1,1]);
 const run=2048*3,ix=new Uint32Array(run*3+3);
 for(let i=0;i<ix.length;i++)ix[i]=i%3+(i>=run&&i<2*run?3:0);
 // The final partial run straddles the boundary and references the first vertex.
 ix.set([3,4,0],run*3);
 const {indices,visibleRanges}=assembleRoadShoulderIndices([{p,ix:new Uint32Array([3,4,5])},{p,ix}]);
 assert.deepEqual(indices.slice(0,3),new Uint32Array([3,4,5]));
 assert.deepEqual(indices.subarray(3),ix.map(i=>i+6));
 const planes=[1,0,0,0, -1,0,0,3, 0,1,0,0, 0,-1,0,4, 0,0,1,0, 0,0,-1,4];
 assert.deepEqual(visibleRanges(planes),[{start:3,size:run},{start:3+2*run,size:run+3}]);
 planes[3]=-7;planes[7]=12;
 assert.deepEqual(visibleRanges(planes),[{start:0,size:3},{start:3+run,size:run},{start:3+run*3,size:3}]);
 assert.deepEqual(visibleRanges(null),[{start:0,size:indices.length}]);
});
