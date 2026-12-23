import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createSpatialBasisEncoder, packSpatialGlb, spatialTextureMaterialRoles } from '../scripts/spatial-basis-textures.mjs';
import { omitDuplicateTrenchFloor } from '../scripts/trench-floor.mjs';
import { fitEmplacementWire } from '../scripts/emplacement-wire.mjs';
import { planSharedGeometry } from './model-delivery-geometry.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const rasterTypes = new Set(['image/webp', 'image/png', 'image/jpeg']);
const basisIdentifier = Buffer.from([171,75,84,88,32,50,48,187,13,10,26,10]);
const to4 = value => Math.ceil(value / 4) * 4;
const maxModelBytes = 32 * 1024 * 1024;

function readGlb(original) {
    if (original.length < 28 || original.length > maxModelBytes || original.readUInt32LE(0) !== 0x46546c67
        || original.readUInt32LE(4) !== 2 || original.readUInt32LE(8) !== original.length
        || original.readUInt32LE(16) !== 0x4e4f534a) throw Error('Expected a bounded GLB v2 model');
    const end = 20 + original.readUInt32LE(12);
    if (end % 4 || end + 8 > original.length || original.readUInt32LE(end + 4) !== 0x004e4942
        || original.readUInt32LE(end) !== original.length - end - 8) throw Error('Invalid GLB binary chunk');
    return { doc: JSON.parse(original.subarray(20, end)), bin: original.subarray(end + 8) };
}

function boundedSlice(view, bin) {
    const begin = view?.byteOffset ?? 0, size = view?.byteLength;
    if (view?.buffer !== 0 || !Number.isSafeInteger(begin) || !Number.isSafeInteger(size)
        || begin < 0 || size < 1 || begin + size > bin.length) throw Error('GLB image is outside its embedded buffer');
    return bin.subarray(begin, begin + size);
}

function geometryShell(doc, bin) {
    const views = doc.bufferViews ?? [];
    const imageViews = new Set((doc.images ?? []).map(image => image.bufferView));
    const ranges = [...imageViews].map(index => {
        const view = views[index];
        boundedSlice(view, bin);
        const start = view.byteOffset ?? 0;
        const size = to4(view.byteLength);
        if (start % 4 || start + size > bin.length) throw Error('GLB image is misaligned');
        return { start, end: start + size };
    }).sort((a,b) => a.start - b.start);
    const kept = [];
    let cursor = 0;
    for (const range of ranges) {
        if (range.start < cursor) throw Error('Overlapping GLB images');
        kept.push(bin.subarray(cursor, range.start));
        cursor = range.end;
    }
    kept.push(bin.subarray(cursor));
    const reduced = Buffer.concat(kept);
    const offsetAfterRemoval = (start, size) => {
        let result = start;
        for (const range of ranges) {
            if (range.end <= start) result -= range.end - range.start;
            else if (range.start < start + size) throw Error('GLB image overlaps geometry');
            else break;
        }
        return result;
    };
    const usedByAccessors = new Set((doc.accessors ?? []).flatMap(accessor => [
        accessor.bufferView, accessor.sparse?.indices?.bufferView, accessor.sparse?.values?.bufferView,
    ]));
    const spans = [];
    for (const [index, view] of views.entries()) {
        if (imageViews.has(index)) {
            if (usedByAccessors.has(index)) throw Error('GLB image view is used by an accessor');
            // Keep indices stable for all other references rather than rewriting extensions.
            views[index] = { buffer: 0, byteOffset: 0, byteLength: 1 };
            continue;
        }
        const meshopt = view.extensions?.EXT_meshopt_compression;
        for (const range of [view, meshopt]) {
            if (range?.buffer !== 0) continue;
            const start = range.byteOffset ?? 0;
            range.byteOffset = offsetAfterRemoval(start, range.byteLength);
            if (!bin.subarray(start, start + range.byteLength).equals(
                reduced.subarray(range.byteOffset, range.byteOffset + range.byteLength),
            )) throw Error('GLB geometry view changed during texture separation');
            spans.push({ offset: range.byteOffset, byteLength: range.byteLength });
        }
    }
    doc.images = (doc.images ?? []).map((image,index) => {
        const { bufferView, mimeType, ...metadata } = image;
        // These are logical slots, never fetched as URLs. A texture edit preserves the GLB identity.
        return { ...metadata, uri: 'textures/' + index };
    });
    // The plan owns GPU bindings. The shell only describes the corresponding raster slots.
    const basisExtension = 'KHR_texture_basisu';
    for (const texture of doc.textures ?? []) {
        if (!texture.extensions?.[basisExtension]) continue;
        delete texture.extensions[basisExtension];
        if (!Object.keys(texture.extensions).length) delete texture.extensions;
    }
    for (const field of ['extensionsUsed', 'extensionsRequired']) {
        if (doc[field]?.includes(basisExtension)) {
            doc[field] = doc[field].filter(extension => extension !== basisExtension);
            if (!doc[field].length) delete doc[field];
        }
    }
    doc.buffers[0].byteLength = reduced.length;
    const bytes = packSpatialGlb(doc, reduced);
    const binaryOffset = 28 + bytes.readUInt32LE(12);
    for (const span of spans) span.offset += binaryOffset;
    return { bytes, spans };
}

