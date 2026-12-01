import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createSpatialBasisEncoder, repackSpatialGlbBasis, spatialGlbSha256 } from './spatial-basis-textures.mjs';

const { values } = parseArgs({ options: {
    input: { type: 'string' }, output: { type: 'string' }, encoder: { type: 'string' },
    profile: { type: 'string' }, diagnostics: { type: 'boolean' }, help: { type: 'boolean' },
} });
if (values.help) {
    console.log('Usage: node repack-spatial-basis-textures.mjs --encoder <ktx path> --input <GLB> --output <new GLB> [--profile uastc|color-etc1s] [--diagnostics]');
    console.log('uastc is the default. color-etc1s adds ETC1S variants for color textures and keeps data textures in WebP.');
    process.exit(0);
}
if (!values.input || !values.output || !values.encoder || resolve(values.input) === resolve(values.output)) {
    throw new Error('Provide --encoder <ktx path>, --input <original GLB>, and --output <new GLB>.');
}
const { encode, settings } = await createSpatialBasisEncoder(values.encoder, { profile: values.profile, diagnostics: values.diagnostics });
const before = await readFile(values.input);
const result = await repackSpatialGlbBasis(before, encode);
await writeFile(values.output, result.bytes, { flag: 'wx' });
const receipt = {
    settings,
    original: { path: resolve(values.input), bytes: before.length, sha256: spatialGlbSha256(before) },
    output: { path: resolve(values.output), bytes: result.bytes.length, sha256: spatialGlbSha256(result.bytes) },
    variants: result.variants,
};
await writeFile(values.output + '.json', JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
console.log(`Added ${result.variants.length} optional Basis images (${before.length} -> ${result.bytes.length} bytes).`);
