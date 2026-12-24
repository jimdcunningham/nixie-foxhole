import test from 'node:test';
import assert from 'node:assert/strict';
import assets from '#foxhole-scene-v2-assets';
import { renderFoxholeStructureRangeOverlays } from '../src/scene-v2-structure-range-overlays.ts';
import { FOXHOLE_BOARD_UNITS_PER_METRE } from '../src/scene-v2-footprints.ts';

const settings = { 'foxhole.ranges.antiAir': true, 'foxhole.ranges.selectionOnly': false };
const appearance = { destroyed: false, packaged: false };

test('flak keeps the direct mount and independently renders its extracted AA mode', () => {
    for (const id of ['emplacedaac', 'emplacedaaw']) {
        const asset = assets[id];
        const ranges = asset.ranges ?? [];
        const direct = ranges.find(range => range.firingVolume);
        const aa = ranges.find(range => range.codeName?.endsWith(':AntiAircraftMode'));
        assert.ok(direct?.max && aa?.max && aa.max > direct.max, id);
        assert.equal(aa.firingVolume, undefined);
        const plan = JSON.stringify(renderFoxholeStructureRangeOverlays(asset, settings, appearance));
        for (const range of [direct, aa]) {
            assert.ok(plan.includes('"radius":' + range.max! * FOXHOLE_BOARD_UNITS_PER_METRE), id);
        }
        assert.deepEqual(renderFoxholeStructureRangeOverlays(asset, { 'foxhole.ranges.selectionOnly': false }, appearance), []);
    }
});

test('a single mount renders exactly its supplied range even on a flak asset', () => {
    const asset = { ...assets.emplacedaac, ranges: [{ type: 'killboxAA', max: 73 }] };
    const plan = JSON.stringify(renderFoxholeStructureRangeOverlays(asset, settings, appearance));
    assert.ok(plan.includes('"radius":' + 73 * FOXHOLE_BOARD_UNITS_PER_METRE));
    assert.equal(plan.match(/"radius":/g)?.length, 2); // fill and outline
});

test('vehicle mounts keep their original weapon alongside the native AA mode', () => {
    for (const id of ['lighttank3c', 'lighttank3w', 'battletankaac', 'battletankaaw']) {
        const ranges = assets[id].ranges ?? [];
        const modes = ranges.filter(range => range.codeName?.endsWith(':AntiAircraftMode'));
        assert.equal(modes.length, 1, id);
        const mode = modes[0]!;
        const mount = ranges.find(range => range.codeName + ':AntiAircraftMode' === mode.codeName);
        assert.ok(mount && mode.max, id);
        assert.deepEqual([mode.x, mode.y], [mount.x, mount.y]);
    }
});
