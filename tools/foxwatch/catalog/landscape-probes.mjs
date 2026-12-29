// Run with a full, freshly generated FoxWatch manifest and the pinned catalog.
// Retire this bridge when the minimum supported catalog includes landscapeProbes.
import { readFileSync, writeFileSync } from 'node:fs';
import { foxholeManifestSchema } from '@nixiejs/foxhole-schema';
import assets from '../../../extensions/foxhole-planner/src/scene-v2-assets-node.ts';
import { readCatalogPin } from '../../../extensions/foxhole-planner/build/prepare-catalog-input.mjs';

const source = process.argv[2];
if (!source) throw Error('Expected a full generate-manifest output path');
const manifest = foxholeManifestSchema.parse(JSON.parse(readFileSync(source, 'utf8')));
if (manifest.source.kind !== 'foxwatch' || new Set(manifest.assets.map(a => a.id)).size !== Object.keys(assets).length) {
    throw Error('A full FoxWatch manifest matching the pinned catalog is required');
}
const probes = {};
for (const entry of manifest.assets.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) {
    const asset = assets[entry.id];
    if (!asset || entry.codeName !== asset.codeName) throw Error('Catalog mismatch for ' + entry.id);
    const active = entry.landscapeProbes?.filter(probe => probe.bDoLandscapeChecks !== false
        && (probe.maxHeightAboveLandscapeCm != null || probe.maxDepthBelowLandscapeCm != null));
    if (!active?.length || asset.landscapeProbes) continue;
    if (asset.connector || asset.requiresFoundation || entry.bIsBuiltOnLandscape === false) {
        throw Error('Unexpected rigid landscape checks for ' + entry.id);
    }
    probes[entry.codeName.toLowerCase()] = active;
}
if (!Object.keys(probes).length) throw Error('No supplemental landscape probes required. Check the input or retire this bridge.');
const data = { catalog: (await readCatalogPin()).catalog.sha256, probes };
const output = new URL('../../../extensions/foxhole-planner/src/landscape-probes.json', import.meta.url);
const serialized = JSON.stringify(data, null, 2) + '\n';
if (process.argv.includes('--check')) {
    if (readFileSync(output, 'utf8').replaceAll('\r\n', '\n') !== serialized) throw Error('The pinned landscape supplement needs regeneration');
} else {
    writeFileSync(output, serialized);
}
console.log(Object.keys(probes).length + ' assets with ' + Object.values(probes).flat().length + ' active landscape probes');
