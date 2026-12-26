// node --experimental-strip-types tools/foxwatch/catalog/connector-slopes.mjs <raw-manifest.json>
// Only bridge missing slope fields in the pinned catalog. Do not infer defaults.
import { readFileSync, writeFileSync } from 'node:fs';
import { foxholeManifestSchema } from '@nixiejs/foxhole-schema';
import assets from '../../../extensions/foxhole-planner/src/scene-v2-assets-node.ts';
import { isFoxholeReferenceRoad } from '../../../extensions/foxhole-planner/src/connector-behavior.ts';

const { assets: raw } = foxholeManifestSchema.parse(JSON.parse(readFileSync(process.argv[2], 'utf8')));
const limits = new Map(raw.map(asset => [asset.id, asset.connector?.maxSlopeAngleDeg]));
const missing = {};
for (const [id, asset] of Object.entries(assets)) {
    if (!asset.connector?.spline || asset.isDestroyed || asset.isBreached || isFoxholeReferenceRoad(id)) continue;
    if (!limits.has(id)) throw Error('Incomplete manifest: ' + id);
    const limit = limits.get(id);
    if (asset.connector.maxSlopeAngleDeg != null && asset.connector.maxSlopeAngleDeg !== limit) {
        throw Error('Manifest slope conflicts with pinned catalog: ' + id);
    }
    if (limit != null && asset.connector.maxSlopeAngleDeg == null) missing[id] = limit;
}
writeFileSync(new URL('../../../extensions/foxhole-planner/src/connector-slopes.json', import.meta.url),
    JSON.stringify(Object.fromEntries(Object.entries(missing).sort()), null, 2) + '\n');
