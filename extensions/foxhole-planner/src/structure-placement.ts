import type {
    NixieComponentEntitySnapshotV1,
    NixieEntityRendererContextV1,
} from '@nixiejs/extension-sdk/scene-v2';
import { resolveFoxholeSceneV2WorldMatrices, transformFoxholeSceneV2Point, type FoxholeSceneV2Matrix } from './scene-v2-attachments.ts';
import type { FoxholeFootprintPolygon, FoxholeSceneV2AssetMetadata } from './scene-v2-asset-metadata.ts';
import {
    foxholeFootprintPolygons,
    foxholePointInPolygon,
    foxholePolygonsOverlap,
} from './scene-v2-footprints.ts';
import type { FoxholeSceneV2Point } from './scene-v2-footprints.ts';
import { foxholeFoundationBuildSurfaces } from './foundation-build-surfaces.ts';

export const FOXHOLE_PLACEMENT_WARNING_SETTING_ID = 'nixie.foxhole-planner.debug.placementWarnings';
const FOOTPRINT_CELL_SIZE = 320;
const MAX_CELLS_PER_FOOTPRINT = 64;

const FOUNDATION_SAMPLE_INTERVAL = 32;

export interface FoxholeStructurePlacementState {
    overlapEntityIds: string[];
    requiresFoundation: boolean;
    foundationSupported: boolean;
}

function componentData(entity: NixieComponentEntitySnapshotV1, ownerId: string, componentId: string) {
    return entity.components.find(component => component.ownerId === ownerId && component.componentId === componentId
        && component.definitionAvailable)?.data;
}

function entityAsset(
    entity: NixieComponentEntitySnapshotV1,
    lookup: (assetId: string) => FoxholeSceneV2AssetMetadata | undefined,
): FoxholeSceneV2AssetMetadata | undefined {
    const assetId = componentData(entity, 'nixie.foxhole-planner', 'asset')?.assetId;
    return typeof assetId === 'string' ? lookup(assetId) : undefined;
}

function isSpline(entity: NixieComponentEntitySnapshotV1): boolean {
    return Boolean(componentData(entity, 'nixie.foxhole-planner', 'spline-connector'));
}

function requiresFoundationSupport(asset: FoxholeSceneV2AssetMetadata | undefined): boolean {
    if (asset?.requiresFoundation !== true) return false;
    if (asset.bIsBuiltOnFoundation !== undefined) return asset.bIsBuiltOnFoundation;
    // Older pinned catalogs inferred a requirement for these two water structures.
    const codeName = asset.codeName?.toLowerCase();
    return codeName !== 'facilityminewater' && codeName !== 'facilityvehiclefactory3';
}

function polygonSamples(polygon: readonly FoxholeSceneV2Point[]): FoxholeSceneV2Point[] {
    const samples = [...polygon];
    for (let index = 0; index < polygon.length; index++) {
        const start = polygon[index]!;
        const end = polygon[(index + 1) % polygon.length]!;
        const count = Math.ceil(Math.hypot(end.x - start.x, end.y - start.y) / FOUNDATION_SAMPLE_INTERVAL);
        for (let step = 1; step < count; step++) {
            const t = step / count;
            samples.push({ x: start.x + (end.x - start.x) * t, y: start.y + (end.y - start.y) * t });
        }
    }
    const minX = Math.min(...polygon.map(point => point.x));
    const maxX = Math.max(...polygon.map(point => point.x));
    const minY = Math.min(...polygon.map(point => point.y));
    const maxY = Math.max(...polygon.map(point => point.y));
    for (let x = minX + FOUNDATION_SAMPLE_INTERVAL / 2; x < maxX; x += FOUNDATION_SAMPLE_INTERVAL) {
        for (let y = minY + FOUNDATION_SAMPLE_INTERVAL / 2; y < maxY; y += FOUNDATION_SAMPLE_INTERVAL) {
            const point = { x, y };
            if (foxholePointInPolygon(point, polygon)) {
                samples.push(point);
            }
        }
    }
    samples.push({
        x: polygon.reduce((total, point) => total + point.x, 0) / polygon.length,
        y: polygon.reduce((total, point) => total + point.y, 0) / polygon.length,
    });
    return samples;
}

