import assert from 'node:assert/strict';
import test from 'node:test';
import {FOXHOLE_MAP_SETTING_KEYS,foxholeMapUserSettings,readFoxholeMapSettings} from '../app/plugins/foxhole/nixie/map-settings.ts';

test('asset quality settings stay local and shared shadows are no longer extension-owned',()=>{
 const defaults=readFoxholeMapSettings({});assert.equal('ambientOcclusion' in defaults,false);assert.equal(defaults.vegetationDensity,'reduced');
 for(const name of ['vegetationDensity'] as const){const def=foxholeMapUserSettings.find(s=>s.id===FOXHOLE_MAP_SETTING_KEYS[name])!;assert.equal(def.scope,'user');assert.equal(def.persist,'local');}
 assert.equal(foxholeMapUserSettings.some(s=>['foxhole.map.shadowQuality','foxhole.map.softShadows'].includes(s.id)),false);
 assert.equal('shadowQuality' in defaults,false);
 assert.equal('softShadows' in readFoxholeMapSettings({}),false);
});

test('asset quality values validate independently of host rendering preferences',()=>{
 const keys=FOXHOLE_MAP_SETTING_KEYS;
 for(const value of ['full','reduced','minimal'])assert.equal(readFoxholeMapSettings({},id=>id===keys.vegetationDensity?value:undefined).vegetationDensity,value);
 const invalid=readFoxholeMapSettings({},()=> 'bogus');assert.equal(invalid.vegetationDensity,'reduced');
 const local=readFoxholeMapSettings({[keys.vegetationDensity]:'minimal'},id=>id===keys.vegetationDensity?'reduced':undefined);
 assert.equal(local.vegetationDensity,'reduced');assert.equal(local.levelOfDetail,'balanced');
});

test('the map uses the shared scene material style and defaults to Textured', () => {
    const keys = FOXHOLE_MAP_SETTING_KEYS;
    const legacy = readFoxholeMapSettings({}, id => id === keys.terrainSurface ? 'plain' : undefined);
    assert.equal(legacy.solidMap, false);
    assert.equal(legacy.terrainSurface, 'native');
    const map = readFoxholeMapSettings({}, id => id === keys.terrainSurface ? 'map' : undefined);
    assert.equal(map.solidMap, false);
    assert.equal(map.terrainSurface, 'map');
    for (const style of ['textured', 'solid', 'wireframe']) {
        const settings = readFoxholeMapSettings({}, id => id === 'nixie.scene.materialStyle' ? style : undefined);
        assert.equal(settings.solidMap, style !== 'textured');
        assert.equal(settings.wireframe, style === 'wireframe');
    }
});

test('the map follows the same Model Lights setting as placed assets', () => {
    const id = 'foxhole.structure.modelLights';
    assert.equal(readFoxholeMapSettings({}).modelLights, false);
    assert.equal(readFoxholeMapSettings({[id]: true}).modelLights, false);
    for (const enabled of [true, false]) {
        assert.equal(readFoxholeMapSettings({}, key => key === id ? enabled : undefined).modelLights, enabled);
    }
});
