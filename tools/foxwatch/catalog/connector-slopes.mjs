// node --experimental-strip-types tools/foxwatch/catalog/connector-slopes.mjs <raw-manifest.json>
// Bridge missing placement fields in the pinned catalog. Do not infer defaults.
import { readFileSync, writeFileSync } from 'node:fs';
import { foxholeManifestSchema } from '@nixiejs/foxhole-schema';
import assets from '../../../extensions/foxhole-planner/src/scene-v2-assets-node.ts';
import { isFoxholeReferenceRoad } from '../../../extensions/foxhole-planner/src/connector-behavior.ts';

const { assets: raw } = foxholeManifestSchema.parse(JSON.parse(readFileSync(process.argv[2], 'utf8')));
const missing = {};
const surfaces = {};
const orientations = {};
const byId = new Map(raw.map(asset => [asset.id, asset.connector]));
for (const [id, asset] of Object.entries(assets)) {
    if (!asset.connector?.spline || asset.isDestroyed || asset.isBreached || isFoxholeReferenceRoad(id)) continue;
    if (!byId.has(id)) throw Error('Incomplete manifest: ' + id);
    const source = byId.get(id);
    const limit = source?.maxSlopeAngleDeg;
    if (asset.connector.maxSlopeAngleDeg != null && asset.connector.maxSlopeAngleDeg !== limit) {
        throw Error('Manifest slope conflicts with pinned catalog: ' + id);
    }
    if (limit != null && asset.connector.maxSlopeAngleDeg == null) missing[id] = limit;
    // Older catalogs lack per-mesh pitch and wire height. Match by exported
    // config order only when the published interval layout still agrees.
    if (source?.meshConfigs.some(mesh => mesh.orientation?.fixedPitchEnabled || mesh.orientation?.applySlopeOffset)
        && !asset.connector.meshConfigs.some(mesh => mesh.orientation)) {
        if (source.meshConfigs.length !== asset.connector.meshConfigs.length || source.meshConfigs.some((mesh, i) =>
            Math.abs((mesh.interval ?? 0) * 0.32 - asset.connector.meshConfigs[i].interval) > 1e-6)) {
            throw Error('Changed slope mesh layout: ' + id);
        }
        orientations[id] = source.meshConfigs.map(({ orientation, relativeLocation }) => ({
            fixedPitchEnabled: orientation?.fixedPitchEnabled, fixedPitchDeg: orientation?.fixedPitchDeg,
            applySlopeOffset: orientation?.applySlopeOffset,
            heightCm: orientation?.applySlopeOffset ? relativeLocation?.[2] : undefined,
        }));
    }
    if (asset.requiresFoundation && !source?.surfaceChecks) throw Error('Missing surface checks: ' + id);
    if (!source?.surfaceChecks || asset.connector.surfaceChecks) continue;
    const { bIsBuiltOnFoundation, bIsBuiltOnLandscape, bIsPartiallyBuiltOnFoundation,
        bUseSplineFootprintsForSurfaceChecks, bAllowFloating, bIgnoreInnerBuildFootprintPlacementChecks,
        NumHeightEndSamples } = source.surfaceChecks;
    if (!(bIsBuiltOnFoundation && (bIsBuiltOnLandscape === false || bIsPartiallyBuiltOnFoundation))) continue;
    surfaces[id] = {
        surfaceChecks: { bIsBuiltOnFoundation, bIsBuiltOnLandscape, bIsPartiallyBuiltOnFoundation,
            bUseSplineFootprintsForSurfaceChecks, bAllowFloating, bIgnoreInnerBuildFootprintPlacementChecks,
            NumHeightEndSamples },
        surfaceLimitsCm: source.surfaceLimitsCm,
        footprints: bUseSplineFootprintsForSurfaceChecks ? source.footprints : undefined,
    };
}
writeFileSync(new URL('../../../extensions/foxhole-planner/src/connector-slopes.json', import.meta.url),
    JSON.stringify(Object.fromEntries(Object.entries(missing).sort()), null, 2) + '\n');
writeFileSync(new URL('../../../extensions/foxhole-planner/src/connector-surfaces.json', import.meta.url),
    JSON.stringify(Object.fromEntries(Object.entries(surfaces).sort()), null, 2) + '\n');
writeFileSync(new URL('../../../extensions/foxhole-planner/src/connector-orientations.json', import.meta.url),
    JSON.stringify(Object.fromEntries(Object.entries(orientations).sort()), null, 2) + '\n');