interface FoxholePlacementSceneEntry {
    entity: NixieComponentEntitySnapshotV1;
    asset?: FoxholeSceneV2AssetMetadata;
    spline: boolean;
    bounds?: FoxholePlacementBounds;
    world?: FoxholeSceneV2Matrix;
    local?: ReturnType<typeof localFootprint>;
    polygons?: FoxholeSceneV2Point[][];
    supportPolygons?: FoxholeSceneV2Point[][];
    foundationSurfaces?: FoxholeSceneV2Point[][];
    cellKeys: string[];
    lastQuery?: number;
}

/** A recorded socket connection exempts only the two structures it joins. */
function connectedStructurePairs(entities: readonly NixieComponentEntitySnapshotV1[]): Map<string, Set<string>> {
    const connected = new Map(entities.map(entity => [entity.entityId, new Set<string>()]));
    for (const entity of entities) {
        const attachments = componentData(entity, 'nixie.foxhole-planner', 'socket-attachments')?.attachments;
        if (!Array.isArray(attachments)) continue;
        for (const link of attachments) {
            if (!link || typeof link !== 'object' || Array.isArray(link)
                || typeof link.targetEntityId !== 'string' || link.targetEntityId === entity.entityId
                || typeof (link.localSocketName ?? link.socketName) !== 'string'
                || typeof link.targetSocketName !== 'string') continue;
            const target = connected.get(link.targetEntityId);
            if (!target) continue;
            connected.get(entity.entityId)!.add(link.targetEntityId);
            target.add(entity.entityId);
        }
    }
    return connected;
}

interface FoxholePlacementBounds {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
}

const HELPER_VOLUME_CATEGORIES = new Set(['useArea', 'killVolume', 'parkingSpot', 'garageFootprint']);

/** Older catalogs carry the copied geometry but lack the FoxWatch source field. */
function isHelperFootprint(polygon: FoxholeFootprintPolygon, asset: FoxholeSceneV2AssetMetadata): boolean {
    if (polygon.source) return polygon.source === 'helper';
    if (polygon.shape.length !== 8) return false;
    const corners = Array.from({ length: 4 }, (_, index) => [polygon.shape[index * 2]!, polygon.shape[index * 2 + 1]!]);
    return asset.structureVolumes?.some(volume => {
        if (!HELPER_VOLUME_CATEGORIES.has(volume.category)) return false;
        const angle = volume.rotation * Math.PI / 180;
        const cos = Math.cos(angle), sin = Math.sin(angle);
        return [-1, 1].every(sx => [-1, 1].every(sy => {
            const x = (volume.x + sx * volume.width * cos - sy * volume.length * sin) / 100;
            const y = (volume.y + sx * volume.width * sin + sy * volume.length * cos) / 100;
            // The raw manifest rounds polygon vertices to a millimetre.
            return corners.some(([px, py]) => Math.hypot(px! - x, py! - y) <= 0.0015);
        }));
    }) ?? false;
}

const localFootprintCache = new WeakMap<FoxholeSceneV2AssetMetadata, {
    polygons: FoxholeSceneV2Point[][];
    supportPolygons: FoxholeSceneV2Point[][];
    bounds?: FoxholePlacementBounds;
    foundationSurfaces: FoxholeSceneV2Point[][];
}>();

function localFootprint(asset: FoxholeSceneV2AssetMetadata) {
    const cached = localFootprintCache.get(asset);
    if (cached) return cached;
    const authored = (asset.footprintPolygons ?? []).filter(polygon => !isHelperFootprint(polygon, asset));
    // Native mask bits have no verified mapping to Planner structures. Keep masked
    // footprints out of generic obstruction warnings until their targets are known.
    const obstruction = foxholeFootprintPolygons({ footprintPolygons: authored.filter(polygon =>
        polygon.bCheckForObstructions !== false && !polygon.ignoreMask) });
    const landscape = authored.filter(polygon => polygon.bCheckForLandscape === true);
    const needsSupport = requiresFoundationSupport(asset);
    const supportPolygons = needsSupport
        ? foxholeFootprintPolygons({ footprintPolygons: landscape.length ? landscape
            : authored.filter(polygon => polygon.bCheckForLandscape !== false) }) : [];
    const foundationSurfaces = foxholeFoundationBuildSurfaces(asset).map(surface => surface.polygon);
    const polygons = obstruction.length ? obstruction : foundationSurfaces;
    const origin = needsSupport && !supportPolygons.length ? [{ x: 0, y: 0 }] : [];
    const points = [...polygons.flat(), ...supportPolygons.flat(), ...foundationSurfaces.flat(), ...origin];
    const bounds = points.length ? {
        minX: Math.min(...points.map(point => point.x)), minY: Math.min(...points.map(point => point.y)),
        maxX: Math.max(...points.map(point => point.x)), maxY: Math.max(...points.map(point => point.y)),
    } : undefined;
    const result = { polygons, supportPolygons, bounds, foundationSurfaces };
    localFootprintCache.set(asset, result);
    return result;
}

