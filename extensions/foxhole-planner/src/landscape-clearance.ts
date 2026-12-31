import type { FoxholeLandscapeProbe, FoxholeSceneV2AssetMetadata as Asset } from './scene-v2-asset-metadata.ts';
import type { FoxholeSpatialPoint } from './scene-v2-spatial-transforms.ts';
import { FOXHOLE_BOARD_UNITS_PER_METRE, foxholeFootprintPolygons } from './scene-v2-footprints.ts';
import { placementBox } from './placement-height.ts';
import pin from './catalog-release-pin.json' with { type: 'json' };
import supplement from './landscape-probes.json' with { type: 'json' };

// Remove the pin-specific bridge when all supported catalogs publish landscapeProbes.
const fallback = new Map<string, FoxholeLandscapeProbe[]>(pin.catalog.sha256 === supplement.catalog
    ? Object.entries(supplement.probes) : []);
const cm = FOXHOLE_BOARD_UNITS_PER_METRE / 100;
const epsilon = 1e-6;
type Rule = {
    probes: { point: FoxholeSpatialPoint; above: number; below: number }[];
    boxFloors: FoxholeSpatialPoint[];
};
const rules = new WeakMap<Asset, Rule | null>();
const limit = (value?: number) => value != null && Number.isFinite(value) && value >= 0 ? value * cm : Infinity;

function clearanceRule(asset: Asset): Rule | null {
    if (asset.connector || asset.requiresFoundation || asset.isVehicle || asset.isItem || asset.isWorldStructure
        || asset.isDestroyed || asset.isBreached) return null;
    const source = asset.landscapeProbes ?? fallback.get(asset.codeName?.toLowerCase());
    if (!source) return null;
    const probes: Rule['probes'] = [];
    for (const probe of source) {
        // Padding changes the ground query. Defer such checks until the sample
        // shape is known. None of the current active rigid probes use padding.
        if (probe.bDoLandscapeChecks === false || (probe.maxSurfaceSamplePaddingCm ?? 0) !== 0
            || ![probe.x, probe.y, probe.z].every(Number.isFinite)) continue;
        const above = limit(probe.maxHeightAboveLandscapeCm), below = limit(probe.maxDepthBelowLandscapeCm);
        if (above === Infinity && below === Infinity) continue;
        probes.push({ point: [probe.x * cm, probe.y * cm, probe.z * cm], above, below });
    }
    // A landscape-marked footprint alone also occurs on foundation-only
    // structures. Require positive evidence for this rigid landscape path.
    if (!probes.length) return null;
    const boxFloors: FoxholeSpatialPoint[] = [];
    for (const [index, polygon] of (asset.footprintPolygons ?? []).entries()) {
        if (polygon.bCheckForLandscape !== true || polygon.source !== 'dedicated') continue;
        const box = placementBox(asset, index);
        if (!box || !Number.isFinite(box.minCm)) continue;
        const [corners] = foxholeFootprintPolygons({ footprintPolygons: [polygon] });
        if (corners?.length !== 4) continue;
        // Approximate the solid terrain intersection using the native rectangle,
        // sampling its bottom face at corners, edge centres, centre and halfway
        // from centre to each edge. This never invents a global slope cutoff.
        const z = box.minCm * cm;
        const cx = (corners[0]!.x + corners[2]!.x) / 2, cy = (corners[0]!.y + corners[2]!.y) / 2;
        boxFloors.push([cx, cy, z]);
        corners.forEach(({ x, y }, i) => {
            const next = corners[(i + 1) % 4]!;
            const mx = (x + next.x) / 2, my = (y + next.y) / 2;
            boxFloors.push([x, y, z], [mx, my, z], [(cx + mx) / 2, (cy + my) / 2, z]);
        });
    }
    return { probes, boxFloors };
}

function ruleFor(asset: Asset) {
    const cached = rules.get(asset);
    if (cached !== undefined) return cached;
    const rule = clearanceRule(asset);
    rules.set(asset, rule);
    return rule;
}

export function hasLandscapeClearance(asset?: Asset): boolean {
    return !!asset && !!ruleFor(asset);
}

// Only these native probes can call touchesDeck in landscapeClearanceFailures.
export function landscapeDeckProbes(asset: Asset) {
    return asset.bIsBuiltOnFoundation ? ruleFor(asset)?.probes : undefined;
}

