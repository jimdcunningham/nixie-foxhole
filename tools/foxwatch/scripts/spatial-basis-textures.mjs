import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';

const run = promisify(execFile);
const basisExtension = 'KHR_texture_basisu';
const colorSlots = new Set(['baseColorTexture', 'emissiveTexture', 'diffuseTexture', 'sheenColorTexture',
    'specularColorTexture']);
const dataSlots = new Set(['normalTexture', 'occlusionTexture', 'metallicRoughnessTexture', 'clearcoatTexture',
    'clearcoatRoughnessTexture', 'clearcoatNormalTexture', 'sheenRoughnessTexture', 'specularTexture',
    'transmissionTexture', 'thicknessTexture', 'iridescenceTexture', 'iridescenceThicknessTexture', 'anisotropyTexture']);
const supportedMaterialExtensions = new Set(['KHR_materials_pbrSpecularGlossiness', 'KHR_materials_clearcoat',
    'KHR_materials_sheen', 'KHR_materials_specular', 'KHR_materials_transmission', 'KHR_materials_volume',
    'KHR_materials_iridescence', 'KHR_materials_anisotropy']);
const maxGlbBytes = 32 * 1024 * 1024;
const encodeProfiles = new Map([
    ['uastc', { codec: 'uastc', quality: 2, zstd: 12 }],
    ['color-etc1s', { codec: 'basis-lz', quality: 255, compressionLevel: 2, colorOnly: true }],
]);

export function spatialTextureMaterialRoles(document) {
    const roles = new Map();
    const visit = (value, known = true) => {
        if (!value || typeof value !== 'object') return;
        for (const [key, child] of Object.entries(value)) {
            if (key === 'extensions' && child && typeof child === 'object') {
                for (const [extension, body] of Object.entries(child)) {
                    visit(body, known && supportedMaterialExtensions.has(extension));
                }
            } else if (/texture$/i.test(key) && Number.isInteger(child?.index)) {
                const assigned = roles.get(child.index) ?? new Set();
                assigned.add(known && colorSlots.has(key) ? 'color' : known && dataSlots.has(key) ? 'data' : 'unknown');
                roles.set(child.index, assigned);
            } else {
                visit(child, known && key !== 'extras');
            }
        }
    };
    for (const material of document.materials ?? []) visit(material);
    return roles;
}

/** Add optional Basis sources after the existing primary BIN, leaving WebP and geometry byte-for-byte intact. */
export async function appendSpatialBasisTextures(document, binary, encode) {
    const roles = spatialTextureMaterialRoles(document);
    const sources = new Map();
    const images = document.images ?? [], views = document.bufferViews ?? [];
    const chunks = [binary];
    let length = binary.length;
    const variants = [];
    for (const [index, texture] of (document.textures ?? []).entries()) {
        const usage = roles.get(index);
        const role = usage?.size === 1 ? [...usage][0] : undefined;
        if (!role || role === 'unknown' || texture.extensions?.[basisExtension]) continue;
        const fallback = texture.extensions?.EXT_texture_webp?.source;
        const image = images[fallback];
        const view = views[image?.bufferView];
        if (image?.mimeType !== 'image/webp' || image.uri || view?.buffer !== 0) continue;
        const sampler = document.samplers?.[texture.sampler];
        const mipmaps = ![9728, 9729].includes(sampler?.minFilter);
        const key = JSON.stringify([fallback, role, mipmaps]);
        let source = sources.get(key);
        if (source === undefined) {
            const from = view.byteOffset ?? 0;
            if (!Number.isSafeInteger(from) || !Number.isSafeInteger(view.byteLength)
                || from < 0 || view.byteLength < 1 || from + view.byteLength > binary.length) {
                throw new Error('The WebP fallback has an invalid embedded range.');
            }
            const original = binary.subarray(from, from + view.byteLength);
            const encoded = await encode(original, { role, mipmaps });
            if (!encoded) {
                sources.set(key, null);
                continue;
            }
            const padding = (4 - length % 4) % 4;
            if (length + padding + encoded.bytes.length + Buffer.byteLength(JSON.stringify(document)) + 1024 > maxGlbBytes) {
                sources.set(key, null);
                continue;
            }
            chunks.push(Buffer.alloc(padding), encoded.bytes);
            length += padding;
            source = images.length;
            sources.set(key, source);
            images.push({ mimeType: 'image/ktx2', bufferView: views.length });
            views.push({ buffer: 0, byteOffset: length, byteLength: encoded.bytes.length });
            length += encoded.bytes.length;
            variants.push({ fallback, source, role, mipmaps, webpBytes: original.length, ktxBytes: encoded.bytes.length,
                width: encoded.width, height: encoded.height, metrics: encoded.metrics });
        }
        if (source !== null) {
            texture.extensions[basisExtension] = { source };
        }
    }
    if (!variants.length) return { binary, variants };
    document.extensionsUsed = [...new Set([...(document.extensionsUsed ?? []), basisExtension])];
    const padding = Buffer.alloc((4 - length % 4) % 4);
    chunks.push(padding);
    document.buffers[0].byteLength = length + padding.length;
    return { binary: Buffer.concat(chunks), variants };
}

