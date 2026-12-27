import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import {decodeFoxholeCatalogMetadata} from '../../../extensions/foxhole-planner/src/catalog-keys.mjs';
import {readPublicationPlan} from '../scripts/asset-pack-publication.mjs';
import {catalogSourceDigest} from './catalog-snapshot.mjs';
import {createFoxholeSceneV2MapMetadata} from './map-metadata.ts';
import {prepareProductCatalog} from './prepare-catalog.mjs';
import {createRegionAtlas} from './region-atlas.mjs';

const thumbnail = (background, width = 16) => sharp({create: {width, height: 14, channels: 4, background}})
    .webp({lossless: true}).toBuffer();

test('map thumbnails become one verified object with a frame per region, including standalone maps', async t => {
    const root = await fs.mkdtemp(path.join(tmpdir(), 'foxwatch-region-atlas-'));
    t.after(() => fs.rm(root, {recursive: true, force: true}));
    const assetsRoot = path.join(root, 'assets');
    const icons = path.join(assetsRoot, 'maps/HexMaps/Icons');
    await fs.mkdir(icons, {recursive: true});
    const maps = createFoxholeSceneV2MapMetadata({maps: {
        A: {textureKey: 'RedMap'}, B: {textureKey: 'GreenMap'}, Home: {textureKey: 'BlueMap', standalone: true},
    }, mapIcons: {}});
    await fs.writeFile(path.join(icons, 'RedMap.webp'), await thumbnail('#ff0000'));
    await fs.writeFile(path.join(icons, 'GreenMap.webp'), await thumbnail('#00ff00'));
    await fs.writeFile(path.join(icons, 'BlueMap.webp'), await thumbnail('#0000ff'));
    const sources = {assets: [], metadata: {}, models: [], data: {maps: maps.metadata}, browserImageSources: [],
        modifications: [], visuals: [], maps: {...maps, resources: []}};
    const target = {endpoint: 'https://account.r2.cloudflarestorage.com', bucket: 'nixie-extension-assets',
        publicBaseUrl: 'https://assets.example.org/', prefix: 'foxhole-planner'};
    const digest = () => catalogSourceDigest({assetsRoot, sources, encoder: 'fixture'});
    const sourceDigest = await digest();
    const output = path.join(root, 'snapshot');
    const {planPath} = await prepareProductCatalog({assetsRoot, output, sources, target, sourceDigest});
    const {plan} = await readPublicationPlan(planPath);
    const catalog = decodeFoxholeCatalogMetadata(JSON.parse(await fs.readFile(path.join(output, 'catalog.v1.json'))));
    const atlas = catalog.data.maps.regionAtlas;
    assert.deepEqual(Object.keys(atlas.frames).sort(), ['A', 'B', 'Home']);
    assert.equal(catalog.sharedResources.length, 1);
    const [resource] = catalog.sharedResources;
    assert.equal('foxhole.' + resource.id, atlas.resourceId);
    assert.equal(resource.path, 'maps/region-atlas.webp');
    const images = plan.objects.filter(row => row.mediaType === 'image/webp');
    assert.equal(images.length, 1);
    assert.equal(images[0].key, resource.sourcePath);
    const bytes = await fs.readFile(path.join(output, images[0].file));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), resource.sha256);
    const {data, info} = await sharp(bytes).ensureAlpha().raw().toBuffer({resolveWithObject: true});
    assert.deepEqual([info.width, info.height], [atlas.width, atlas.height]);
    for (const [channel, key] of ['A', 'B', 'Home'].entries()) {
        const {x, y, width, height} = atlas.frames[key];
        assert.deepEqual([width, height], [16, 14]);
        const center = ((y + height / 2) * info.width + x + width / 2) * 4;
        assert.ok(data[center + channel] > 240, key);
        assert.equal(data[(y * info.width + x - 1) * 4 + 3], 0, 'gutter');
    }
    await fs.writeFile(path.join(icons, 'BlueMap.webp'), await thumbnail('black'));
    assert.notEqual(await digest(), sourceDigest, 'changing only a thumbnail invalidates a prepared snapshot');
});

test('the publisher refuses duplicate region keys and incompatible thumbnail dimensions', async () => {
    const icons = [{key: 'A', sourcePath: 'a.webp'}, {key: 'B', sourcePath: 'b.webp'}];
    await assert.rejects(createRegionAtlas([icons[0], icons[0]], () => thumbnail('red')), /unique map regions/);
    await assert.rejects(createRegionAtlas(icons, file => thumbnail('blue', file === 'a.webp' ? 16 : 24)),
        /Inconsistent region thumbnail: b.webp/);
});
