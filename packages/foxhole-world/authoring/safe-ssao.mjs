import {DEPTH_VIEW_PLACEHOLDER,EMPTY_BUFFER_RESOURCE,PostEffect,FullscreenPass} from '@pixi/3d';
import {SsaoEffect} from '@pixi/3d/extras';
import {projectionAwareSsao} from './ssao-projection.mjs';
import {createFusedSsaoMerge} from './ssao-fused-merge.mjs';

const fixedSampleCount = 32;
const fixedHemisphere = Array.from({length: fixedSampleCount}, (_, i) => {
 const f = Math.fround;
 const angle = f(i * f(2.3999632));
 const r = f(Math.sqrt((i + 0.5) / fixedSampleCount));
 return [
  f(f(Math.cos(angle)) * r),
  f(f(Math.sin(angle)) * r),
  f(Math.sqrt(Math.max(1 - f(r * r), 0))),
  f(f(0.2) + f(f(f(0.8) * i) / fixedSampleCount)),
 ];
});

// Pixi's kernel direction and radius multiplier depend only on its sample index
// and count. Keep the per-pixel rotation, projection and depth comparisons.
function precomputeSsaoSamples(fragment) {
 const gpu = fragment.gpu.replace(
  /let fi = f32\(i\);\s*let ang = fi \* 2\.3999632;[\s\S]*?let samplePos = P \+ dir \* \(radius \* \(0\.2 \+ 0\.8 \* fi \/ fx\.uRange\.y\)\);/,
  `let localSample = foxholeSsaoSample(i, fx.uRange.y);
    let dir = tangent * (localSample.x * rc - localSample.y * rs)
      + bitangent * (localSample.x * rs + localSample.y * rc) + N * localSample.z;
    let samplePos = P + dir * (radius * localSample.w);`,
 );
 const gl = fragment.gl.replace(
  /float fi = float\(i\);\s*float ang = fi \* 2\.3999632;[\s\S]*?vec3 samplePos = P \+ dir \* \(radius \* \(0\.2 \+ 0\.8 \* fi \/ uRange\.y\)\);/,
  `vec4 localSample = foxholeSsaoSample(i, uRange.y);
    vec3 dir = tangent * (localSample.x * rc - localSample.y * rs)
      + bitangent * (localSample.x * rs + localSample.y * rc) + N * localSample.z;
    vec3 samplePos = P + dir * (radius * localSample.w);`,
 );
 const samples = type => fixedHemisphere.map(row => `${type}(${row.join(', ')})`).join(',\n  ');
 const wgslKernel = `
const foxholeSsaoSamples = array<vec4<f32>, ${fixedSampleCount}>(
  ${samples('vec4<f32>')}
);
fn foxholeSsaoSample(i: i32, count: f32) -> vec4<f32> {
  if (count == ${fixedSampleCount}.0) { return foxholeSsaoSamples[i]; }
  let fi = f32(i);
  let angle = fi * 2.3999632;
  let r = sqrt((fi + 0.5) / count);
  return vec4<f32>(cos(angle) * r, sin(angle) * r, sqrt(max(1.0 - r * r, 0.0)), 0.2 + 0.8 * fi / count);
}
`;
 const glslKernel = `
const vec4 foxholeSsaoSamples[${fixedSampleCount}] = vec4[${fixedSampleCount}](
  ${samples('vec4')}
);
vec4 foxholeSsaoSample(int i, float count) {
  if (count == ${fixedSampleCount}.0) { return foxholeSsaoSamples[i]; }
  float fi = float(i);
  float angle = fi * 2.3999632;
  float r = sqrt((fi + 0.5) / count);
  return vec4(cos(angle) * r, sin(angle) * r, sqrt(max(1.0 - r * r, 0.0)), 0.2 + 0.8 * fi / count);
}
`;
 return {
  gpu: gpu === fragment.gpu ? gpu : wgslKernel + gpu,
  gl: gl === fragment.gl ? gl : glslKernel + gl,
 };
}