export async function createSpatialBasisEncoder(command, { diagnostics = false, profile = 'uastc' } = {}) {
    const config = encodeProfiles.get(profile);
    if (!config) throw new Error('Texture profile must be uastc or color-etc1s.');
    const { stdout } = await run(command, ['--version'], { windowsHide: true });
    const settings = { encoder: stdout.trim(), profile, ...config, sharp: sharp.versions };
    const encodingOptions = config.colorOnly
        ? ['--qlevel', String(config.quality), '--clevel', String(config.compressionLevel)]
        : ['--uastc-quality', String(config.quality), '--zstd', String(config.zstd)];
    const encode = async (webp, { role, mipmaps }) => {
        const color = role === 'color';
        if (config.colorOnly && !color) return null;
        const { width, height } = await sharp(webp).metadata();
        if (!width || !height || width % 4 || height % 4) return null;
        const directory = await mkdtemp(join(tmpdir(), 'foxwatch-ktx-'));
        const png = join(directory, 'input.png'), ktx = join(directory, 'encoded.ktx2');
        try {
            await sharp(webp).png().toFile(png);
            const { stdout } = await run(command, ['create',
                '--format', color ? 'R8G8B8A8_SRGB' : 'R8G8B8A8_UNORM',
                '--assign-tf', color ? 'srgb' : 'linear', '--assign-primaries', color ? 'bt709' : 'none',
                '--assign-texcoord-origin', 'top-left', '--encode', config.codec, ...encodingOptions,
                '--threads', '1', ...(mipmaps ? ['--generate-mipmap'] : []),
                ...(diagnostics ? ['--compare-psnr', '--compare-ssim'] : []), png, ktx], { windowsHide: true });
            await run(command, ['validate', '--gltf-basisu', ktx], { windowsHide: true });
            return { bytes: await readFile(ktx), width, height,
                ...(diagnostics ? { metrics: stdout.trim() } : {}) };
        } finally {
            await Promise.allSettled([unlink(png), unlink(ktx)]);
            await rmdir(directory);
        }
    };
    return { encode, settings };
}

export function packSpatialGlb(document, binary) {
    const json = Buffer.from(JSON.stringify(document));
    const padding = Buffer.alloc((4 - json.length % 4) % 4, 32);
    const header = Buffer.alloc(20), binHeader = Buffer.alloc(8);
    header.writeUInt32LE(0x46546c67);
    header.writeUInt32LE(2, 4);
    header.writeUInt32LE(28 + json.length + padding.length + binary.length, 8);
    header.writeUInt32LE(json.length + padding.length, 12);
    header.writeUInt32LE(0x4e4f534a, 16);
    binHeader.writeUInt32LE(binary.length);
    binHeader.writeUInt32LE(0x004e4942, 4);
    return Buffer.concat([header, json, padding, binHeader, binary]);
}

export async function repackSpatialGlbBasis(bytes, encode) {
    if (bytes.length < 28) throw new Error('Expected a two-chunk GLB v2.');
    const jsonEnd = 20 + bytes.readUInt32LE(12);
    const binary = bytes.subarray(jsonEnd + 8);
    if (bytes.readUInt32LE() !== 0x46546c67 || bytes.readUInt32LE(4) !== 2 || bytes.readUInt32LE(8) !== bytes.length
        || bytes.readUInt32LE(16) !== 0x4e4f534a || jsonEnd % 4 || jsonEnd + 8 > bytes.length
        || bytes.readUInt32LE(jsonEnd) !== binary.length || binary.length % 4
        || bytes.readUInt32LE(jsonEnd + 4) !== 0x004e4942) throw new Error('Expected a two-chunk GLB v2.');
    const document = JSON.parse(bytes.subarray(20, jsonEnd));
    const result = await appendSpatialBasisTextures(document, binary, encode);
    if (!result.variants.length) return { bytes, variants: [] };
    const packed = packSpatialGlb(document, result.binary);
    if (packed.length > maxGlbBytes) throw new Error('Packed GLB exceeds the 32 MiB resource limit.');
    return { bytes: packed, variants: result.variants };
}

export function spatialGlbSha256(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
}
