import test from 'node:test';
import assert from 'node:assert/strict';
import {FOXHOLE_MAP_SETTING_KEYS,readFoxholeMapSettings,isFoxholeMapUserSettingKey} from '../app/plugins/foxhole/nixie/map-settings.ts';

test('terrain overlays default off and stay independent of raster RDZ and asset visibility',()=>{
 const defaults=readFoxholeMapSettings({},()=>undefined);
 assert.equal(defaults.terrainRdz,false);assert.equal(defaults.terrainTopo,false);
 for(const key of ['terrainRdz','terrainTopo'] as const)assert.equal(isFoxholeMapUserSettingKey(FOXHOLE_MAP_SETTING_KEYS[key]),true);
 const values:Record<string,unknown>={[FOXHOLE_MAP_SETTING_KEYS.terrainRdz]:true,[FOXHOLE_MAP_SETTING_KEYS.terrainTopo]:true};
 const on=readFoxholeMapSettings({},id=>values[id]);assert.equal(on.terrainRdz,true);assert.equal(on.terrainTopo,true);assert.equal(on.rdz,false);assert.deepEqual(on.worldLayers,defaults.worldLayers);
 const legacy=readFoxholeMapSettings({},id=>id===FOXHOLE_MAP_SETTING_KEYS.rdz?true:undefined);assert.equal(legacy.rdz,true);assert.equal(legacy.terrainRdz,false);
});

test('topo labels are opt-in and persist independently from contour visibility', () => {
    const keys = FOXHOLE_MAP_SETTING_KEYS;
    const values: Record<string, boolean> = { [keys.terrainTopo]: true };
    const read = () => readFoxholeMapSettings({}, id => values[id]);
    assert.equal(isFoxholeMapUserSettingKey(keys.terrainTopoLabels), true);
    assert.equal(read().terrainTopoLabels, false);
    values[keys.terrainTopoLabels] = true;
    assert.equal(read().terrainTopo, true);
    assert.equal(read().terrainTopoLabels, true);
    values[keys.terrainTopo] = false;
    assert.equal(read().terrainTopo, false);
    assert.equal(read().terrainTopoLabels, true);
});

test('rendering appearance controls default independently and read persisted local preferences',()=>{
 const defaults=readFoxholeMapSettings({},()=>undefined);
 assert.equal(defaults.softShadows,true);assert.equal(defaults.shadowStrength,'light');assert.equal(defaults.vegetationShadows,true);assert.equal(defaults.waterReflections,true);
 const values:Record<string,unknown>={['nixie.graphics.softShadows']:false,[FOXHOLE_MAP_SETTING_KEYS.shadowStrength]:'strong',[FOXHOLE_MAP_SETTING_KEYS.vegetationShadows]:false,[FOXHOLE_MAP_SETTING_KEYS.waterReflections]:false};
 const saved=readFoxholeMapSettings({},id=>values[id]);assert.equal(saved.softShadows,false);assert.equal(saved.shadowStrength,'strong');assert.equal(saved.vegetationShadows,false);assert.equal(saved.waterReflections,false);
 for(const name of ['shadowStrength','vegetationShadows','waterReflections'] as const)assert.equal(isFoxholeMapUserSettingKey(FOXHOLE_MAP_SETTING_KEYS[name]),true);
 assert.equal(readFoxholeMapSettings({},id=>id===FOXHOLE_MAP_SETTING_KEYS.shadowStrength?'invalid':undefined).shadowStrength,'light');
});
test('map section visibility masks the selected layers and preserves their settings', () => {
    const keys = FOXHOLE_MAP_SETTING_KEYS;
    const selection = { [keys.grid]: true };
    const visibility: Record<string, boolean> = { [keys.mapLabelsVisible]: false, [keys.mapOverlaysVisible]: false };
    const hidden = readFoxholeMapSettings(selection, id => visibility[id]);
    assert.equal(hidden.majorLabels, false);
    assert.equal(hidden.grid, false);
    assert.equal(hidden.icons, false);
    assert.equal(hidden.background, true);
    const configured = readFoxholeMapSettings(selection, id => visibility[id], { includeHiddenLayers: true });
    assert.equal(configured.majorLabels, true);
    assert.equal(configured.grid, true);
    assert.equal(configured.icons, true);
    assert.equal(readFoxholeMapSettings(selection, id => id === keys.mapLabelsVisible ? false : undefined).grid, true);
});

test('water overlays retain a local preference per material style and the previous Solid key', () => {
    const values: Record<string, unknown> = {};
    const read = (style: string) => readFoxholeMapSettings({}, id => id === 'nixie.scene.materialStyle' ? style : values[id]);
    assert.equal(read('solid').waterOverlays, false);
    assert.equal(read('wireframe').waterOverlays, false);
    assert.equal(read('textured').waterOverlays, true);
    values['foxhole.map.solidWaterOverlays'] = true;
    assert.equal(read('solid').waterOverlays, true);
    assert.equal(read('wireframe').waterOverlays, false);
    values[read('textured').waterOverlaySettingId] = false;
    values[read('wireframe').waterOverlaySettingId] = true;
    values[read('solid').waterOverlaySettingId] = false;
    assert.equal(read('textured').waterOverlays, false);
    assert.equal(read('solid').waterOverlays, false);
    assert.equal(read('wireframe').waterOverlays, true);
});
