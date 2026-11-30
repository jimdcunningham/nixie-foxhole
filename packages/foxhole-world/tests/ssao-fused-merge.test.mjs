import assert from 'node:assert/strict';
import test from 'node:test';
import {RenderGraph} from '@pixi/3d';
import {BindGroup, RendererType} from 'pixi.js';
import {SafeSsaoEffect} from '../authoring/safe-ssao.mjs';

const stableGraph = typeof RenderGraph.prototype.hasSceneOutput === 'function';
const defaultTarget = {colorTexture: {source: {resolution: 1.25}}};
const viewport = {width: 852, height: 699};

function setup({type = RendererType.WEBGPU, terminal = true, resolution = 'inherit', sceneScale = 1.25} = {}) {
 const renderer = {
  type, renderPipes: {view3d: {globalSlots: {opaqueDepth: 7}}},
  renderTarget: {renderingToScreen: true, rootRenderTarget: defaultTarget},
 };
 const group = new BindGroup();
 const graph = new RenderGraph({
  defaultColor: () => defaultTarget.colorTexture,
  defaultDepth: () => defaultTarget.depthStencilTexture,
  sceneColor: {}, sceneDepth: {},
  globalTextureBindings: {opaqueDepth: {group}},
 });
 graph.resolution = sceneScale;
 const effect = new SafeSsaoEffect({samples: 32, resolution});
 effect.build(graph, {renderer, input: graph.sceneColor, output: terminal ? null : graph.createColor()});
 graph.compile();
 return {
  effect, graph,
  session: {renderer, defaultTarget, viewport},
  destroy() {graph.destroy();effect.destroy();group.destroy();},
 };
}

test('the aligned WebGPU presenter fuses blurY while preserving the AO finish and quantization', {skip: !stableGraph}, () => {
 const {effect, graph, session, destroy} = setup();
 try {
  const passes = [...graph.passes];
  assert.deepEqual(passes.map(pass => pass.name), ['ssao:compute', 'ssao:blurX', 'ssao:blurY', 'ssao:merge', 'ssao:merge-fused']);
  const [, horizontal, vertical, merge, fused] = passes;
  assert.equal(merge._reads.color2, vertical._writes);
  assert.equal(fused._reads.color2, horizontal._writes);
  assert.equal(fused._uniforms, vertical._uniforms);
  effect.blurStep = 2.5;
  assert.equal(fused._uniforms.uniforms.uBlur[0], 2.5);
  const shader = fused._fragment.gpu;
  assert.match(shader, /vec2<f32>\(0\.0, 1\.0\) \* texel\(\) \* fx\.uBlur\.x/);
  assert.match(shader, /abs\(s\.g \+ s\.b \/ 255\.0 - zc\) \* sharpness/);
  assert.match(shader, /round\(clamp\(sum \/ weight, 0\.0, 1\.0\) \* 255\.0\) \/ 255\.0/);
  assert.match(shader, /var rgb=base\.rgb\*foxholeVerticalOcclusion\(uv\);/);
  assert.match(shader, /return vec4<f32>\(max\(rgb,vec3<f32>\(0\.0\)\),base\.a\);/);
  assert.equal(fused._writes, null);
  const active = () => {
   graph.resolve(session);
   return graph._activePasses.map(({pass}) => pass.name);
  };
  assert.deepEqual(active(), ['ssao:compute', 'ssao:blurX', 'ssao:merge-fused']);
  graph.resolution = 1;
  assert.deepEqual(active(), ['ssao:compute', 'ssao:blurX', 'ssao:blurY', 'ssao:merge']);
  graph.resolution = 1.25;
  session.renderer.renderTarget.renderingToScreen = false;
  assert.deepEqual(active(), ['ssao:compute', 'ssao:blurX', 'ssao:blurY', 'ssao:merge']);
  session.renderer.renderTarget.renderingToScreen = true;
  assert.deepEqual(active(), ['ssao:compute', 'ssao:blurX', 'ssao:merge-fused']);
 } finally {destroy();}
});

test('WebGL and chained outputs retain the stock SSAO passes', {skip: !stableGraph}, () => {
 for (const options of [{type: RendererType.WEBGL}, {terminal: false}]) {
  const {graph, destroy} = setup(options);
  try {
   assert.deepEqual([...graph.passes].map(pass => pass.name), ['ssao:compute', 'ssao:blurX', 'ssao:blurY', 'ssao:merge']);
  } finally {destroy();}
 }
});
