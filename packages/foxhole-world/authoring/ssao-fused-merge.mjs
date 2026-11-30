import {FullscreenPass} from '@pixi/3d';
import {RendererType} from 'pixi.js';

/**
 * Keep a stock presenter for resampling. When the two grids align, the
 * graph can sample the horizontal blur directly and prune the vertical pass.
 */
export function createFusedSsaoMerge(graph, io, vertical, merge) {
 if (!vertical || io.renderer.type !== RendererType.WEBGPU || io.output !== null
     || !vertical._reads.color || vertical._writes !== merge._reads.color2 || !vertical._uniforms) return null;
 const verticalTarget = graph._resources?.[vertical._writes._id];
 if (verticalTarget?.kind !== 'transient') return null;
 const stockBlur = vertical._fragment.gpu;
 const blur = stockBlur
  .replace('fn effect(uv: vec2<f32>) -> vec4<f32>', 'fn foxholeVerticalOcclusion(uv: vec2<f32>) -> f32')
  .replaceAll('sampleColor(', 'sampleColor2(')
  // Preserve the rounded red value previously written to the RGBA8 texture.
  .replace('return vec4<f32>(sum / weight, c.g, c.b, 1.0);', 'return round(clamp(sum / weight, 0.0, 1.0) * 255.0) / 255.0;');
 const stockMerge = merge._fragment.gpu;
 const finish = stockMerge.replace('sampleColor2(uv).r', 'foxholeVerticalOcclusion(uv)');
 if (!blur.includes('fn foxholeVerticalOcclusion') || !blur.includes('return round(') || finish === stockMerge) return null;

 const fused = new FullscreenPass({
  renderer: io.renderer, label: 'ssao:merge-fused',
  reads: {...merge._reads, color2: vertical._reads.color},
  writes: io.output, uniforms: vertical._uniforms,
  fragment: {gpu: blur + finish, gl: merge._fragment.gl},
 });
 const condition = merge.condition;
 const aligned = session => {
  if (!session.renderer.renderTarget.renderingToScreen
      || session.defaultTarget !== session.renderer.renderTarget.rootRenderTarget) return false;
  const {width, height, format} = verticalTarget.describe(session);
  return format === 'rgba8unorm' && width === session.viewport.width && height === session.viewport.height;
 };
 merge.condition = session => !aligned(session) && (condition?.call(merge, session) ?? true);
 fused.condition = session => aligned(session) && (condition?.call(merge, session) ?? true);
 return fused;
}
