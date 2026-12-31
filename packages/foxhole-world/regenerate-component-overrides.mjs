// Generate an incremental overlay. All untouched hashes refer to the original
// compact world store. Never change the input index or its immutable assets.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { brotliCompressSync, brotliDecompressSync, constants } from 'node:zlib';
import { regionIdForKey } from './runtime/region-id.mjs';
import { bakeComponentOverrides } from './authoring/component-overrides.mjs';

const [source, scan, target, mode] = process.argv.slice(2);
if (!target || path.resolve(source) === path.resolve(target))
    throw Error('Expected original world directory, component scan and separate output directory');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const read = (root, ref) => {
    const bytes = fs.readFileSync(path.join(root, ref.path));
    if (bytes.length !== ref.bytes || digest(bytes) !== ref.hash) throw Error(ref.path);
    const raw = ref.encoding === 'br' ? brotliDecompressSync(bytes) : bytes;
    if (ref.decodedHash && digest(raw) !== ref.decodedHash) throw Error(ref.path);
    return JSON.parse(raw);
};
function store(data) {
    const raw = Buffer.from(JSON.stringify(data));
    const bytes = brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } });
    const hash = digest(bytes);
    const ref = { path: 'content/br/' + hash + '/asset.json', hash, bytes: bytes.length, encoding: 'br', decodedHash: digest(raw) };
    const file = path.join(target, ref.path);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, bytes);
    read(target, ref);
    return ref;
}
const scans = new Map();
for (const file of fs.readdirSync(scan).filter(f => f.endsWith('.json'))) {
    const id = regionIdForKey(file.slice(0,-5));
    if (scans.has(id)) throw Error('Duplicate scan for ' + id);
    scans.set(id, path.join(scan,file));
}
const index = JSON.parse(fs.readFileSync(path.join(source,'index.json')));
const report = {};
fs.mkdirSync(target, { recursive: true });
for (const [id, region] of Object.entries(index.regions)) {
    if (mode === '--grass' && !scans.has(id)) continue;
    if (!scans.has(id)) throw Error('Missing scan for ' + id);
    const manifest = read(source, region.manifest);
    const entry = manifest.resources[id + '/world.json'];
    if (!entry) throw Error('Missing world for ' + id);
    const world = read(source, entry.resource);
    const input = JSON.parse(fs.readFileSync(scans.get(id)));
    const counts = mode === '--grass' ? addGroundCover(world, input) : bakeComponentOverrides(world, input);
    report[id] = counts;
    console.log(id, Object.keys(counts).length);
    if (mode !== '--grass' && !Object.values(counts).some(c => c.moved || c.hidden)) continue;
    // Keep the native scan outside the served assets. The prepared blob digest
    // ties it to precisely the source placements used by this compact export.
    if (mode !== '--grass' && /^[a-f0-9]{64}$/.test(entry.blob)) {
        const folder = path.join(target, 'component-overrides');
        fs.mkdirSync(folder, {recursive: true});
        fs.writeFileSync(path.join(folder, entry.blob + '.json'), JSON.stringify(input));
    }
    const slot = manifest.physicalResources.findIndex(r => r.path === entry.resource.path);
    if (slot < 0) throw Error('Incomplete manifest for ' + id);
    manifest.physicalResources[slot] = entry.resource = store(world);
    region.manifest = store(manifest);
    region.downloadBytes = manifest.physicalResources.reduce((n,r) => n + r.bytes, region.manifest.bytes);
}
fs.writeFileSync(path.join(target,'changes.json'), JSON.stringify(report,null,2));
fs.writeFileSync(path.join(target,'index.json'), JSON.stringify(index));


// Supply a directory of <region>.json exports from Importer grass-data.
// Keep native grass blades separate from the existing shrub/rock/flower pass.
function addGroundCover(world, {layers, cells, meshes, textures}) {
    const varieties = {}, assets = {}, atlas = {};
    for (const [name, entries] of Object.entries(layers)) {
        if (!name.startsWith('GrassLayerBlades')) continue;
        for (const v of entries) {
            const path = v.GrassMesh?.ObjectPath?.split('.')[0];
            if (!path || !path.split('/').pop().startsWith('Grass')) continue;
            const asset = meshes[path];
            if (!asset || !textures[asset.texture]) throw Error('Missing native grass asset ' + path);
            assets[path] = asset;
            atlas[asset.texture] = textures[asset.texture];
            (varieties[name] ??= []).push({path, density:v.GrassDensity.Value, scale:v.ScaleX,
                rotate:v.RandomRotation, end:v.EndCullDistance.Value/100});
        }
    }
    const masks = cells.filter(cell => varieties[cell.layer]);
    if (!masks.length) throw Error('No usable grass weights');
    world.landscapeGrass = {varieties, cells:masks, assets, atlas};
    return {cells:masks.length, assets:Object.keys(assets).length};
}
