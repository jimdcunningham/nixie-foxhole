// node --experimental-strip-types tools/foxwatch/catalog/placement-pitches.mjs <raw-manifest.json>
// Bridge the old release pin until its catalog includes native socket rotations.
import { readFileSync, writeFileSync } from 'node:fs';
import { foxholeManifestSchema } from '@nixiejs/foxhole-schema';
import assets from '../../../extensions/foxhole-planner/src/scene-v2-assets-node.ts';
import { FOXHOLE_BOARD_UNITS_PER_METRE } from '../../../extensions/foxhole-planner/src/scene-v2-footprints.ts';
import { placementSocketPitch } from '../../../extensions/foxhole-planner/src/placement-orientation.ts';

const { assets: raw } = foxholeManifestSchema.parse(JSON.parse(readFileSync(process.argv[2], 'utf8')));
const byCode = new Map(raw.map(asset => [asset.codeName, asset]));
const ghosts = raw.filter(asset => placementSocketPitch(asset.buildGhostSockets ?? []));
if (!ghosts.length) throw Error('No build ghosts with placement pitch. Use a manifest with native socket metadata.');
const cm = FOXHOLE_BOARD_UNITS_PER_METRE / 100;
const missing = {};
for (const ghost of ghosts) {
    const family = new Set(raw.filter(site => !site.canBlueprint && site.upgradeStructureCodeName === ghost.codeName));
    for (let tier = ghost; tier && !family.has(tier); tier = byCode.get(tier.upgradeStructureCodeName)) family.add(tier);
    for (const source of family) {
        const asset = assets[source.id];
        if (!asset) throw Error('No matching pinned asset: ' + source.id);
        if (!asset.isBunker || asset.isDestroyed || asset.isBreached || asset.connector?.spline) continue;
        const pitch = placementSocketPitch(source.buildGhostSockets ?? source.buildSockets);
        if (!pitch) throw Error('Missing family socket pitch: ' + source.id);
        if (asset.buildGhostSockets || asset.buildSockets.some(socket => socket.maxRotationDeg != null)) continue;
        const startX = pitch.startX * cm, endX = pitch.endX * cm;
        if (![startX, endX].every(x => asset.buildSockets.some(socket => socket.x === x && !socket.y && !socket.z))) {
            throw Error('Pitch axis differs from the pinned asset: ' + source.id);
        }
        missing[asset.codeName.toLowerCase()] = { startX, endX, limitDeg: pitch.limitDeg };
    }
}
writeFileSync(new URL('../../../extensions/foxhole-planner/src/placement-pitches.json', import.meta.url),
    JSON.stringify(Object.fromEntries(Object.entries(missing).sort()), null, 2) + '\n');
