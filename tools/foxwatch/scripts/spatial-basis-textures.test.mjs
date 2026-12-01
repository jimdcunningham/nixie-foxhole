import assert from 'node:assert/strict';
import test from 'node:test';
import { createSpatialBasisEncoder, packSpatialGlb, repackSpatialGlbBasis } from './spatial-basis-textures.mjs';

const fixture = () => ({
    document: {
        asset: { version: '2.0', extras: { modelParts: 'unchanged' } },
        buffers: [{ byteLength: 16 }, { byteLength: 64, extensions: { EXT_meshopt_compression: { fallback: true } } }],
        bufferViews: [{ buffer: 0, byteOffset: 4, byteLength: 6 }, { buffer: 1, byteOffset: 8, byteLength: 48 }],
        images: [{ mimeType: 'image/webp', bufferView: 0 }],
        textures: Array.from({ length: 5 }, () => ({ extensions: { EXT_texture_webp: { source: 0 } } })),
        samplers: [{ minFilter: 9729 }],
        materials: [
            { pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicRoughnessTexture: { index: 1 } },
                normalTexture: { index: 2 }, emissiveTexture: { index: 3 } },
            { emissiveTexture: { index: 2 }, pbrMetallicRoughness: { baseColorTexture: { index: 4 } },
                extensions: { EXT_vendor_unknown: { baseColorTexture: { index: 3 } } } },
        ],
        extensionsUsed: ['EXT_texture_webp', 'EXT_meshopt_compression'],
        extensionsRequired: ['EXT_texture_webp', 'EXT_meshopt_compression'],
    },
    binary: Buffer.from(Array.from({ length: 16 }, (_, i) => i)),
});

function unpack(glb) {
    const jsonEnd = 20 + glb.readUInt32LE(12);
    return { document: JSON.parse(glb.subarray(20, jsonEnd)), binary: glb.subarray(jsonEnd + 8) };
}

test('optional Basis images preserve the original binary and distinguish color, data and sampler usage', async () => {
    const before = fixture(), calls = [];
    before.document.textures[1].sampler = 0;
    const input = packSpatialGlb(before.document, before.binary);
    const result = await repackSpatialGlbBasis(input, async (bytes, options) => {
        calls.push(options);
        assert.deepEqual(bytes, before.binary.subarray(4, 10));
        return { bytes: Buffer.from([1, 2, 3, 4, 5]), width: 4, height: 4 };
    });
    const after = unpack(result.bytes);
    assert.deepEqual(calls, [{ role: 'color', mipmaps: true }, { role: 'data', mipmaps: false }]);
    assert.deepEqual(after.binary.subarray(0, 16), before.binary);
    assert.deepEqual(after.document.bufferViews.slice(0, 2), before.document.bufferViews);
    assert.deepEqual(after.document.images[0], before.document.images[0]);
    assert.deepEqual(after.document.bufferViews.slice(2), [
        { buffer: 0, byteOffset: 16, byteLength: 5 }, { buffer: 0, byteOffset: 24, byteLength: 5 },
    ]);
    assert.deepEqual(after.document.buffers, [{ byteLength: 32 }, before.document.buffers[1]]);
    assert.deepEqual(after.document.extensionsRequired, before.document.extensionsRequired);
    assert.deepEqual(after.document.extensionsUsed, [...before.document.extensionsUsed, 'KHR_texture_basisu']);
    assert.deepEqual(after.document.textures.map(texture => texture.extensions.KHR_texture_basisu?.source),
        [1, 2, undefined, undefined, 1]);
    assert.deepEqual(after.document.textures.map(texture => texture.extensions.EXT_texture_webp.source), [0, 0, 0, 0, 0]);
    assert.equal(result.variants.length, 2);
});

test('an unavailable variant keeps the original GLB byte for byte and a repeat repack is idempotent', async () => {
    const { document, binary } = fixture();
    const input = packSpatialGlb(document, binary);
    const original = await repackSpatialGlbBasis(input, async () => null);
    assert.equal(original.bytes, input);
    const encoded = await repackSpatialGlbBasis(input, async () => ({ bytes: Buffer.alloc(16), width: 4, height: 4 }));
    const repeated = await repackSpatialGlbBasis(encoded.bytes, async () => assert.fail('already packed'));
    assert.equal(repeated.bytes, encoded.bytes);
    await assert.rejects(repackSpatialGlbBasis(Buffer.alloc(16), async () => null), /two-chunk GLB/);
});

test('texture profiles reject unknown names and color ETC1S leaves data maps untouched', async () => {
    await assert.rejects(createSpatialBasisEncoder(process.execPath, { profile: 'unknown' }), /uastc or color-etc1s/);
    const color = await createSpatialBasisEncoder(process.execPath, { profile: 'color-etc1s' });
    assert.equal(color.settings.profile, 'color-etc1s');
    assert.equal(color.settings.codec, 'basis-lz');
    assert.equal(await color.encode(Buffer.alloc(0), { role: 'data', mipmaps: true }), null);
    const standard = await createSpatialBasisEncoder(process.execPath);
    assert.equal(standard.settings.profile, 'uastc');
    assert.equal(standard.settings.codec, 'uastc');
});
