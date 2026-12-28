import test from 'node:test';
import { FOXHOLE_MAP_REGIONS } from '../app/plugins/foxhole/nixie/map/constants.ts';
import { matchRegionPngs } from '../app/plugins/foxhole/nixie/map/mod-pak.js';
import assert from 'node:assert/strict';
import {
    FOXHOLE_MAP_MOD_DIR,
    buildFoxholeMapRegionTextureKeyMap,
    getFoxholeMapModTexturePath,
} from '../app/plugins/foxhole/nixie/map/mod-store.ts';

test('PNG region matching accepts catalog keys and exported texture filenames for every region', () => {
    for (const region of FOXHOLE_MAP_REGIONS) {
        const files = [region.key + '.png', region.textureKey + '.png', region.textureKey.toUpperCase() + '-4096x3552.PNG']
            .map(name => new File([], name));
        const { matched, skippedPngs } = matchRegionPngs(files, FOXHOLE_MAP_REGIONS);
        assert.deepEqual(skippedPngs, []);
        assert.deepEqual(matched.map(entry => entry.textureKey), files.map(() => region.textureKey));
    }
});

test('unmatched and ambiguous PNGs are reported in selection order and never become map entries', () => {
    const [a, b] = FOXHOLE_MAP_REGIONS;
    const valid = new File([], a!.textureKey + '.png');
    const unknown = new File([], 'unrelated.png');
    const ambiguous = new File([], a!.key + '-' + b!.key + '.png');
    const { matched, skippedPngs } = matchRegionPngs([unknown, valid, ambiguous], FOXHOLE_MAP_REGIONS);
    assert.deepEqual(matched, [{ file: valid, textureKey: a!.textureKey }]);
    assert.deepEqual(skippedPngs, [unknown.name, ambiguous.name]);
    assert.deepEqual(matchRegionPngs([unknown], FOXHOLE_MAP_REGIONS), { matched: [], skippedPngs: [unknown.name] });
});

test('getFoxholeMapModTexturePath builds Processed hex path', () => {
    assert.equal(
        getFoxholeMapModTexturePath('MapAbandonedWard'),
        `${FOXHOLE_MAP_MOD_DIR}MapAbandonedWard.png`,
    );
});

test('buildFoxholeMapRegionTextureKeyMap includes published regions', () => {
    const keys = buildFoxholeMapRegionTextureKeyMap();
    assert.ok(Object.keys(keys).length > 0);
    for (const [regionKey, textureKey] of Object.entries(keys)) {
        assert.equal(regionKey, regionKey.toLowerCase());
        assert.ok(textureKey.length > 0);
    }
});
