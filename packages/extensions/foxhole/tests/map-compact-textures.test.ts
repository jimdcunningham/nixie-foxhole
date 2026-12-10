import assert from 'node:assert/strict';
import test from 'node:test';
import { FOXHOLE_MAP_SETTING_KEYS, foxholeMapUserSettings, readFoxholeMapSettings } from '../app/plugins/foxhole/nixie/map-settings.ts';

const key = FOXHOLE_MAP_SETTING_KEYS.compactModelTextures;

test('compact scenery textures default on as a local user preference', () => {
    const setting = foxholeMapUserSettings.find(entry => entry.id === key);
    assert.ok(setting);
    assert.equal(setting.type, 'boolean');
    assert.equal(setting.scope, 'user');
    assert.equal(setting.persist, 'local');
    assert.equal(setting.defaultValue, true);
    assert.equal(readFoxholeMapSettings({}).compactModelTextures, true);
    assert.equal(readFoxholeMapSettings({}, id => id === key ? 'false' : undefined).compactModelTextures, true);
});

test('opting out restores full scenery textures without changing terrain or model detail', () => {
    const defaults = readFoxholeMapSettings({});
    const full = readFoxholeMapSettings({ [key]: true }, id => id === key ? false : undefined);
    assert.deepEqual(full, { ...defaults, compactModelTextures: false });
    assert.equal(readFoxholeMapSettings({ [key]: false }, id => id === key ? true : undefined).compactModelTextures, true);
});
