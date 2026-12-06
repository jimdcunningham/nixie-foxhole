import assert from 'node:assert/strict';
import test from 'node:test';
import { isFoxholeRegionUnavailable, shouldSuppressFoxholeRegionWarData } from '../../app/plugins/foxhole/nixie/map/region-availability.ts';

test('a limited conquest map suppresses closed regions while leaving home regions accessible', () => {
    const war = { warStart: 100, resistanceStart: null, availableMapKeys: ['DeadLandsHex'] };
    assert.equal(shouldSuppressFoxholeRegionWarData({ key: 'GodcroftsHex', showForResistance: true }, war), true);
    for (const key of ['DeadLandsHex', 'HomeRegionC', 'HomeRegionW']) {
        assert.equal(shouldSuppressFoxholeRegionWarData({ key, showForResistance: false }, war), false);
    }
    assert.equal(isFoxholeRegionUnavailable('GodcroftsHex', [...war.availableMapKeys, 'GodcroftsHex']), false);
});

test('older snapshots with no availability list keep the existing resistance rules', () => {
    const region = { key: 'GodcroftsHex', showForResistance: false };
    assert.equal(shouldSuppressFoxholeRegionWarData(region, { warStart: 100 }), false);
    assert.equal(shouldSuppressFoxholeRegionWarData(region, { warStart: 100, resistanceStart: 50 }), false);
    assert.equal(shouldSuppressFoxholeRegionWarData(region, { warStart: 100, resistanceStart: 150 }), true);
    assert.equal(shouldSuppressFoxholeRegionWarData({ ...region, showForResistance: true }, { resistanceStart: 150 }), false);
});
