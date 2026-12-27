import fs from 'node:fs/promises';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {parseNixieProductCatalogV1} from '@nixiejs/extension-sdk/scene-v2';
import {catalogInputPath, prepareCatalogInput, readCatalogPin, verifyCatalogInput} from '../../../extensions/foxhole-planner/build/prepare-catalog-input.mjs';
import {decodeFoxholeCatalogMetadata, encodeFoxholeCatalogKeys} from '../../../extensions/foxhole-planner/src/catalog-keys.mjs';
import {hash} from '../scripts/asset-pack-publication.mjs';
import {regionThumbnailSources} from './map-metadata.ts';
import {createRegionAtlas, regionAtlasResource} from './region-atlas.mjs';

// Preview an atlas against the installed catalog without rebuilding the world or contacting R2.
// No release completion receipt or upload plan is produced. Use catalog preparation for publication.
const {values} = parseArgs({options: {'assets-root': {type: 'string'}, output: {type: 'string'}}});
const input = catalogInputPath();
const root = path.resolve(values['assets-root'] ?? path.dirname(input));
const output = path.resolve(values.output ?? '.tmp/picker-catalog');
const pin = await readCatalogPin();
const verified = await prepareCatalogInput({pin, output: input, readOnly: true});
const catalog = decodeFoxholeCatalogMetadata(verified.catalog);
const maps = catalog.data.maps;
const background = catalog.sharedResources.find(row => 'foxhole.' + row.id === maps.background.light);
const world = await fs.readFile(path.join(root, 'maps/WorldMapBG.webp'));
verifyCatalogInput(world, background);
const atlas = await createRegionAtlas(regionThumbnailSources(maps.regions), name => fs.readFile(path.join(root, name)));
const sha256 = hash(atlas.bytes);
maps.regionAtlas = atlas.metadata;
catalog.sharedResources = catalog.sharedResources.filter(row => row.id !== regionAtlasResource.id);
catalog.sharedResources.push({...regionAtlasResource, sha256, byteLength: atlas.bytes.length, sourcePath: 'foxhole-planner/objects/' + sha256 + '.webp'});
const bytes = Buffer.from(JSON.stringify(parseNixieProductCatalogV1(encodeFoxholeCatalogKeys(catalog))));
const digest = hash(bytes);
const receipt = {url: new URL('foxhole-planner/objects/' + digest + '.json', pin.baseUrl).href, sha256: digest, byteLength: bytes.length};
await fs.mkdir(path.dirname(output), {recursive: true});
await fs.mkdir(output);
await fs.mkdir(path.join(output, 'payload'));
await fs.writeFile(path.join(output, 'payload', background.sha256 + '.webp'), world);
await fs.writeFile(path.join(output, 'payload', sha256 + '.webp'), atlas.bytes);
await fs.writeFile(path.join(output, 'catalog.v1.json'), bytes);
await fs.writeFile(path.join(output, 'extension-pin.json'), JSON.stringify({schemaVersion: 1, baseUrl: pin.baseUrl, catalog: receipt}, null, 2));
console.log(JSON.stringify({output, catalog: digest, atlas: sha256, regions: maps.regions.length}));