function opaqueBasis(bytes) {
    if (bytes.length < 80 || !bytes.subarray(0,12).equals(basisIdentifier)) return false;
    const dfd = bytes.readUInt32LE(48);
    return dfd + 44 <= bytes.length && bytes.readUInt16LE(dfd + 10) === 40 && !(bytes[dfd + 31] & 15);
}

export async function createModelTextureEncoder(profile, binary, cacheRoot) {
    const encoder = await createSpatialBasisEncoder(binary, {profile}).catch(error => {
        if (error.code !== 'ENOENT') throw error;
        throw Object.assign(new Error('Khronos KTX CLI not found. Set ktxEncoder in the FoxWatch publication config or set FOXWATCH_KTX_ENCODER to its executable path.', {cause: error}), {code: error.code});
    });
    const pending = new Map();
    if (cacheRoot) await fs.mkdir(cacheRoot, {recursive:true});
    // Bound encoders even when the first catalog model references many textures.
    let active = 0;
    const waiting = [];
    const schedule = () => {
        while (active < 6 && waiting.length) {
            active++;
            const { job, resolve, reject } = waiting.shift();
            job().then(resolve,reject).finally(() => { active--; schedule(); });
        }
    };
    return (raster, role, mipmaps) => {
        const digest = hash(JSON.stringify([hash(raster),role,mipmaps,encoder.settings]));
        if (!pending.has(digest)) pending.set(digest,new Promise((resolve,reject) => {
            waiting.push({resolve,reject,async job() {
                const name = cacheRoot && path.join(cacheRoot,digest + '.ktx2');
                if (name) {
                    const cached = await fs.readFile(name).catch(error => {
                        if (error.code !== 'ENOENT') throw error;
                    });
                    if (cached) {
                        if (!cached.length) return undefined;
                        if (!opaqueBasis(cached)) throw Error('Invalid cached catalog KTX2: ' + name);
                        return cached;
                    }
                }
                const result = await encoder.encode(raster,{role,mipmaps});
                const valid = result?.bytes && opaqueBasis(result.bytes) ? result.bytes : undefined;
                if (name) {
                    const temporary = name + '.' + randomUUID() + '.tmp';
                    await fs.writeFile(temporary,valid ?? Buffer.alloc(0),{flag:'wx'});
                    try { await fs.rename(temporary,name); }
                    finally { await fs.unlink(temporary).catch(error => {if(error.code!=='ENOENT')throw error;}); }
                }
                return valid;
            }});
            schedule();
        }));
        return pending.get(digest);
    };
}

