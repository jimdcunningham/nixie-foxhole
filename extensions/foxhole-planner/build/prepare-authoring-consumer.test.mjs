import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {prepareAuthoringConsumer} from './prepare-authoring-consumer.mjs';

test('isolated authoring fixtures retain map previews and shadow compiler tests without sibling sources', async t => {
    const fixtureRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'planner-authoring-'));
    t.after(() => fs.rm(fixtureRoot, {recursive: true, force: true}));
    const extensionSource = path.resolve(import.meta.dirname, '..');
    for (const directory of ['src', 'tests']) await fs.mkdir(path.join(fixtureRoot, directory));
    for (const name of ['maintenance-supply.test.ts', 'contact-shadows.test.ts', 'bunker-base-wall-visibility.test.ts']) await fs.copyFile(path.join(extensionSource, 'tests', name), path.join(fixtureRoot, 'tests', name));
    await prepareAuthoringConsumer({extensionSource, fixtureRoot});
    const {applyExplorerOrder} = await import(pathToFileURL(path.join(fixtureRoot, 'build/explorer-order.mjs')).href);
    const cars = ['smalltrainmaterial', 'smalltrainresource'].map((id, order) => ({id, data: {category: 'trains', order}}));
    applyExplorerOrder(cars);
    assert.deepEqual(cars.map(car => car.data.order), [1, 0]);
    const supply = await fs.readFile(path.join(fixtureRoot, 'tests/maintenance-supply.test.ts'), 'utf8');
    assert.ok(supply.includes('../build/.nixie-authoring/base-sites.json'));
    assert.deepEqual(await fs.readFile(path.join(fixtureRoot, 'build/.nixie-authoring/base-sites.json')),
        await fs.readFile(path.resolve(extensionSource, '../../packages/foxhole-world/runtime/base-sites.json')));
    const map = await fs.readFile(path.join(fixtureRoot, 'build/.nixie-authoring/map-metadata.ts'), 'utf8');
    assert.match(map, /from '\.\/map-icon-preview\.ts'/);
    assert.doesNotMatch(map, /packages\/extensions/);
    assert.match(await fs.readFile(path.join(fixtureRoot, 'build/.nixie-authoring/map-icon-preview.ts'), 'utf8'), /resolveFoxholeMapIconPreviewAsset/);
    const shadow = await fs.readFile(path.join(fixtureRoot, 'build/.nixie-authoring/contact-shadows.ts'), 'utf8');
    assert.match(shadow, /from '\.\.\/\.\.\/src\/contact-shadow\.ts'/);
    const wallTest = await fs.readFile(path.join(fixtureRoot, 'tests/bunker-base-wall-visibility.test.ts'), 'utf8');
    assert.doesNotMatch(wallTest, /\.\.\/\.\.\/\.\.\/tools/);
    for (const tier of [1, 2, 3]) {
        const authored = JSON.parse(await fs.readFile(path.join(fixtureRoot, `build/.nixie-authoring/asset-overrides/fortbaset${tier}/manifest.json`), 'utf8'));
        assert.ok(authored.renderLayers.length > 0);
    }
    const shadowTest = await fs.readFile(path.join(fixtureRoot, 'tests/contact-shadows.test.ts'), 'utf8');
    assert.match(shadowTest, /\.\.\/build\/\.nixie-authoring\/contact-shadows\.ts/);
    assert.doesNotMatch(shadowTest, /\.\.\/\.\.\/\.\.\/(tools|packages)/);
});
