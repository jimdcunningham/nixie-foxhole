import assert from 'node:assert/strict';
import test from 'node:test';
import {SsaoEffect} from '@pixi/3d/extras';
import {SafeSsaoEffect} from '../authoring/safe-ssao.mjs';

function build(Effect, samples) {
 const graph = {
  passes: [],
  sceneDepth: {},
  hasSceneOutput: () => false,
  createColor(options) { return {options}; },
  addPass(pass) { this.passes.push(pass); },
 };
 const renderer = {renderPipes: {view3d: {globalSlots: {opaqueDepth: 7}}}};
 new Effect({samples, resolution: 'inherit'}).build(graph, {renderer, input: {}, output: {}});
 return graph.passes;
}

test('SSAO replaces only sample setup and retains the full kernel and surface passes', () => {
 const stock = build(SsaoEffect, 32);
 const optimized = build(SafeSsaoEffect, 32);
 const otherCount = build(SafeSsaoEffect, 16);
 try {
  assert.deepEqual(optimized.map(pass => pass.name), stock.map(pass => pass.name));
  const [compute] = optimized;
  assert.equal(compute._uniforms.uniforms.uRange[1], 32);
  assert.equal(compute._writes.options.resolution, 'inherit');
  assert.equal(otherCount[0]._uniforms.uniforms.uRange[1], 16);
  for (const language of ['gpu', 'gl']) {
   const source = compute._fragment[language];
   const header = source.split('foxholeSsaoSample(')[0];
   const vectors = [...header.matchAll(/vec4(?:<f32>)?\(([-\d., e]+)\)/g)]
    .map(match => match[1].split(', ').map(Number));
   assert.equal(vectors.length, 32);
   for (const [i, vector] of vectors.entries()) {
    const r = Math.sqrt((i + 0.5) / 32);
    const angle = i * 2.3999632;
    const expected = [Math.cos(angle) * r, Math.sin(angle) * r, Math.sqrt(1 - r * r), 0.2 + 0.8 * i / 32];
    assert.ok(vector.every((value, j) => Math.abs(value - expected[j]) < 0.00001), `sample ${i} drifted`);
   }
   assert.match(source, /if \(count == 32\.0\) \{ return foxholeSsaoSamples\[i\]; \}/);
   assert.match(source, /return vec4(?:<f32>)?\(cos\(angle\) \* r, sin\(angle\) \* r,/);
   const body = source.slice(source.indexOf('for ('));
   assert.match(body, /foxholeSsaoSample\(i, (?:fx\.)?uRange\.y\)/);
   assert.match(body, /P \+ dir \* \(radius \* localSample\.w\)/);
   assert.match(body, /sampleDepth\(sUv\)/);
   assert.doesNotMatch(body, /cos\(ang\)|sin\(ang\)/);
   assert.equal(otherCount[0]._fragment[language], source);
  }
 } finally {
  for (const pass of [...stock, ...optimized, ...otherCount]) pass.destroy();
 }
});
