import {applyExplorerOrder} from './explorer-order.mjs';
import {bindFoxholeContactShadows} from './contact-shadows.ts';
import {omitUnavailableSeatIcons} from './optional-seat-icons.mjs';
import {buildAssetPublicationInventory} from '../scripts/asset-publication-inventory.mjs';
import fs from 'node:fs/promises';
import {normalizeRenderedIconAssociations, publishedRenderedIconValidator} from '../scripts/rendered-icon-associations.mjs';
import path from 'node:path';
import {createFoxholeSceneV2AssetMetadata} from './product-metadata.ts';
import {createFoxholeSceneV2MapMetadata, createFoxholeMapTooltipAssets} from './map-metadata.ts';
import {bindFoxholeSceneV2Models} from '../../../extensions/foxhole-planner/src/scene-v2-models.ts';
import {bindFoxholeModelLayerNodes} from './model-layer-nodes.ts';
import {createFoxholeFlagAtlasCatalog} from '../../../extensions/foxhole-planner/build/model-flag-metadata.ts';
import {createFoxholeModelLightCatalog} from '../../../extensions/foxhole-planner/build/model-light-metadata.ts';
import spatialSettings from '../asset-overrides/spatial-models.json' with {type:'json'};

/** All extraction interpretation happens before Planner builds or clients run. */
export async function readCatalogSources(assetsRoot, {includeWorld = true} = {}) {
    const read = async name => JSON.parse(await fs.readFile(path.join(assetsRoot, name), 'utf8'));
    const manifest = await normalizeRenderedIconAssociations(await read('manifest.v1.json'), publishedRenderedIconValidator(assetsRoot));
    const omittedOptionalIcons = await omitUnavailableSeatIcons(manifest, async url => {
        if (!url.startsWith('/foxhole/assets/')) return false;
        const relative = url.slice('/foxhole/assets/'.length);
        if (!/^[A-Za-z0-9_./-]+$/.test(relative) || relative.split('/').some(part => !part || part === '.' || part === '..')) throw Error('Invalid seat icon path');
        return fs.stat(path.join(assetsRoot, relative)).then(row => row.isFile()).catch(error => {if (error.code === 'ENOENT') return false; throw error;});
    });
    const generated = createFoxholeSceneV2AssetMetadata(manifest);
    applyExplorerOrder(Object.entries(generated.assets).map(([id, data]) => ({id, data})));
    const models = bindFoxholeSceneV2Models(generated.assets, await read('models/manifest.v1.json'));
    for (const model of models) {
        const asset = generated.assets[model.assetId];
        if (asset?.model && /^Foundation/i.test(asset.codeName) && model.id === model.assetId) {
            bindFoxholeModelLayerNodes(asset, await fs.readFile(path.join(assetsRoot, model.path)));
        }
    }
    const source = url => {
        if (typeof url !== 'string' || !url.startsWith('/foxhole/assets/')) throw Error('Catalog media needs a generated local path');
        return url.slice('/foxhole/assets/'.length);
    };
    const assets = manifest.assets.map(asset => {
        const icon = source(asset.icons?.default);
        if (!icon.endsWith('/' + asset.id + '.icon.default.webp') || !icon.startsWith('types/')) throw Error('Unexpected icon convention: ' + asset.id);
        return {id: asset.id, assetGroup: icon.split('/')[1], icon, texture: icon.replace(/\.icon\.default\.webp$/, '.texture.webp')};
    });
    const shadowFiles = await bindFoxholeContactShadows(generated, assets.map(asset => ({id: asset.id, sourceUrl: '/foxhole/assets/' + asset.texture})), async url => {
        try { return JSON.parse(await fs.readFile(path.join(assetsRoot, source(url)), 'utf8')); }
        catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    }, async url => fs.stat(path.join(assetsRoot, source(url))).then(row => row.isFile()).catch(error => {if (error.code === 'ENOENT') return false; throw error;}));
    const privateSources = new Set([...models.map(model => model.path), ...shadowFiles.map(source)]);
    function collect(value) {
        if (typeof value === 'string' && value.startsWith('/foxhole/assets/')) privateSources.add(source(value));
        else if (Array.isArray(value)) value.forEach(collect);
        else if (value && typeof value === 'object') Object.values(value).forEach(collect);
    }
    collect(manifest);
    const worldPresent = includeWorld && await fs.stat(path.join(assetsRoot, 'world/index.json')).then(() => true).catch(error => {if (error.code === 'ENOENT') return false; throw error;});
    const world = worldPresent ? await buildAssetPublicationInventory({assetsRoot, worldOnly: true}) : null;
    if (world && !world.valid) throw Error('World publication graph is invalid: ' + JSON.stringify(world.issues.slice(0, 10)));
    const maps = createFoxholeSceneV2MapMetadata(await read('maps/map-data.v1.json'), createFoxholeMapTooltipAssets(manifest, generated.assets));
    return {assets, models, world, omittedOptionalIcons, privateSources: [...privateSources].sort(),
        modelDelivery: {basisProfile: spatialSettings.gpuTextureProfile, cacheRoot: path.resolve(import.meta.dirname,'../tmp/pipeline-cache/v1/catalog-ktx2')},
        buildInputs: ['manifest.v1.json', 'models/manifest.v1.json', 'maps/map-data.v1.json',
            ...['de','fr','pt','ru','zh'].map(locale => 'localizations/' + locale + '.json')],
        buildInputContents: {'manifest.v1.json': JSON.stringify(manifest)},
        browserImageSources: generated.browserImageSources.map(source),
        modifications: generated.modificationResources.map(row => ({id: row.id, sourcePath: source(row.sourceUrl)})),
        visuals: generated.visualResources.map(row => ({id: row.id, sourcePath: source(row.sourceUrl)})), maps,
        metadata: generated.assets,
        data: {flagAtlasesByResourceId: await createFoxholeFlagAtlasCatalog(models, name => fs.readFile(path.join(assetsRoot,name))), modelLightHintsByResourceId: await createFoxholeModelLightCatalog(models, name => fs.readFile(path.join(assetsRoot,name))), catalogLocalizations: Object.fromEntries(await Promise.all(['de','fr','pt','ru','zh'].map(async locale => [locale, await read('localizations/' + locale + '.json')]))),
            productionOutputsByRecipeId: generated.productionOutputsByRecipeId, productionRecipesById: generated.productionRecipesById,
            bunkerDestructionWeapons: generated.bunkerDestructionWeapons, maps: maps.metadata}};
}
