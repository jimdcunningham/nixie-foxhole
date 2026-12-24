import assert from 'node:assert/strict';
import test from 'node:test';
import { foxholeMapUserSettings, readFoxholeMapSettings } from '../app/plugins/foxhole/nixie/map-settings.ts';

test('Studio texture quality controls scenery and detailed terrain together', () => {
    for (const name of ['compactModelTextures', 'adaptiveTextures', 'vegetationShadows', 'frustumCulling']) {
        assert.equal(foxholeMapUserSettings.some(entry => entry.id === 'foxhole.map.' + name), false);
    }
    for (const quality of ['low', 'balanced', 'full', 'invalid', undefined]) {
        const settings = readFoxholeMapSettings({}, id => id === 'nixie.graphics.textureQuality' ? quality : undefined);
        assert.equal(settings.compactModelTextures, quality !== 'full');
        assert.equal(settings.adaptiveTextures, quality === 'low');
    }
});

test('vegetation follows Studio shadow quality even with a stale Planner value', () => {
    for (const quality of ['off', 'low', 'medium', 'high', 'ultra']) {
        const enabled = !['off', 'low'].includes(quality);
        const settings = readFoxholeMapSettings({}, id => id === 'nixie.graphics.shadowQuality' ? quality : !enabled);
        assert.equal(settings.vegetationShadows, enabled);
    }
});
