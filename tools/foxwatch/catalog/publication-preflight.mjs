import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import {foxholeFootprintMatchesVolume} from '../../../extensions/foxhole-planner/src/scene-v2-footprints.ts';
import {isFoxholeSceneV2ModelAllowed} from '../../../extensions/foxhole-planner/src/scene-v2-models.ts';
import spatialSettings from '../asset-overrides/spatial-models.json' with {type: 'json'};
import {hash, portablePath} from '../scripts/asset-pack-publication.mjs';
import {mapWithConcurrency} from '../scripts/publish-concurrency.mjs';
import {createSpatialBasisEncoder} from '../scripts/spatial-basis-textures.mjs';

function contains(root, file) {
    const relative = path.relative(root, file);
    return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep);
}

async function checkDestination(root, output, world) {
    const directory = path.resolve(output);
    let parent = path.dirname(directory);
    while (true) {
        try {
            const actual = await fs.realpath(parent);
            const resolved = path.join(actual, path.relative(parent, directory));
            if (contains(root, resolved) || contains(resolved, root)) throw Error('Catalog snapshot must be outside generated input assets');
            break;
        } catch (error) {
            if (error.code !== 'ENOENT' || path.dirname(parent) === parent) throw error;
            parent = path.dirname(parent);
        }
    }
    if (await fs.lstat(directory).catch(error => {if (error.code !== 'ENOENT') throw error;})) {
        throw Error('Catalog snapshot output already exists: ' + directory);
    }
    await fs.access(parent, fs.constants.W_OK);
    const {bavail, bsize} = await fs.statfs(parent);
    const available = bavail * bsize;
    // World content is copied verbatim. Other resources can be deduplicated or recompressed.
    const required = (world?.objects ?? []).reduce((sum, row) => row.path.startsWith('world/content/') ? sum + row.bytes : sum, 0);
    if (available < required) throw Error('Insufficient space for world content: need ' + required + ' bytes, available ' + available);
    return available;
}

/** Run before readCatalogSources, which performs a full world inventory. */
export async function preflightEncoder(config) {
    const profile = spatialSettings.gpuTextureProfile;
    if (!profile) return;
    const manifest = JSON.parse(await fs.readFile(path.join(config.assetsRoot, 'models/manifest.v1.json'), 'utf8'));
    if (!Object.keys(manifest.assets).some(isFoxholeSceneV2ModelAllowed)
        && !Object.values(manifest.resources ?? {}).some(model => isFoxholeSceneV2ModelAllowed(model.assetId))) return;
    const binary = config.ktxEncoder ?? (process.env.FOXWATCH_KTX_ENCODER || 'ktx');
    try {
        const encoder = await createSpatialBasisEncoder(binary, {profile});
        // A successful --version alone does not establish support for create and validate.
        const tile = await sharp({create: {width: 4, height: 4, channels: 3, background: '#358291'}}).webp().toBuffer();
        const encoded = await encoder.encode(tile, {role: 'color', mipmaps: true});
        if (!encoded?.bytes.length) throw Error('Empty KTX2 probe');
        return encoder.settings.encoder;
    } catch (error) {
        throw Object.assign(Error('Khronos KTX CLI preflight failed for ' + binary
            + '. Check ktxEncoder or FOXWATCH_KTX_ENCODER. ' + error.message, {cause: error}), {code: error.code});
    }
}

