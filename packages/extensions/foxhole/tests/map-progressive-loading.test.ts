import assert from 'node:assert/strict';
import test from 'node:test';
import {FOXHOLE_MAP_SETTING_KEYS,foxholeMapUserSettings,isFoxholeMapUserSettingKey,readFoxholeMapSettings} from '../app/plugins/foxhole/nixie/map-settings.ts';

test('progressive reveal is standard behavior and ignores the retired preference',()=>{
 const legacy='foxhole.map.progressiveLoading';
 assert.equal(foxholeMapUserSettings.some(setting=>setting.id===legacy),false);
 const settings=readFoxholeMapSettings({[legacy]:false},id=>id===legacy?false:undefined);
 assert.equal('progressiveLoading' in settings,false);
 assert.equal(settings.levelOfDetail,'balanced');assert.equal(settings.adaptiveTextures,false);assert.equal(settings.frustumCulling,true);
});

test('saved Adaptive Streaming settings cannot enable camera-driven loading in the editor',()=>{
 const legacy='foxhole.map.adaptiveStreaming';
 assert.equal(foxholeMapUserSettings.some(setting=>setting.id===legacy),false);
 assert.equal(isFoxholeMapUserSettingKey(legacy),false);
 const settings=readFoxholeMapSettings({[legacy]:true},id=>id===legacy?true:undefined);
 assert.equal('adaptiveStreaming' in settings,false);
});

test('editor map culling stays enabled regardless of legacy settings',()=>{
 const key='foxhole.map.frustumCulling';
 assert.equal(isFoxholeMapUserSettingKey(key),false);
 assert.equal(readFoxholeMapSettings({[key]:false},()=>false).frustumCulling,true);
});

test('only Studio sets map detail, including when retired preferences exist',()=>{
 const legacy={'foxhole.map.modelLod':false,'foxhole.map.terrainLod':false};
 for(const id of Object.keys(legacy))assert.equal(isFoxholeMapUserSettingKey(id),false);
 for(const value of ['low','balanced','full','invalid']){
  const settings=readFoxholeMapSettings(legacy,id=>id==='nixie.graphics.modelDetail'?value:false);
  assert.equal(settings.levelOfDetail,value==='invalid'?'balanced':value);
 }
});