function worldBounds(bounds: FoxholePlacementBounds, matrix: FoxholeSceneV2Matrix): FoxholePlacementBounds {
    const halfWidth = (bounds.maxX - bounds.minX) / 2;
    const halfHeight = (bounds.maxY - bounds.minY) / 2;
    const center = transformFoxholeSceneV2Point(matrix, bounds.minX + halfWidth, bounds.minY + halfHeight);
    const x = Math.abs(matrix.a) * halfWidth + Math.abs(matrix.c) * halfHeight;
    const y = Math.abs(matrix.b) * halfWidth + Math.abs(matrix.d) * halfHeight;
    return { minX: center.x - x, minY: center.y - y, maxX: center.x + x, maxY: center.y + y };
}

function worldPolygon(entry: FoxholePlacementSceneEntry, polygon: FoxholeSceneV2Point[]): FoxholeSceneV2Point[] {
    return polygon.map(point => transformFoxholeSceneV2Point(entry.world!, point.x, point.y));
}

function worldFootprints(entry: FoxholePlacementSceneEntry): FoxholeSceneV2Point[][] {
    return entry.polygons ??= entry.local?.polygons.map(polygon => worldPolygon(entry, polygon)) ?? [];
}

function boundsOverlap(left: FoxholePlacementBounds | undefined, right: FoxholePlacementBounds | undefined): boolean {
    return Boolean(left && right && left.minX < right.maxX && left.maxX > right.minX
        && left.minY < right.maxY && left.maxY > right.minY);
}

function footprintCells(bounds: FoxholePlacementBounds): string[] {
    const left = Math.floor(bounds.minX / FOOTPRINT_CELL_SIZE);
    const top = Math.floor(bounds.minY / FOOTPRINT_CELL_SIZE);
    const right = Math.floor(bounds.maxX / FOOTPRINT_CELL_SIZE);
    const bottom = Math.floor(bounds.maxY / FOOTPRINT_CELL_SIZE);
    if (![left, top, right, bottom].every(Number.isSafeInteger)
        || (right - left + 1) * (bottom - top + 1) > MAX_CELLS_PER_FOOTPRINT) return [];
    const keys: string[] = [];
    for (let x = left; x <= right; x++) {
        for (let y = top; y <= bottom; y++) keys.push(`${x},${y}`);
    }
    return keys;
}