/** Pin optional replacement plans alongside unchanged, self-contained legacy GLBs. */
export async function prepareModelDelivery({models, readModel, store, temporaryDirectory, basisEncode}) {
    const modelsByPath = {};
    const geometries = new Map();
    const prepared = [];
    const scratchFiles = new Set();
    await fs.mkdir(temporaryDirectory);
    try {
        for (const model of models) {
            const { doc, bin } = readGlb(await readModel(model.path));
            fitEmplacementWire(doc);
            omitDuplicateTrenchFloor(doc);
            const roles = spatialTextureMaterialRoles(doc);
            const textures = await Promise.all((doc.textures ?? []).map(async (texture,index) => {
                const rasterIndex = texture.extensions?.EXT_texture_webp?.source ?? texture.source;
                const raster = doc.images?.[rasterIndex];
                if (raster?.uri || !rasterTypes.has(raster?.mimeType)) throw Error('Unsupported catalog raster texture');
                const bytes = boundedSlice(doc.bufferViews?.[raster.bufferView],bin);
                const rasterRef = await store(bytes,raster.mimeType);
                const role = roles.get(index);
                const basisIndex = texture.extensions?.KHR_texture_basisu?.source;
                const baked = basisIndex === undefined ? undefined : doc.images?.[basisIndex];
                const minFilter = doc.samplers?.[texture.sampler]?.minFilter;
                const mipmaps = minFilter !== 9728 && minFilter !== 9729;
                let gpuBytes;
                if (baked?.mimeType === 'image/ktx2') {
                    const data = boundedSlice(doc.bufferViews?.[baked.bufferView],bin);
                    if (opaqueBasis(data)) gpuBytes = data;
                } else if (basisEncode && raster.mimeType === 'image/webp' && role?.size === 1 && !role.has('unknown')) {
                    gpuBytes = await basisEncode(bytes,[...role][0],mipmaps);
                }
                return {rasterRef,gpuRef:gpuBytes && await store(gpuBytes,'image/ktx2'),mimeType:raster.mimeType};
            }));
            const shell = geometryShell(doc,bin);
            const key = hash(shell.bytes);
            if (!geometries.has(key)) {
                const file = path.join(temporaryDirectory,key+'.glb');
                await fs.writeFile(file,shell.bytes,{flag:'wx'});
                scratchFiles.add(file);
                geometries.set(key,{ file, spans:shell.spans, bytes:shell.bytes.length });
            }
            prepared.push({legacyPath:model.legacyPath,geometryKey:key,textures});
        }
        const readGeometry = key => fs.readFile(geometries.get(key).file);
        const packing = await planSharedGeometry(geometries,readGeometry);
        const geometryRefs = new Map();
        const chunkRefs = new Map();
        for (const item of prepared) {
            if (!geometryRefs.has(item.geometryKey)) {
                const bytes = await readGeometry(item.geometryKey);
                const patches = packing.patches.get(item.geometryKey) ?? [];
                const refs = [];
                for (const patch of patches) {
                    if (!chunkRefs.has(patch.pack)) chunkRefs.set(patch.pack,await store(patch.pack,'application/octet-stream'));
                    const source = chunkRefs.get(patch.pack);
                    refs.push({ source, offset: patch.offset, byteLength: patch.byteLength, sourceOffset: patch.sourceOffset });
                    bytes.fill(0,patch.offset,patch.offset+patch.byteLength);
                }
                geometryRefs.set(item.geometryKey,{ geometry:await store(bytes,'model/gltf-binary'), refs });
            }
            const { geometry, refs } = geometryRefs.get(item.geometryKey);
            const textures = item.textures.map(({rasterRef,gpuRef,mimeType}) => ({
                raster:rasterRef.path,...(gpuRef?{gpu:gpuRef.path}:{}),mimeType,
            }));
            const geometryPatches = refs.map(({source,...patch}) => ({...patch,source:source.path}));
            const plan = { version:1,geometry:geometry.path,textures,...(geometryPatches.length?{geometryPatches}:{}) };
            const dependencies = [...new Set([geometry.id,...refs.map(({source})=>source.id),...item.textures.flatMap(({rasterRef,gpuRef}) =>
                gpuRef ? [rasterRef.id,gpuRef.id] : [rasterRef.id])])].sort();
            const receipt = await store(Buffer.from(JSON.stringify(plan)),'application/json',dependencies);
            modelsByPath[item.legacyPath] = receipt.path;
        }
        return {version:1,models:modelsByPath};
    } finally {
        await Promise.all([...scratchFiles].map(file => fs.unlink(file)));
        await fs.rmdir(temporaryDirectory);
    }
}
