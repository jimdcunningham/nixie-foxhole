import assert from 'node:assert/strict';
import test from 'node:test';
import {encodeFoxholeCatalogKeys} from '../src/catalog-keys.mjs';
import {verifyPickerResources} from './verify-publication-package.mjs';

test('publication requires all frames and both picker textures through the packaged catalog', () => {
    const templates = [{idPrefix: 'foxhole.map.', kind: 'texture', pathTemplate: 'maps/{id}.webp', assetPack: 'foxhole.catalog'}];
    const atlas = {resourceId: 'foxhole.map.region-atlas', width: 2, height: 1,
        frames: {first: {x: 0, y: 0, width: 1, height: 1}, second: {x: 1, y: 0, width: 1, height: 1}}};
    const maps = {regions: [{key: 'first'}, {key: 'second'}], background: {light: 'foxhole.map.world-light'}, regionAtlas: atlas};
    const sharedResources = ['world-light', 'region-atlas'].map(name => ({
        id: 'map.' + name, path: 'maps/' + name + '.webp', mediaType: 'image/webp',
    }));
    const catalog = encodeFoxholeCatalogKeys({products: [], sharedResources, data: {maps}});
    verifyPickerResources(catalog, [], templates);
    assert.throws(() => verifyPickerResources(catalog, [], []), /catalog texture/);
    for (const resource of sharedResources) {
        assert.throws(() => verifyPickerResources({...catalog, sharedResources: [resource]}, [], templates), /catalog texture/);
    }
    delete atlas.frames.second;
    assert.throws(() => verifyPickerResources({data: {maps}, sharedResources}, [], templates), /thumbnail for second/);
    delete maps.regionAtlas;
    assert.throws(() => verifyPickerResources({data: {maps}, sharedResources}, [], templates), /thumbnail atlas/);
});
