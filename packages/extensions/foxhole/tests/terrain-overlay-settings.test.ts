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

test('production ignores saved development and retired label preferences', () => {
    const keys = FOXHOLE_MAP_SETTING_KEYS;
    const saved: Record<string, boolean> = { [keys.devMultiRegion3d]: true, 'foxhole.map.terrainTopoLabels': true, [keys.terrainTopo]: true };
    const settings = readFoxholeMapSettings(saved, id => saved[id]);
    assert.equal(settings.devMultiRegion3d, false);
    assert.equal(isFoxholeMapUserSettingKey(keys.devMultiRegion3d), false);
    assert.equal('terrainTopoLabels' in settings, false);
    assert.equal(settings.terrainTopo, true);
    assert.equal(settings.coloredIcons, false);
    assert.equal(readFoxholeMapSettings({}, id => id === keys.coloredIcons ? true : undefined).coloredIcons, true);
});

test('rendering appearance controls default independently and read persisted local preferences',()=>{
 const defaults=readFoxholeMapSettings({},()=>undefined);
 assert.equal('shadowStrength' in defaults,false);assert.equal(defaults.vegetationShadows,false);assert.equal(defaults.waterReflections,false);
 const values:Record<string,unknown>={'nixie.graphics.shadowQuality':'high',[FOXHOLE_MAP_SETTING_KEYS.waterReflections]:true};
 const saved=readFoxholeMapSettings({},id=>values[id]);assert.equal(saved.vegetationShadows,true);assert.equal(saved.waterReflections,true);
 for(const name of ['waterReflections'] as const)assert.equal(isFoxholeMapUserSettingKey(FOXHOLE_MAP_SETTING_KEYS[name]),true);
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
