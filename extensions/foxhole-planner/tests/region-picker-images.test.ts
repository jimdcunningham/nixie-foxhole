import assert from 'node:assert/strict';
import test from 'node:test';
import { loadPickerImages, regionThumbnailStyle, type PickerResources } from '../src/region-picker-images.ts';

const background = { light: 'map.light', dark: 'map.dark' };
const regionAtlas = { resourceId: 'map.atlas', width: 400, height: 100,
    frames: { west: { x: 30, y: 5, width: 100, height: 80 }, east: { x: 270, y: 15, width: 100, height: 80 } } };

test('thumbnail positions account for gutters and clip to the region key independent of sort order', () => {
    assert.deepEqual(regionThumbnailStyle(regionAtlas, 'east'), {
        backgroundImage: 'var(--region-atlas, none)', backgroundSize: '400% 125%', backgroundPosition: '90% 75%',
    });
    assert.equal(regionThumbnailStyle(regionAtlas, 'west')?.backgroundPosition, '10% 25%');
    assert.equal(regionThumbnailStyle(regionAtlas, 'unknown'), undefined);
    assert.equal(regionThumbnailStyle(undefined, 'west'), undefined);
});

test('both images start immediately and a late result is released without repainting a closed picker', async () => {
    const controller = new AbortController();
    const requested: string[] = [], released: string[] = [], painted: string[] = [];
    let finish!: () => void;
    const delayed = new Promise<void>(resolve => { finish = resolve; });
    const resources: PickerResources = {
        async acquireUrl(id, options) {
            requested.push(id);
            assert.equal(options?.signal, controller.signal);
            if (id === background.light) await delayed;
            return { url: 'blob:' + id, release: () => released.push(id) };
        },
    };
    loadPickerImages(resources, { background, regionAtlas }, {
        setProperty: (key, value) => painted.push(key + '=' + value),
    }, controller.signal);
    assert.deepEqual(requested, ['map.light', 'map.atlas']);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(painted, ['--region-atlas=url("blob:map.atlas")']);
    controller.abort();
    assert.deepEqual(released, ['map.atlas']);
    finish();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(released, ['map.atlas', 'map.light']);
    assert.equal(painted.length, 1);
});

test('older hosts and missing thumbnails leave available images and region controls alone', async t => {
    const controller = new AbortController();
    const warnings = t.mock.method(console, 'warn', () => {});
    const paints: string[] = [];
    const style = { setProperty: (key: string) => paints.push(key) };
    loadPickerImages(undefined, { background, regionAtlas }, style, controller.signal);
    assert.deepEqual(paints, []);
    loadPickerImages({
        async acquireUrl(id) {
            if (id === regionAtlas.resourceId) throw Error('offline');
            return { url: 'blob:map.light', release() {} };
        },
    }, { background, regionAtlas }, style, controller.signal);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(paints, ['--world-map']);
    assert.equal(warnings.mock.callCount(), 1);
    controller.abort();
});