// beta.2's SSAO leaves sceneDepth in the shared sampled-depth slot. On the next
// frame WebGPU rejects writing that same texture as an attachment. Restore the
// placeholder immediately after each effect draw, before the pool reuses depth.
export class SafeSsaoEffect extends SsaoEffect {
 // The merge grades display colors, as it did in the beta render graph.
 constructor(options){super({...options,stage:'afterToneMapping'});}
 build(graph,io){
  const addPass=graph.addPass;
  let vertical;
  graph.addPass=function(pass){
   if(pass.name==='ssao:compute'){
    if(!graph.hasSceneOutput)pass._fragment=projectionAwareSsao(pass._fragment);
    pass._fragment=precomputeSsaoSamples(pass._fragment);
   }
   if(pass.name==='ssao:blurY')vertical=pass;
   if(pass.name==='ssao:merge'){
    // Finish in the existing AO merge instead of introducing a second presenter.
    // Keep the source's display-space daylight balance and film contrast local
    // to 3D pixels, so map icons and shell colors remain unchanged.
    const channel=pass._fragment.gpu.includes('sampleColor2(uv).rgb')?'rgb':'r';
    const finish=sceneColorFinish(true,channel);
    pass._fragment={gpu:pass._fragment.gpu.replace(/return vec4<f32>\(base\.rgb \* sampleColor2\(uv\)\.(?:rgb|r), base\.a\);/,finish.gpu),gl:pass._fragment.gl.replace(/return vec4\(base\.rgb \* sampleColor2\(uv\)\.(?:rgb|r), base\.a\);/,finish.gl)};
    const fused=createFusedSsaoMerge(this,io,vertical,pass);
    if(fused){
     protectFullscreenPass(pass);protectFullscreenPass(fused);
     addPass.call(this,pass);
     addPass.call(this,fused);
     return pass;
    }
   }
   protectFullscreenPass(pass);
   return addPass.call(this,pass);
  };
  try{super.build(graph,io);}finally{graph.addPass=addPass;}
 }
}

// The same finish runs with or without AO; toggling AO never changes daylight colour.
export function sceneColorFinish(occlusion,channel='rgb'){return{
 gpu:`var rgb=base.rgb${occlusion?'*sampleColor2(uv).'+channel:''};
  let cyan=max(0.0,min(rgb.g,rgb.b)-rgb.r);
  rgb+=vec3<f32>(0.35,-0.10,-0.13)*cyan;
  rgb=(rgb*vec3<f32>(1.02,1.0,0.98)-vec3<f32>(0.5))*1.03+vec3<f32>(0.5);
  return vec4<f32>(max(rgb,vec3<f32>(0.0)),base.a);`,
 gl:`vec3 rgb=base.rgb${occlusion?'*sampleColor2(uv).'+channel:''};
  float cyan=max(0.0,min(rgb.g,rgb.b)-rgb.r);
  rgb+=vec3(0.35,-0.10,-0.13)*cyan;
  rgb=(rgb*vec3(1.02,1.0,0.98)-vec3(0.5))*1.03+vec3(0.5);
  return vec4(max(rgb,vec3(0.0)),base.a);`
};}
function protectFullscreenPass(pass){
 const render=pass.render;
 pass.render=function(session){
  if(this.name==='ssao:compute'&&this.pipe.globalSlots){this._uniforms.uniforms.uRange[2]=session.view3d.camera.mode==='orthographic'?1:0;this._uniforms.update();}
  // beta.2 globalBitGpu slots 10/11 are borrowed from the last model batch.
  // Fullscreen shaders don't read them, but WebGPU still validates all bound
  // resources. Retiring a region destroys those buffers before its next draw.
  if(this.pipe.globalSlots&&!('gl' in session.renderer)){session.globalBindGroup.setResource(EMPTY_BUFFER_RESOURCE,10);session.globalBindGroup.setResource(EMPTY_BUFFER_RESOURCE,11);}
  try{return render.call(this,session);}finally{const binding=session.view3d._graph.globalTextureBindings?.opaqueDepth;if(binding)binding.group.setResource(DEPTH_VIEW_PLACEHOLDER,binding.slot);else if(this.pipe.globalSlots)session.globalBindGroup.setResource(DEPTH_VIEW_PLACEHOLDER,this.pipe.globalSlots.opaqueDepth);}
 };
}
export class SceneColorFinishEffect extends PostEffect {
 constructor(){super({stage:'afterToneMapping'});}
 build(graph,io){const finish=sceneColorFinish(false),pass=new FullscreenPass({renderer:io.renderer,label:'scene:color-finish',fragment:{gpu:'fn effect(uv:vec2<f32>)->vec4<f32>{let base=sampleColor(uv);'+finish.gpu+'}',gl:'vec4 effect(vec2 uv){vec4 base=sampleColor(uv);'+finish.gl+'}'},reads:{color:io.input},writes:io.output});protectFullscreenPass(pass);graph.addPass(pass);}
}