/**
 * The rigid dig-site ghosts have no exported landscape tolerances. A snapped
 * piece can pass the pitch test while an entire end is in the air. Use the
 * actual overlap/cutout outline and the exported model's full vertical range
 * as a conservative contact estimate. Replace with native dig-site probes
 * when available. Connector tolerances belong to a different kind of piece.
 */
export function* entrenchmentClearanceFailures(asset: Asset,
    polygons: readonly (readonly { x: number; y: number }[])[],
    pitched: boolean, toWorld: (local: FoxholeSpatialPoint) => readonly [number, number, number],
    ground: (x: number, y: number) => number | null | undefined,
): Generator<'PlacementIsFloating' | 'TooFarFromLandscape'> {
    const model = asset.model;
    if (!asset.isBunker || asset.connector || asset.isDestroyed || asset.isBreached || asset.isItem || asset.isVehicle
        || asset.isWorldStructure || asset.requiresFoundation || hasLandscapeClearance(asset)
        // Disabled socket probes do not provide native terrain tolerances.
        || asset.landscapeProbes?.some(p => p.bDoLandscapeChecks !== false
            && (p.maxHeightAboveLandscapeCm != null || p.maxDepthBelowLandscapeCm != null))
        || !model || !(model.height > 0) || !Number.isFinite(model.height + model.offsetZ)) return;
    const digSite = !asset.canBlueprint && asset.hasHigherTierSibling && asset.buildSockets?.length;
    if (!pitched && !digSite) return;
    const bottom = model.offsetZ - model.height / 2, top = model.offsetZ + model.height / 2;
    if (!(bottom < 0 && top > 0)) return;
    const clearance = (x: number, y: number, z: number) => {
        const [u, v, h] = toWorld([x, y, z]);
        if (![u, v, h].every(Number.isFinite)) return;
        const height = ground(u, v);
        return height != null && Number.isFinite(height) ? h - height : undefined;
    };
    let floating = false, buried = false;
    for (const polygon of polygons) {
        for (const { x, y } of polygon) {
            const low = clearance(x, y, bottom);
            if (low === undefined) continue;
            const high = clearance(x, y, top);
            if (high === undefined) continue;
            if (!floating && Math.min(low, high) > epsilon) {
                floating = true;
                yield 'PlacementIsFloating';
            }
            if (Math.max(low, high) < -epsilon) buried = true;
        }
    }
    if (buried) yield 'TooFarFromLandscape';
}

// All input and output coordinates use Planner board units. Only query solid
// terrain. Missing elevation data is unknown, including holes in a loaded map.
export function* landscapeClearanceFailures(asset: Asset,
    toWorld: (local: FoxholeSpatialPoint) => readonly [number, number, number],
    ground: (x: number, y: number) => number | null | undefined,
    touchesDeck?: (point: FoxholeSpatialPoint) => boolean,
): Generator<'StructureUnderLandscape' | 'PlacementIsFloating' | 'TooFarFromLandscape'> {
    const rule = ruleFor(asset);
    if (!rule) return;
    const offset = ([x, y, z]: readonly [number, number, number]) => {
        if (![x, y, z].every(Number.isFinite)) return;
        const height = ground(x, y);
        if (height != null && Number.isFinite(height)) return z - height;
    };
    // Prefer an observed volume intersection, then excessive height, then
    // depth. The native failure order for simultaneous checks is unknown.
    for (const point of rule.boxFloors) {
        const distance = offset(toWorld(point));
        if (distance != null && distance < -epsilon) {
            yield 'StructureUnderLandscape';
            break;
        }
    }
    let floating = false, buried = false;
    for (const { point, above, below } of rule.probes) {
        const world = toWorld(point);
        const distance = offset(world);
        if (distance == null) continue;
        // A supported end can be high above the landscape. The other end still needs support.
        if (!floating && distance > above + epsilon && !(asset.bIsBuiltOnFoundation && touchesDeck?.([...world]))) {
            floating = true;
            yield 'PlacementIsFloating';
        }
        if (distance < -below - epsilon) buried = true;
    }
    if (buried) yield 'TooFarFromLandscape';
}

export function landscapeClearanceFailure(...args: Parameters<typeof landscapeClearanceFailures>) {
    return landscapeClearanceFailures(...args).next().value;
}
