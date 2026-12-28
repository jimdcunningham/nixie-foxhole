import {existingAssetObjects,existingAssetIdentity} from '../scripts/existing-objects.mjs';
import fs from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {brotliCompressSync, brotliDecompressSync, gunzipSync} from 'node:zlib';
import {parseNixieProductCatalogV1, resolveNixieProductCatalogResourcesV1} from '@nixiejs/extension-sdk/scene-v2';
import {validateTarget, portablePath, fileHash} from '../scripts/asset-pack-publication.mjs';
import {createBrowserAtlas} from './browser-atlas-images.ts';
import {createRegionAtlas, regionAtlasResource} from './region-atlas.mjs';
import {readCatalogSources} from './read-catalog-sources.mjs';
import {createModelTextureEncoder,prepareModelDelivery} from './model-delivery.mjs';
import {modelBrotliOptions} from './model-delivery-geometry.mjs';
import {encodeFoxholeCatalogKeys} from '../../../extensions/foxhole-planner/src/catalog-keys.mjs';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const receipt = bytes => ({sha256: hash(bytes), byteLength: bytes.length});
const inside = (root, candidate) => {const relative = path.relative(root, candidate); return !relative || !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep);};
const suffix = mediaType => {
    const extension = {'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/ktx2': 'ktx2',
        'model/gltf-binary': 'glb', 'application/json': 'json', 'application/octet-stream': 'bin'}[mediaType];
    if (!extension) throw Error('Unsupported catalog object type: ' + mediaType);
    return extension;
};

