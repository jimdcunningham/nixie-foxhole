import dimensions from './placement-dimensions.json' with { type: 'json' };
import pin from './catalog-release-pin.json' with { type: 'json' };
import type { FoxholeSceneV2AssetMetadata as Asset, FoxholeSceneV2SplineFootprint } from './scene-v2-asset-metadata.ts';
import { FOXHOLE_BOARD_UNITS_PER_METRE, foxholeFootprintMatchesVolume, type FoxholeSceneV2Point } from './scene-v2-footprints.ts';
import type { FoxholeSpatialPoint } from './scene-v2-spatial-transforms.ts';

type Box = { minCm: number; maxCm: number; disabled?: boolean; ignoreMask?: number };
const legacy = pin.catalog.sha256 === dimensions.catalog;
const boxes = new Map<string, Box[]>(Object.entries(dimensions.boxes));
const spans = new Map<string, FoxholeSceneV2SplineFootprint[]>(Object.entries(dimensions.splines));

export function pinnedSpan(asset: Asset) {
    return legacy && !asset.connector?.footprints?.length ? spans.get(asset.codeName.toLowerCase()) : undefined;
}

export function placementBox(asset: Asset, index: number): Box | undefined {
    const polygon = asset.footprintPolygons?.[index];
    if (!polygon || (polygon.source && polygon.source !== 'dedicated')) return;
    const volumes = asset.structureVolumes?.filter(v => v.category === 'footprint');
    const volume = polygon.source ? volumes?.find(v => v.footprintIndex === index) : volumes?.[index];
    if (!volume?.height || !foxholeFootprintMatchesVolume(polygon, volume)) return;
    const minCm = (volume.z ?? 0) - volume.height, maxCm = minCm + 2 * volume.height;
    if (polygon.source === 'dedicated') return { minCm, maxCm };
    const box = legacy && boxes.get(asset.codeName?.toLowerCase())?.[index];
    if (box && Math.abs(box.minCm - minCm) < .001 && Math.abs(box.maxCm - maxCm) < .001) return box;
}

export type PlacementPolygon = FoxholeSceneV2Point[] & { placementHeightMetres?: { min: number; max: number } };

// The internal canvas forwards the polygon by reference. Keep the interval on
// that transient query, never on the catalog or the persisted scene.
export function projectedBox(points: readonly (FoxholeSceneV2Point & { z?: number })[], low: number, high: number,
    project: (point: FoxholeSpatialPoint) => FoxholeSpatialPoint): PlacementPolygon {
    let min = Infinity, max = -Infinity;
    const polygon: PlacementPolygon = points.map(({ x, y, z = 0 }) => {
        const a = project([x, y, z + low]), b = project([x, y, z + high]);
        min = Math.min(min, a[2], b[2]);
        max = Math.max(max, a[2], b[2]);
        return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 };
    });
    if (Number.isFinite(min + max) && high > low) {
        polygon.placementHeightMetres = { min: min / FOXHOLE_BOARD_UNITS_PER_METRE, max: max / FOXHOLE_BOARD_UNITS_PER_METRE };
    }
    return polygon;
}
