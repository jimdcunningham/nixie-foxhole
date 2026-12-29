import type { FoxholeSceneV2AssetMetadata as Asset, FoxholeSceneV2BuildSocketMetadata as Socket } from './scene-v2-asset-metadata.ts';
import type { FoxholeSpatialPoint as Point } from './scene-v2-spatial-transforms.ts';
import legacy from './placement-pitches.json' with { type: 'json' };

interface Pitch { startX: number; endX: number; limitDeg: number; }

// Generated from the decoded build ghosts and their site/upgrade chain.
// Drop this bridge when the minimum supported catalog includes socket rotation.
const missing = new Map<string, Pitch>(Object.entries(legacy));

// A preview with a pair of opposing pitch sockets can follow its length.
// Finished intersections have FOUR rotatable sockets, but their ghosts have none.
export function placementSocketPitch(sockets: readonly Pick<Socket, 'x' | 'y' | 'z' | 'maxRotationDeg' | 'slopeRotationMode'>[]): Pitch | undefined {
    const ends = sockets.filter(socket => socket.maxRotationDeg != null && socket.maxRotationDeg > 0);
    if (ends.length !== 2 || ends.some(socket => socket.y !== 0 || (socket.z ?? 0) !== 0 || socket.slopeRotationMode === 'None')) return;
    const [a, b] = ends;
    if (!a || !b || a.maxRotationDeg !== b.maxRotationDeg || !a.maxRotationDeg || a.maxRotationDeg >= 90) return;
    const startX = Math.min(a.x, b.x), endX = Math.max(a.x, b.x);
    if (startX < 0 && endX > 0) return { startX, endX, limitDeg: a.maxRotationDeg };
}

function rigidConstruction(asset: Asset) {
    // Dig sites have build sockets but no canBlueprint flag. Vehicles, world
    // props and path products have their own orientation and placement tools.
    return !asset.isItem && !asset.isVehicle && !asset.isWorldStructure && !asset.connector?.spline
        && (asset.canBlueprint || (asset.isBunker && asset.buildSockets?.length > 0));
}

export function foxholePlacementPitch(asset?: Asset): Pitch | undefined {
    if (!asset?.isBunker || asset.isDestroyed || asset.isBreached || !rigidConstruction(asset)) return;
    if (asset.buildGhostSockets) return placementSocketPitch(asset.buildGhostSockets);
    // The associated dig site and higher tiers share those end sockets directly.
    if (asset.buildSockets?.some(socket => socket.maxRotationDeg != null)) return placementSocketPitch(asset.buildSockets);
    return missing.get(asset.codeName?.toLowerCase());
}

// In-game tests of rigid construction showed level poses even on steep
// slopes. Replace this observed default if an explicit native tilt flag emerges.
export function foxholePlacementAlignment(asset: Asset) {
    if (!rigidConstruction(asset)) return;
    return foxholePlacementPitch(asset) ? 'longitudinal' as const : 'upright' as const;
}

/** Measure the actual world-space grade, including the active layer's rotation and scale. */
export function foxholePlacementSlope(asset: Asset, toWorld: (point: Point) => Point) {
    const pitch = foxholePlacementPitch(asset);
    if (!pitch) return;
    const a = toWorld([pitch.startX, 0, 0]), b = toWorld([pitch.endX, 0, 0]);
    const run = Math.hypot(a[0] - b[0], a[1] - b[1]), rise = Math.abs(a[2] - b[2]);
    if (!Number.isFinite(run + rise) || run + rise < 1e-9) return;
    const angleDeg = Math.atan2(rise, run) * 180 / Math.PI;
    return { angleDeg, limitDeg: pitch.limitDeg, tooSteep: angleDeg > pitch.limitDeg + 1e-6 };
}
