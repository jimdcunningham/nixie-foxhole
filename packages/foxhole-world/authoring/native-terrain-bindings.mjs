import {BindGroup} from 'pixi.js';
import {cameraBit} from '@pixi/3d';
import {globalBitGpu} from './pixi3d-backend-shaders.mjs';

// Landscape passes shade native vertices directly. They do not read the mesh
// stores or opaque-frame copies that ordinary model materials need. Keeping
// those unused textures in the layout exhausted WebGPU's 16-texture limit.
const unused=new Set(['uOpaqueDepthTexture','uOpaqueColorTexture','uMaterialStorage',
 'uRenderableStorage','uRenderableInstanceStorage','uBonePitStorage','uMorphStorage','uGeometryStorage']);
const landscapeGlobal={...globalBitGpu,name:'nativeLandscapeGlobal',bindings:{global:
 Object.fromEntries(Object.entries(globalBitGpu.bindings.global).filter(([name])=>!unused.has(name)))}};

export function compileNativeTerrainShader(renderer,bits,template){
 if('gl' in renderer){
  // WebGL supplies the global uniforms as a uniform block.
  const bindGroups=template.bindGroups.map(group=>group==='global'?{name:'global',ubo:true}:group);
  return renderer.material3d.compilePassShader(bits,{...template,bindGroups});
 }
 return renderer.material3d.compileIsolatedShader([landscapeGlobal,cameraBit,...bits],template);
}

export function nativeTerrainGlobalGroup(session,previous){
 if('gl' in session.renderer)return session.globalBindGroup;
 const group=previous??new BindGroup({});
 for(let binding=0;binding<7;binding++)group.setResource(session.globalBindGroup.getResource(binding),binding);
 return group;
}
