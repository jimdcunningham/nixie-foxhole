import test from 'node:test';
import assert from 'node:assert/strict';
import assets from '#foxhole-scene-v2-assets';
import { renderFoxholeStructureRangeOverlays } from '../src/scene-v2-structure-range-overlays.ts';

test('only the two emplaced flak cannons substitute shell range for direct reach', () => {
    const settings = { 'foxhole.ranges.antiAir': true, 'foxhole.ranges.selectionOnly': false };
    const appearance = { destroyed: false, packaged: false };
    for (const id of ['emplacedaac', 'emplacedaaw', 'emplacedinfantryc', 'emplacedinfantryw']) {
        const asset = assets[id];
        const plan = JSON.stringify(renderFoxholeStructureRangeOverlays(asset, settings, appearance));
        const flak = id.startsWith('emplacedaa');
        assert.ok(plan.includes('"radius":' + (flak ? 6400 : 1280)), id);
        assert.equal(plan.includes('"radius":1280'), !flak);
        assert.equal(asset.ranges?.[0]?.max, 40);
        assert.deepEqual(renderFoxholeStructureRangeOverlays(asset, { 'foxhole.ranges.selectionOnly': false }, appearance), []);
    }
});