// Cheap regressions from the Planner suite that previously surfaced only
// after a complete world build. Test the actual projection, not compact keys.
export function checkPlannerMetadata(assets) {
    const failures = [];
    let dedicated = 0;
    for (const [id, asset] of Object.entries(assets)) {
        for (const [index, polygon] of (asset.footprintPolygons ?? []).entries()) {
            if (polygon.source !== 'dedicated') continue;
            dedicated++;
            const volume = asset.structureVolumes?.find(v => v.category === 'footprint' && v.footprintIndex === index);
            if (!(volume?.height > 0) || !foxholeFootprintMatchesVolume(polygon, volume)) {
                failures.push(id + ' has no matching volume for dedicated footprint ' + index);
            }
        }
    }
    if (!dedicated) failures.push('missing dedicated footprint sources');
    if (!Object.values(assets).some(asset => asset.obstructionOverrideHalfExtentsCm)) {
        failures.push('missing obstruction overrides');
    }
    const fieldCodes = new Set(Object.values(assets).map(asset => asset.codeName).filter(Boolean));
    const harvesters = Object.entries(assets).filter(([, asset]) => asset.requiredResourceFieldCodeName);
    if (!harvesters.length) failures.push('no harvesters with a required field');
    for (const [id, asset] of harvesters) {
        if (!fieldCodes.has(asset.requiredResourceFieldCodeName)) failures.push(id + ' references an absent resource field');
    }
    for (const id of ['emplacedaac', 'emplacedaaw']) {
        const ranges = assets[id]?.ranges ?? [];
        const mount = ranges.find(row => row.firingVolume);
        const aa = ranges.find(row => row.codeName?.endsWith(':AntiAircraftMode'));
        if (!assets[id]?.isEmplacedWeapon || !mount?.max || !(aa?.max > mount.max)) failures.push(id + ' needs both firing modes');
    }
    for (const id of ['trenchempt1', 'trenchempt2', 'trenchempt3']) {
        const sockets = assets[id]?.buildSockets ?? [];
        if (!['Front', 'Left', 'Back', 'Right'].every(side => sockets.some(socket => socket.name.endsWith(':' + side + 'Socket')))) {
            failures.push(id + ' missing emplacement sockets');
        }
    }
    for (const id of ['fortflamet2', 'fortflamet3']) {
        const sockets = assets[id]?.buildSockets ?? [];
        if (!sockets.some(socket => socket.name.startsWith('PipeInput')) || sockets.some(socket => socket.name.endsWith('RightFortSocket'))) {
            failures.push(id + ' needs a pipe inlet without a shared wall socket');
        }
    }
    if (failures.length) throw Error('Refresh FoxWatch manifest.v1.json before preparing Planner. ' + failures.join(', '));
}

export async function preflightPublication(config) {
    const encoder = await preflightEncoder(config);
    if (config.target.prefix === 'foxhole-planner') {
        const {createFoxholeSceneV2AssetMetadata} = await import('./product-metadata.ts');
        const manifest = JSON.parse(await fs.readFile(path.join(config.assetsRoot, 'manifest.v1.json'), 'utf8'));
        checkPlannerMetadata(createFoxholeSceneV2AssetMetadata(manifest).assets);
    }
    return encoder;
}

/** Check local prerequisites before starting a potentially long remote inventory. */
export async function preflightCatalog({config, sources, output}) {
    const root = await fs.realpath(config.assetsRoot);
    const availableBytes = await checkDestination(root, output, sources.world);
    async function read(name) {
        const file = await fs.realpath(path.join(root, portablePath(name)));
        if (!contains(root, file)) throw Error('Catalog source escapes generated assets: ' + name);
        if ((await fs.stat(file)).size > 32 * 1024 ** 2) throw Error('Catalog media exceeds the render budget: ' + name);
        return fs.readFile(file);
    }

    const buildInputs = {};
    let manifest;
    for (const name of sources.buildInputs ?? []) {
        const normalized = sources.buildInputContents?.[name];
        const bytes = normalized === undefined ? await read(name) : Buffer.from(normalized);
        buildInputs[name] = {sha256: hash(bytes), byteLength: bytes.length};
        if (name === 'models/manifest.v1.json') manifest = JSON.parse(bytes);
    }
    await mapWithConcurrency(sources.models, 4, async model => {
        const entry = model.sharedPart ? manifest?.sharedParts?.[model.id]
            : model.assetId === model.id ? manifest?.assets?.[model.id] : manifest?.resources?.[model.id];
        const bytes = await read(model.path);
        if (entry?.path !== model.path || entry.bytes !== bytes.length || entry.sha256 !== hash(bytes)) {
            throw Error('Generated model differs from models/manifest.v1.json: ' + model.path);
        }
    });
    return {buildInputs, modelCount: sources.models.length, availableBytes};
}
