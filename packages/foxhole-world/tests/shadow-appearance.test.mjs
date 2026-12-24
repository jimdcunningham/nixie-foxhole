import test from 'node:test';
import assert from 'node:assert/strict';
import {Container3D,View3D,Material3D,pbrLightingBit} from '@pixi/3d';
import {shadowBitsGpu,shadowBitsGl} from '../authoring/pixi3d-backend-shaders.mjs';
import {worldShadowBit,shadowAppearanceKey} from '../authoring/shadow-appearance.mjs';
import {nativeWaterBit} from '../authoring/native-water-bit.mjs';
import {framedMaterialBits} from '../runtime/spatial-frame.mjs';
import {prepareCameraRelativeMaterial} from '../runtime/camera-relative-material.mjs';
import {FoxholeRegionSceneController} from '../../extensions/foxhole/app/plugins/foxhole/nixie/map/region-scene-controller.mjs';
test('map filtering leaves lighting and native bits intact',()=>{
 const view={[shadowAppearanceKey]:{soft:true}};
 for(const [backend,bits,anchor]of [['gpu',shadowBitsGpu,'2.5 / sp.z'],['gl',shadowBitsGl,'2.5 / params.z']]){
  const source=bits['pcf-high'],fixed=worldShadowBit(source,view);assert.notEqual(fixed,source);assert.ok(fixed[backend].header.includes(anchor));assert.ok(!source[backend].header.includes(anchor));assert.equal(worldShadowBit(source,view),fixed);
  assert.equal(worldShadowBit(pbrLightingBit,view),pbrLightingBit);
  assert.equal(worldShadowBit(source,{[shadowAppearanceKey]:{soft:false}}),source);
 }
 assert.equal(worldShadowBit(pbrLightingBit,{}),pbrLightingBit);
});
test('live appearance switches reuse descriptors without stacking projection or changing source materials',()=>{
 const view=new View3D(),m=new Material3D();prepareCameraRelativeMaterial(m);const original=m.getPrimaryDescriptor(view);
 view[shadowAppearanceKey]={soft:true};const light=m.getPrimaryDescriptor(view);assert.notEqual(light,original);assert.equal(m.getPrimaryDescriptor(view),light);
 view[shadowAppearanceKey]={soft:false};assert.notEqual(m.getPrimaryDescriptor(view),light);
 view[shadowAppearanceKey]={soft:true};assert.equal(m.getPrimaryDescriptor(view),light);assert.equal(light.bitsGpu.filter(b=>b.name==='foxholeCameraRelativeProjection').length,1);m.destroy();view.destroy();
});
test('reflection and vegetation switches propagate during preparation and after arrival without reloads',async()=>{
 const view=new View3D(),calls=[],scene={root:new Container3D(),passes:[],metrics:{},setWaterReflections:v=>calls.push(['water',v]),setVegetationShadows:v=>calls.push(['vegetation',v]),destroy(){}};let loads=0,finish;
 const previous={soft:false};view[shadowAppearanceKey]=previous;
 const controller=new FoxholeRegionSceneController({baseUrl:'https://world.test/',fetcher:async()=>new Response(JSON.stringify({version:1,regions:{fixture:{id:'fixture'}}})),loadRegion:async options=>{loads++;options.onSceneCreated(scene);await new Promise(r=>finish=r);return scene;}});
 const settings={enabled:true,regionKeys:['fixtureHex'],waterReflections:true,vegetationShadows:true};const sync=()=>controller.sync({view,settings,mode:'3d'});
 try{sync();await new Promise(r=>setTimeout(r,0));Object.assign(settings,{waterReflections:false,vegetationShadows:false,softShadows:false});sync();assert.deepEqual(calls.slice(-2),[['water',false],['vegetation',false]]);finish();await new Promise(r=>setTimeout(r,0));sync();assert.equal(loads,1);assert.deepEqual(calls.slice(-2),[['water',false],['vegetation',false]]);controller.destroy();assert.equal(view[shadowAppearanceKey],previous);}finally{controller.destroy();view.destroy({children:true});}
});

test('board-framed water and PBR consume the host shadow sample once',()=>{
 const view=new View3D(),bits=framedMaterialBits([nativeWaterBit]),material=new Material3D({extraBits:bits});
 prepareCameraRelativeMaterial(material);
 try{
  for(const soft of [false,true]){
   view[shadowAppearanceKey]={soft};const descriptor=material.getPrimaryDescriptor(view);
   for(const [backend,key]of [['gpu','bitsGpu'],['gl','bitsGl']]){
    const pbr=descriptor[key].find(bit=>bit.name.startsWith('pbrLighting'))[backend].fragment.lighting;
    const water=descriptor[key].find(bit=>bit.name.startsWith('foxholeNativeWater2:foxhole-frame:material'))[backend].fragment.lobePerLight;
    assert.ok(pbr.includes('* shadow;'));
    assert.ok(water.includes('*shadow;'));
   }
   assert.equal(material.getPrimaryDescriptor(view),descriptor,'the adapted descriptor is reused');
  }
  for(const backend of ['gl','gpu'])assert.match(bits.find(bit=>bit.name.startsWith('foxholeNativeWater2'))[backend].fragment.lobePerLight,/\*shadow;/,'source shader stays unmodified');
 }finally{material.destroy();view.destroy();}
});

test('Model Lights follows the latest setting during and after region load', async () => {
 const view = new View3D();
 const scene = {root: new Container3D(), passes: [], metrics: {}, setModelLights(enabled) { this.lights = enabled; }, destroy() {}};
 let finish, loadOptions, loads = 0;
 const controller = new FoxholeRegionSceneController({
  baseUrl: 'https://world.test/',
  fetcher: async () => new Response(JSON.stringify({version: 1, regions: {fixture: {id: 'fixture'}}})),
  loadRegion: async options => {
   loads++;
   loadOptions = options;
   options.onSceneCreated(scene);
   await new Promise(resolve => { finish = resolve; });
   return scene;
  },
 });
 const settings = {enabled: true, regionKeys: ['fixtureHex']};
 const sync = mode => controller.sync({view, settings, mode});
 const flush = () => new Promise(resolve => setImmediate(resolve));
 try {
  sync('3d');
  await flush();
  assert.equal(loadOptions.modelLights, false);
  settings.modelLights = true;
  sync('3d');
  assert.equal(scene.lights, true);
  finish();
  await flush();
  assert.equal(scene.lights, true);
  settings.modelLights = false;
  sync('2d');
  assert.equal(scene.lights, false);
  assert.equal(loads, 1);
 } finally {
  controller.destroy();
  view.destroy({children: true});
 }
});
