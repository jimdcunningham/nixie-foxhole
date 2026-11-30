import assert from 'node:assert/strict';
import test from 'node:test';
import {FOXHOLE_MAP_SETTING_KEYS,FOXHOLE_WORLD_LAYER_DEFINITIONS,foxholeMapUserSettings,isFoxholeMapUserSettingKey,readFoxholeMapSettings} from '../../app/plugins/foxhole/nixie/map-settings.ts';

test('the 3D map visibility preference preserves the selected region and its layers', () => {
    const { worldMapVisible, enabled, regionKeys } = FOXHOLE_MAP_SETTING_KEYS;
    const project = { [enabled]: true, [regionKeys]: 'DeadlandsHex' };
    const visible = readFoxholeMapSettings(project);
    const hidden = readFoxholeMapSettings(project, id => id === worldMapVisible ? false : undefined);
    assert.equal(visible.worldMapVisible, true);
    assert.equal(hidden.worldMapVisible, false);
    assert.equal(hidden.enabled, true);
    assert.deepEqual(hidden.regionKeys, ['DeadlandsHex']);
    assert.deepEqual(hidden.worldLayers, visible.worldLayers);
    assert.equal(foxholeMapUserSettings.find(setting => setting.id === worldMapVisible)?.persist, 'local');
});

test('spatial layers default to full quality and persist as region independent user preferences',()=>{
 const defaults=readFoxholeMapSettings({});
 assert.equal(FOXHOLE_WORLD_LAYER_DEFINITIONS.length,13);
 assert.ok(Object.values(defaults.worldLayers).every(Boolean));
 for(const layer of FOXHOLE_WORLD_LAYER_DEFINITIONS){
  assert.equal(isFoxholeMapUserSettingKey(layer.settingId),true);
  assert.equal(foxholeMapUserSettings.find(d=>d.id===layer.settingId)?.defaultValue,true);
 }
 for(const region of ['DeadlandsHex','FarranacCoastHex']){
  const settings=readFoxholeMapSettings({'foxhole.map.regionKeys':region},id=>id==='foxhole.map.world.rocks'?false:undefined);
  assert.equal(settings.worldLayers.rocks,false);assert.equal(settings.worldLayers.building,true);
  assert.equal(settings.rocks,false); // IMM rock overlay remains independent.
 }
 assert.equal(readFoxholeMapSettings({},id=>id==='foxhole.map.world.rocks'?'false':undefined).worldLayers.rocks,true);
});

test('terrain surfaces are device-local and invalid values retain detailed terrain',()=>{
 const key='foxhole.map.terrainSurface';assert.equal(isFoxholeMapUserSettingKey(key),true);
 assert.equal(foxholeMapUserSettings.find(d=>d.id===key)?.persist,'local');
 assert.equal(readFoxholeMapSettings({}).terrainSurface,'native');
 for(const value of ['map','native'])assert.equal(readFoxholeMapSettings({},id=>id===key?value:undefined).terrainSurface,value);
 assert.equal(readFoxholeMapSettings({},id=>id===key?'invalid':undefined).terrainSurface,'native');
 assert.equal(readFoxholeMapSettings({},id=>id===key?'plain':undefined).terrainSurface,'native');
});