function preparePlacementScene(
    entities: readonly NixieComponentEntitySnapshotV1[],
    lookup: (assetId: string) => FoxholeSceneV2AssetMetadata | undefined,
) {
    const matrices = resolveFoxholeSceneV2WorldMatrices({ contractVersion: 1, entities: [...entities] });
    const entries = new Map<string, FoxholePlacementSceneEntry>();
    const cells = new Map<string, FoxholePlacementSceneEntry[]>();
    const largeFootprints: FoxholePlacementSceneEntry[] = [];
    for (const entity of entities) {
        const asset = entityAsset(entity, lookup);
        const world = matrices.get(entity.entityId);
        const spline = isSpline(entity);
        const local = asset && world && !asset.isVehicle && !asset.isItem && !spline ? localFootprint(asset) : undefined;
        const bounds = local?.bounds && world ? worldBounds(local.bounds, world) : undefined;
        const cellKeys = bounds ? footprintCells(bounds) : [];
        const entry: FoxholePlacementSceneEntry = { entity, asset, spline, bounds, world, local, cellKeys };
        entries.set(entity.entityId, entry);
        if (!bounds) continue;
        if (!cellKeys.length) largeFootprints.push(entry);
        for (const key of cellKeys) {
            const bucket = cells.get(key);
            if (bucket) bucket.push(entry);
            else cells.set(key, [entry]);
        }
    }
    const connected = connectedStructurePairs(entities);
    let queryId = 0;
    function* nearby(subject: FoxholePlacementSceneEntry) {
        if (!subject.cellKeys.length) {
            yield* entries.values();
            return;
        }
        const currentQuery = ++queryId;
        for (const key of subject.cellKeys) {
            for (const entry of cells.get(key)!) {
                if (entry.lastQuery === currentQuery) continue;
                entry.lastQuery = currentQuery;
                yield entry;
            }
        }
        yield* largeFootprints;
    }

    function state(entry: FoxholePlacementSceneEntry, firstOverlapOnly = false): FoxholeStructurePlacementState {
        const requiresFoundation = requiresFoundationSupport(entry.asset);
        if (!entry.asset || entry.asset.isVehicle || entry.asset.isItem || entry.spline) {
            return { overlapEntityIds: [], requiresFoundation, foundationSupported: !requiresFoundation };
        }
        if (!entry.bounds) {
            return { overlapEntityIds: [], requiresFoundation, foundationSupported: true };
        }
        const isFoundation = entry.asset.category === 'foundation';
        const attached = connected.get(entry.entity.entityId);
        const overlapEntityIds: string[] = [];
        const foundations: FoxholeSceneV2Point[][] = [];
        for (const candidate of nearby(entry)) {
            if (candidate === entry || !candidate.asset) continue;
            if (requiresFoundation && candidate.local?.foundationSurfaces.length) {
                const appearance = componentData(candidate.entity, 'nixie.foxhole-planner', 'appearance');
                if (!appearance?.destroyed && !appearance?.packaged && !appearance?.blueprint) {
                    foundations.push(...(candidate.foundationSurfaces ??= candidate.local.foundationSurfaces.map(polygon => worldPolygon(candidate, polygon))));
                }
            }
            if (!boundsOverlap(entry.bounds, candidate.bounds) || isFoundation !== (candidate.asset.category === 'foundation') || attached?.has(candidate.entity.entityId)) continue;
            if (worldFootprints(entry).some(subject => worldFootprints(candidate).some(polygon => foxholePolygonsOverlap(subject, polygon)))) {
                overlapEntityIds.push(candidate.entity.entityId);
                if (firstOverlapOnly) return { overlapEntityIds, requiresFoundation, foundationSupported: !requiresFoundation };
            }
        }
        const support = entry.supportPolygons ??= entry.local?.supportPolygons.map(polygon => worldPolygon(entry, polygon)) ?? [];
        const touchesDeck = (point: FoxholeSceneV2Point) => foundations.some(foundation => foxholePointInPolygon(point, foundation));
        const foundationSupported = !requiresFoundation || (support.length
            ? support.every(polygon => polygonSamples(polygon).every(touchesDeck))
            : Boolean(entry.world && touchesDeck(transformFoxholeSceneV2Point(entry.world, 0, 0))));
        return { overlapEntityIds, requiresFoundation, foundationSupported };
    }
    return { entries, state };
}

/** Evaluate warnings once per scene snapshot, using neighboring FoxWatch footprints. */
export function collectFoxholeInvalidPlacements(entities: readonly NixieComponentEntitySnapshotV1[],
    assets: ReadonlyMap<string, FoxholeSceneV2AssetMetadata>): ReadonlySet<string> {
    const { entries, state } = preparePlacementScene(entities, id => assets.get(id));
    const invalid = new Set<string>();
    for (const [id, entry] of entries) {
        const placement = state(entry, true);
        if (placement.overlapEntityIds.length || !placement.foundationSupported) invalid.add(id);
    }
    return invalid;
}

/** Derive placement validity without persisting planner-only state. */
export function resolveFoxholeStructurePlacement(
    entity: NixieComponentEntitySnapshotV1,
    context: NixieEntityRendererContextV1,
    metadata: Record<string, FoxholeSceneV2AssetMetadata>,
): FoxholeStructurePlacementState {
    const lookup = (id: string) => metadata[id];
    const { entries, state } = preparePlacementScene(context.entities, lookup);
    const entry = entries.get(entity.entityId);
    if (entry) return state(entry);
    const requiresFoundation = requiresFoundationSupport(entityAsset(entity, lookup));
    return { overlapEntityIds: [], requiresFoundation, foundationSupported: !requiresFoundation };
}
