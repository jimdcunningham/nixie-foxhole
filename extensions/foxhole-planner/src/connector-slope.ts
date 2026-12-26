import { isFoxholeReferenceRoad } from './connector-behavior.ts';
import type { FoxholeSceneV2AssetMetadata as Asset } from './scene-v2-asset-metadata.ts';
import type { FoxholeSpatialPoint as Point } from './scene-v2-spatial-transforms.ts';
import legacy from './connector-slopes.json' with { type: 'json' };

// Remove the generated supplement once the minimum supported catalog has
// placement spline metadata for multi-spline assets.
const missingSlopes = new Map<string, number>(Object.entries(legacy));

export function connectorSlopeLimit(key: string, asset?: Asset) {
    if (!asset || isFoxholeReferenceRoad(key)) return;
    const limit = asset.connector?.maxSlopeAngleDeg ?? missingSlopes.get(key);
    return limit !== undefined && limit >= 0 && limit < 90 ? limit : undefined;
}

// Approximate snapped slope by the world-space endpoint angle, including for
// curves. Landscape sampling and horizontal length limits are separate checks.
export function exceedsConnectorSlope(start: Point, end: Point, degrees: number) {
    const run = Math.hypot(end[0] - start[0], end[1] - start[1]);
    const rise = Math.abs(end[2] - start[2]);
    return rise > run * Math.tan(degrees * Math.PI / 180) + 1e-6;
}