/** Prepare shared immutable objects and a pinned catalog; never contacts R2. */
export async function prepareProductCatalog({assetsRoot, output, target: rawTarget, sources, sourceDigest, existingInventory, readExistingObject,
    ktxEncoder = process.env.FOXWATCH_KTX_ENCODER || 'ktx', atlas = createBrowserAtlas, onProgress = () => {}}) {
    const target = validateTarget(rawTarget);
    const existing = existingAssetObjects(existingInventory, target);
    if (target.prefix !== 'foxhole-planner') throw Error('Foxhole publication must use the foxhole-planner prefix');
    const root = await fs.realpath(assetsRoot), directory = path.resolve(output);
    await fs.mkdir(path.dirname(directory), {recursive: true});
    const parent = await fs.realpath(path.dirname(directory));
    if (inside(root, path.join(parent, path.basename(directory))) || inside(directory, root)) throw Error('Catalog snapshot must be outside generated input assets');
    sources ??= await readCatalogSources(root);
    const basisProfile = sources.modelDelivery?.basisProfile;
    const basisEncode = ktxEncoder && basisProfile && sources.models.length
        ? await createModelTextureEncoder(basisProfile, ktxEncoder, sources.modelDelivery.cacheRoot)
        : undefined;
    await fs.mkdir(directory);
    const objectPath = (pinned, type) => target.prefix + '/objects/' + pinned.sha256 + '.' + suffix(type);
    const catalog = {catalogSchemaVersion: 1, resourceDefaults: {
        icon: {pathTemplate: target.prefix + '/objects/{sha256}.webp', resourcePathTemplate: 'icons/{id}.webp', variant: 'default', mediaType: 'image/webp'},
        texture: {pathTemplate: target.prefix + '/objects/{sha256}.webp', resourcePathTemplate: 'textures/{id}.webp', variant: 'default', mediaType: 'image/webp'},
        model: {pathTemplate: target.prefix + '/objects/{sha256}.glb', resourcePathTemplate: 'models/{id}.{variant}.glb', variant: 'base', mediaType: 'model/gltf-binary'},
    }, products: sources.assets.map(asset => ({id: asset.id, assetGroup: asset.assetGroup, resources: {}, data: sources.metadata[asset.id]})), sharedResources: [], data: sources.data};
    const products = new Map(catalog.products.map(product => [product.id, product]));
    const objects = new Map(), privateFiles = {}; let sourceFiles = 0;
    const privateDeliveries = new Set();
    async function readSource(source) {
        if (Buffer.isBuffer(source)) return source;
        portablePath(source);
        const actual = await fs.realpath(path.join(root, source));
        if (!inside(root, actual)) throw Error('Catalog source escapes generated assets');
        return fs.readFile(actual);
    }
    async function snapshot(logicalPath, source, mediaType, phase = 'assets') {
        portablePath(logicalPath); sourceFiles++;
        const bytes = await readSource(source);
        if (bytes.length > 32 * 1024 ** 2) throw Error('Catalog media exceeds the render budget: ' + logicalPath);
        const decoded = receipt(bytes); let key = objectPath(decoded, mediaType);
        const compressed = ['model/gltf-binary','application/octet-stream'].includes(mediaType) && bytes.length > 1024;
        let encoded = compressed ? brotliCompressSync(bytes, modelBrotliOptions) : bytes;
        const candidates = phase === 'assets' ? existing.byIdentity.get(existingAssetIdentity({decodedSha256:decoded.sha256,decodedBytes:decoded.byteLength,mediaType})) ?? [] : [];
        const reused = candidates.find(row => row.key === key)
            ?? candidates.find(row => row.sha256 === hash(encoded) && row.bytes === encoded.length && row.contentEncoding === (compressed ? 'br' : undefined))
            ?? candidates[0];
        if (reused) {
            if (hash(encoded) !== reused.sha256 || encoded.length !== reused.bytes || reused.contentEncoding !== (compressed ? 'br' : undefined)) {
                if (!readExistingObject) throw Error('Existing object representation requires a verified encoded read: ' + reused.key);
                encoded = Buffer.from(await readExistingObject(reused.key));
                if (encoded.length !== reused.bytes || hash(encoded) !== reused.sha256) throw Error('Existing encoded object differs from inventory: ' + reused.key);
                const decodedExisting = reused.contentEncoding === 'br' ? brotliDecompressSync(encoded,{maxOutputLength:32*1024**2})
                    : reused.contentEncoding === 'gzip' ? gunzipSync(encoded,{maxOutputLength:32*1024**2}) : encoded;
                if (!decodedExisting.equals(bytes)) throw Error('Existing decoded object differs from source: ' + reused.key);
            }
            key = reused.key;
        }
        const file = 'payload/' + decoded.sha256 + '.' + suffix(mediaType);
        const row = {relativeKey: key.slice(target.prefix.length + 1), key, file, phase,
            sha256: hash(encoded), bytes: encoded.length, mediaType, ...((reused?.contentEncoding ?? (reused ? undefined : compressed ? 'br' : undefined)) ? {contentEncoding: reused?.contentEncoding ?? 'br'} : {}),
            decodedSha256: decoded.sha256, decodedBytes: decoded.byteLength, cacheControl: reused?.cacheControl ?? 'public, max-age=31536000, immutable'};
        const previous = objects.get(key);
        if (previous) {
            if (['sha256','bytes','mediaType','contentEncoding','decodedSha256','decodedBytes','cacheControl'].some(name => previous[name] !== row[name])) throw Error('Conflicting catalog object representation: ' + key);
        } else {
            await fs.mkdir(path.dirname(path.join(directory, file)), {recursive: true});
            await fs.writeFile(path.join(directory, file), encoded, {flag: 'wx'});
            objects.set(key, row);
        }
        onProgress({objects: objects.size, path: logicalPath});
        return {...decoded, ...(key === objectPath(decoded,mediaType) ? {} : {sourcePath:key})};
    }
    async function shared(id, logicalPath, source, mediaType) {
        const pinned = await snapshot(logicalPath, source, mediaType);
        catalog.sharedResources.push({id, path: logicalPath, sourcePath: pinned.sourcePath ?? objectPath(pinned, mediaType), ...pinned, mediaType});
        if (typeof source === 'string') privateFiles[source] = logicalPath;
    }
    async function privateResource(name, source, mediaType, progressPath = name) {
        const pinned = await snapshot(progressPath, source, mediaType);
        const {sourcePath, ...receipt} = pinned;
        const path = sourcePath ?? objectPath(pinned, mediaType);
        // Private lookups go through privateFiles, so their SDK path can also be the delivery path.
        if (!privateDeliveries.has(path)) {
            catalog.sharedResources.push({id: 'p.' + privateDeliveries.size.toString(36), path, ...receipt, mediaType});
            privateDeliveries.add(path);
        }
        privateFiles[name] = path;
        return {...pinned, path};
    }
    for (const asset of sources.assets) {
        const product = products.get(asset.id);
        for (const role of ['icon', 'texture']) {
            product.resources[role] = [await snapshot(role + 's/' + asset.id + '.webp', asset[role], 'image/webp')];
            privateFiles[asset[role]] = role + 's/' + asset.id + '.webp';
        }
    }
    const sharedModels = sources.models.filter(model => model.sharedPart).sort((a,b) => a.id.localeCompare(b.id, 'en'));
    const modelDeliveryInputs = [];
    for (const [index, model] of sharedModels.entries()) {
        const legacyPath = 'shared/models/part-' + String(index + 1).padStart(4, '0') + '.glb';
        await shared(model.id, legacyPath, model.path, 'model/gltf-binary');
        modelDeliveryInputs.push({...model,legacyPath});
    }
    for (const model of sources.models.filter(model => !model.sharedPart)) {
        const product = products.get(model.assetId);
        if (!product) throw Error('Model has no catalog product: ' + model.assetId);
        const variant = model.id === model.assetId ? 'base' : model.id.slice(model.assetId.length + 1);
        if (variant === 'base' && model.id !== model.assetId) throw Error('Model variant collides with base identity');
        const legacyPath = 'models/' + product.id + '.' + variant + '.glb';
        (product.resources.model ??= []).push({...await snapshot(legacyPath, model.path, 'model/gltf-binary'), variant,
            ...(model.dependencyIds?.length ? {dependencies: model.dependencyIds} : {})});
        privateFiles[model.path] = legacyPath;
        modelDeliveryInputs.push({...model,legacyPath});
    }
    for (let start = 0; start < sources.browserImageSources.length; start += 64) {
        const id = String(start / 64), file = 'shared/icons/browser-' + id + '.webp';
        const bytes = await atlas(sources.browserImageSources.slice(start, start + 64).map(source => path.join(root, source)));
        await shared('browser.' + id, file, bytes, 'image/webp');
    }
    for (const [group, rows] of [['modifications', sources.modifications], ['visuals', sources.visuals]]) for (const row of rows) {
        await shared(group + '.' + row.id, 'shared/' + group + '/' + row.id + '.webp', row.sourcePath, 'image/webp');
    }
    for (const resource of sources.maps.resources) {
        const id = resource.id.slice('foxhole.map.'.length);
        await shared('map.' + id, 'maps/' + id + '.webp', resource.sourcePath, 'image/webp');
    }
    if (sources.maps.regionIcons?.length) {
        const {bytes, metadata} = await createRegionAtlas(sources.maps.regionIcons, readSource);
        await shared(regionAtlasResource.id, regionAtlasResource.path, bytes, regionAtlasResource.mediaType);
        catalog.data = {...catalog.data, maps: {...catalog.data.maps, regionAtlas: metadata}};
    }
    const buildInputs = {};
    for (const name of sources.buildInputs ?? []) {
        portablePath(name);
        const content = sources.buildInputContents?.[name];
        buildInputs[name] = await privateResource(name, content === undefined ? name : Buffer.from(content),
            'application/json', 'source/' + name);
    }
    for (const source of sources.privateSources ?? []) {
        if (privateFiles[source] || (source === 'world/index.json' && sources.world)) continue;
        const mediaType = source.endsWith('.webp') ? 'image/webp' : source.endsWith('.glb') ? 'model/gltf-binary' : source.endsWith('.json') ? 'application/json' : null;
        if (!mediaType || /\.preview(?:\.|$)/.test(source)) throw Error('Unsupported private catalog source: ' + source);
        await privateResource(source, source, mediaType);
    }
    if (sources.world) {
        if (!sources.world.valid || sources.world.issues?.length) throw Error('World publication graph must be valid');
        const contentResources = {};
        const worldIndexFile = await fs.realpath(path.join(root, 'world/index.json'));
        if (!inside(root, worldIndexFile)) throw Error('World index escapes generated assets');
        const indexBytes = await fs.readFile(worldIndexFile);
        const indexRow = sources.world.objects.find(row => row.path === 'world/index.json');
        if (hash(indexBytes) !== indexRow?.sha256 || indexBytes.length !== indexRow.bytes) {
            throw Error('World index changed after inventory');
        }
        const worldIndexSource = JSON.parse(indexBytes);
        const regionIds = Object.keys(worldIndexSource.regions).sort();
        const previewDocuments = new Map();
        for (const id of regionIds) {
            const {terrainPreviewResources, ...entry} = worldIndexSource.regions[id];
            if (!terrainPreviewResources) continue;
            const bytes = Buffer.from(JSON.stringify({version: 1, region: id, resources: terrainPreviewResources}));
            const digest = hash(bytes);
            const resourcePath = 'content/raw/' + digest + '/asset.json';
            previewDocuments.set(resourcePath, bytes);
            worldIndexSource.regions[id] = {...entry,
                terrainPreviewResourcesRef: {path: resourcePath, hash: digest, decodedHash: digest, bytes: bytes.length}};
        }
        function recordWorldFile(row) {
            const key = target.prefix + '/' + row.path, file = 'payload/' + row.path;
            objects.set(key, {key, relativeKey: row.path, file, phase: 'assets', sha256: row.sha256, bytes: row.bytes,
                mediaType: row.contentType, ...(row.contentEncoding ? {contentEncoding: row.contentEncoding} : {}),
                decodedSha256: row.decodedSha256, decodedBytes: row.decodedBytes, cacheControl: 'public, max-age=31536000, immutable'});
            contentResources[row.path.slice('world/'.length)] = {a: row.decodedSha256, b: row.decodedBytes, c: row.contentType};
            sourceFiles++;
        }
        // Copy and rehash bounded batches. Drain all writes before returning
        // an error, and record results in inventory order for stable catalog bytes.
        const rows = sources.world.objects;
        for (let start = 0; start < rows.length; start += 8) {
            const batch = rows.slice(start, start + 8);
            const copies = await Promise.allSettled(batch.map(async row => {
                if (!row.path.startsWith('world/content/')) return;
                const actual = await fs.realpath(path.join(root, portablePath(row.path)));
                if (!inside(root, actual)) throw Error('World source escapes generated assets');
                const file = path.join(directory, 'payload', row.path);
                await fs.mkdir(path.dirname(file), {recursive: true});
                await fs.copyFile(actual, file, fs.constants.COPYFILE_EXCL);
                const copied = await fileHash(file);
                if (copied.sha256 !== row.sha256 || copied.bytes !== row.bytes) throw Error('World resource changed after inventory: ' + row.path);
            }));
            const failure = copies.find(copy => copy.status === 'rejected');
            if (failure) throw failure.reason;
            for (const row of batch) {
                if (row.path.startsWith('world/content/')) recordWorldFile(row);
                else if (!privateFiles[row.path]) {
                    const source = row.path === 'world/index.json'
                        ? previewDocuments.size ? Buffer.from(JSON.stringify(worldIndexSource)) : indexBytes : row.path;
                    await privateResource(row.path, source, row.contentType);
                }
            }
            onProgress({phase: 'world', completed: Math.min(start + batch.length, rows.length), total: rows.length});
        }
        for (const [resourcePath, bytes] of previewDocuments) {
            const relative = 'world/' + resourcePath;
            if (objects.has(target.prefix + '/' + relative)) continue;
            const file = path.join(directory, 'payload', relative);
            await fs.mkdir(path.dirname(file), {recursive: true});
            await fs.writeFile(file, bytes, {flag: 'wx'});
            const digest = hash(bytes);
            recordWorldFile({path: relative, sha256: digest, bytes: bytes.length, decodedSha256: digest,
                decodedBytes: bytes.length, contentType: 'application/json'});
        }
        const worldIndex = catalog.sharedResources.find(row => row.path === privateFiles['world/index.json']);
        if (!worldIndex) throw Error('World index was not prepared');
        const offlineInventoryResourcePath = 'shared/world/offline-inventory.json';
        await shared('world.offline-inventory', offlineInventoryResourcePath,
            Buffer.from(JSON.stringify({version: 1, contentResources})), 'application/json');
        catalog.data = {...catalog.data, world: {indexResourcePath: worldIndex.path,
            contentRoot: target.prefix + '/world/', offlineInventoryResourcePath, regionIds}};
    }
    if (sources.modelDelivery && modelDeliveryInputs.length) {
        const pending = new Map(), deliveries = new Map();
        const modelDeliveryV1 = await prepareModelDelivery({models:modelDeliveryInputs,readModel:readSource,
            temporaryDirectory:path.join(directory,'.model-geometry'), basisEncode,
            async store(bytes,mediaType,dependencies = []) {
                const key = objectPath(receipt(bytes),mediaType);
                if (!pending.has(key)) pending.set(key,(async()=>{
                    const {sourcePath,...pinned} = await snapshot(key,bytes,mediaType);
                    const resourcePath = sourcePath ?? key;
                    const row = {path:resourcePath,...pinned,mediaType,dependencies};
                    const prior = deliveries.get(resourcePath);
                    if (prior && JSON.stringify(prior) !== JSON.stringify(row)) throw Error('Conflicting split model declaration');
                    deliveries.set(resourcePath,row);
                    // Dependency paths are replaced with SDK resource IDs after every receipt is known.
                    return {id:resourcePath,path:resourcePath};
                })());
                return pending.get(key);
            },
        });
        const ids = new Map(catalog.sharedResources.map(({path,id})=>[path,id]));
        const rows = [...deliveries.values()].sort((a,b) => a.path.localeCompare(b.path,'en'));
        for (const row of rows) if (!ids.has(row.path)) ids.set(row.path,'d.' + ids.size.toString(36));
        const existingPaths = new Set(catalog.sharedResources.map(({path})=>path));
        for (const {dependencies,...row} of rows) {
            if (existingPaths.has(row.path)) {
                if (dependencies.length) throw Error('Split plan conflicts with a private catalog resource');
                continue;
            }
            catalog.sharedResources.push({...row,id:ids.get(row.path),
                ...(dependencies.length ? {dependencies:dependencies.map(name=>{
                    if (!ids.has(name)) throw Error('Undeclared split model dependency');
                    return ids.get(name);
                })} : {}),
            });
        }
        catalog.data = {...catalog.data,modelDeliveryV1};
    }
    catalog.data = {...catalog.data, privateFiles: Object.fromEntries(Object.entries(privateFiles).sort(([a], [b]) => a.localeCompare(b, 'en')))};
    const normalized = parseNixieProductCatalogV1(JSON.parse(JSON.stringify(encodeFoxholeCatalogKeys(catalog))));
    const decoded = Buffer.from(JSON.stringify(normalized));
    const documentReceipt = await snapshot('catalog.v1.json', decoded, 'application/json', 'indexes');
    const document = {url: new URL(objectPath(documentReceipt, 'application/json'), target.publicBaseUrl).href, ...documentReceipt};
    const catalogFile = path.join(directory, 'catalog.v1.json');
    await fs.writeFile(catalogFile, decoded, {flag: 'wx'});
    // Only the full extraction checkout has the raw Unreal paths and decoded icons.
    // Keep the candidate index beside its pin, outside both the upload and the live editor.
    const repo = path.resolve(import.meta.dirname, '../../..');
    if (sources.browserImageSources.length && sources.buildInputs?.includes('manifest.v1.json')
        && !path.relative(path.join(repo, 'packages/extensions/foxhole/public/foxhole/assets'), root)) {
        await promisify(execFile)(process.execPath, [
            path.join(import.meta.dirname, 'icon-mod-index.mjs'), repo, catalogFile, path.join(directory, 'index.generated.json'),
        ], {windowsHide: true});
    }
    const completion = Buffer.from(JSON.stringify({schemaVersion: 1, format: 'foxwatch-product-catalog-release-v1', catalog: document, buildInputs}));
    const completionReceipt = await snapshot('completion.json', completion, 'application/json', 'release');
    const release = {url: new URL(objectPath(completionReceipt, 'application/json'), target.publicBaseUrl).href, ...completionReceipt};
    const rows = [...objects.values()].sort((a,b) => a.key.localeCompare(b.key,'en'));
    const body = {schemaVersion: 1, target, ...(sourceDigest ? {sourceDigest} : {}), ...(existing.proof ? {reuseInventory:existing.proof} : {}), inventorySha256: document.sha256, release, objects: rows,
        summary: {sourceFiles: sourceFiles - 2, objects: rows.length, bytes: rows.reduce((sum,row) => sum + row.bytes, 0), packs: 1}};
    await fs.writeFile(path.join(directory, 'plan.json'), JSON.stringify({...body, planSha256: hash(Buffer.from(JSON.stringify(body)))}, null, 2) + '\n', {flag: 'wx'});
    const pin = {schemaVersion: 1, baseUrl: target.publicBaseUrl, catalog: document, completion: release};
    await fs.writeFile(path.join(directory, 'extension-pin.json'), JSON.stringify(pin, null, 2) + '\n', {flag: 'wx'});
    return {directory, planPath: path.join(directory, 'plan.json'), pin, products: normalized.products.length,
        resources: resolveNixieProductCatalogResourcesV1(normalized).assets.length, catalogBytes: decoded.length, omittedOptionalIcons: sources.omittedOptionalIcons ?? []};
}
