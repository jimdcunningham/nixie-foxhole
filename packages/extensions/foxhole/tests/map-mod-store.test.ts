import test from 'node:test';
import { mapIconPaths, resolveMapIconMods, resolveMapMods } from '../app/plugins/foxhole/nixie/map/mod-stack.ts';
import { FOXHOLE_MAP_ICONS, resolveFoxholeMapIconUrl, FOXHOLE_MAP_REGIONS } from '../app/plugins/foxhole/nixie/map/constants.ts';
import { matchRegionPngs } from '../app/plugins/foxhole/nixie/map/mod-pak.js';
import assert from 'node:assert/strict';
import {
    FOXHOLE_MAP_MOD_DIR,
    buildFoxholeMapRegionTextureKeyMap,
    getFoxholeMapModTexturePath,
} from '../app/plugins/foxhole/nixie/map/mod-store.ts';

test('map icon overrides target published markers independently of terrain and catalog paths', () => {
    const paths = mapIconPaths(FOXHOLE_MAP_ICONS);
    const icons = Object.values(FOXHOLE_MAP_ICONS);
    assert.ok(icons.length > 0);
    assert.deepEqual(paths, icons.map(icon => 'Textures/UI/MapIcons/' + icon.iconName));
    const base = new Blob(['base']), replacement = new Blob(['override']);
    const lower = { id: 'a', name: 'a', enabled: true, maps: { 'region.png': base },
        textures: new Map(paths.map(path => [path, base])) };
    const top = { ...lower, id: 'b', maps: {}, textures: new Map([[paths[0]!, replacement],
        ['Textures/UI/ItemIcons/' + icons[1]!.iconName, replacement]]) };
    const stack = [top, lower];
    const active = resolveMapIconMods(stack);
    assert.equal(active.get(icons[0]!.iconName), replacement);
    assert.equal(active.get(icons[1]!.iconName), base);
    assert.equal(resolveMapMods(stack).get('region'), base);
    assert.equal(resolveMapIconMods([lower, top]).get(icons[0]!.iconName), base);
    assert.equal(resolveMapIconMods([{ ...top, enabled: false }, lower]).get(icons[0]!.iconName), base);
    const overrides = new Map([[icons[0]!.iconName, { url: 'blob:local' }]]);
    assert.equal(resolveFoxholeMapIconUrl('/', icons[0]!, overrides), 'blob:local');
    assert.equal(resolveFoxholeMapIconUrl('/', icons[1]!, overrides), resolveFoxholeMapIconUrl('/', icons[1]!));
});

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
