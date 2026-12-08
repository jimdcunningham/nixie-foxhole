import type {
    NixieComponentEntitySnapshotV1,
    NixieEntityRendererContextV1,
} from '@nixiejs/extension-sdk/scene-v2';
import { invertFoxholeSceneV2Matrix, resolveFoxholeSceneV2WorldMatrices, transformFoxholeSceneV2Point, type FoxholeSceneV2Matrix } from './scene-v2-attachments.ts';
import type { FoxholeSceneV2AssetMetadata } from './scene-v2-asset-metadata.ts';
import {
    foxholeFootprintHelpers,
    foxholeFootprintPolygons,
    foxholePointInPolygon,
    foxholePolygonsOverlap,
} from './scene-v2-footprints.ts';
import type { FoxholeSceneV2Point } from './scene-v2-footprints.ts';
import { foxholeFoundationBuildSurfaces } from './foundation-build-surfaces.ts';
import { FOXHOLE_FOUNDATION_SEAM_WIDTH, foxholeFoundationSeams, projectFoxholeLevelFoundationDecks,
    type FoxholeLevelFoundationDeck } from './foundation-support-seams.ts';
import { sampleFoxholeSceneV2Connector } from './scene-v2-connector-path.ts';
import { createFoxholeSpatialProjection } from './scene-v2-spatial-transforms.ts';
import type { FoxholeSceneV2SplineConnectorData } from './scene-v2-spline-connectors.ts';

export const FOXHOLE_PLACEMENT_WARNING_SETTING_ID = 'nixie.foxhole-planner.debug.placementWarnings';
export const FOXHOLE_FOUNDATION_SUPPORT_SETTING_ID = 'nixie.foxhole-planner.debug.foundationSupport';
export const MAX_FOXHOLE_FOUNDATION_MARKERS = 96;
const MAX_FOUNDATION_NEIGHBORS = 32;
const FOOTPRINT_CELL_SIZE = 320;
const MAX_CELLS_PER_FOOTPRINT = 64;

const FOUNDATION_SAMPLE_INTERVAL = 24;
const FOUNDATION_GRID_INTERVALS = 4;
const unitScaleSupportSamples = new WeakMap<readonly FoxholeSceneV2Point[], FoxholeSceneV2Point[]>();
const supportGrids = new WeakMap<readonly FoxholeSceneV2Point[], FoxholeSceneV2Point[]>();

export interface FoxholeStructurePlacementState {
    overlapEntityIds: string[];
    requiresFoundation: boolean;
    foundationSupported: boolean;
}

export interface FoxholeFoundationSupportSample {
    point: [number, number, number];
    supported: boolean;
    seam?: true;
}

type SupportSampleVisitor = (point: FoxholeSceneV2Point, supported: boolean, seam: boolean) => void;

export function isFoxholeFoundationTrack(asset: FoxholeSceneV2AssetMetadata | undefined): boolean {
    return /^(?:small)?railtracksplinefoundation$/i.test(asset?.codeName ?? '');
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

export function foxholeFoundationSupportPoseRole(entity: NixieComponentEntitySnapshotV1,
    assets: ReadonlyMap<string, FoxholeSceneV2AssetMetadata>): 'subject' | 'neighbor' | undefined {
    const asset = entityAsset(entity, id => assets.get(id));
    if (!asset || asset.isDestroyed || asset.isBreached) return;
    const appearance = componentData(entity, 'nixie.foxhole-planner', 'appearance');
    if (appearance?.destroyed || appearance?.packaged) return;
    if (isSpline(entity)) return isFoxholeFoundationTrack(asset) ? 'subject' : undefined;
    if (foxholeFoundationBuildSurfaces(asset).length) return appearance?.blueprint ? undefined : 'neighbor';
    return requiresFoundationSupport(asset) ? 'subject' : undefined;
}

function polygonSamples(polygon: readonly FoxholeSceneV2Point[], world: FoxholeSceneV2Matrix): FoxholeSceneV2Point[] {
    const scaleX = Math.hypot(world.a, world.b);
    const scaleY = Math.hypot(world.c, world.d);
    const unitScale = Math.abs(scaleX - 1) < 1e-6 && Math.abs(scaleY - 1) < 1e-6;
    const cached = unitScale ? unitScaleSupportSamples.get(polygon) : undefined;
    if (cached) return cached;
    const minX = Math.min(...polygon.map(point => point.x));
    const maxX = Math.max(...polygon.map(point => point.x));
    const minY = Math.min(...polygon.map(point => point.y));
    const maxY = Math.max(...polygon.map(point => point.y));
    const centerX = polygon.reduce((sum, point) => sum + point.x, 0) / polygon.length;
    const centerY = polygon.reduce((sum, point) => sum + point.y, 0) / polygon.length;
    const ticks = (min: number, max: number, center: number, scale: number) => {
        const count = Math.max(1, Math.ceil((max - min) * scale / FOUNDATION_SAMPLE_INTERVAL));
        const step = (max - min) / count;
        const axis = Array.from({ length: count }, (_, index) => min + (index + 0.5) * step);
        if (!axis.some(value => Math.abs(value - center) < 1e-6)) axis.push(center);
        return axis.sort((a, b) => a - b);
    };
    const columns = ticks(minX, maxX, centerX, unitScale ? 1 : scaleX);
    const rows = ticks(minY, maxY, centerY, unitScale ? 1 : scaleY);
    const samples = footprintGridPoints(polygon, columns, rows);
    if (unitScale) unitScaleSupportSamples.set(polygon, samples);
    return samples;
}

function footprintGridPoints(polygon: readonly FoxholeSceneV2Point[], columns: readonly number[], rows: readonly number[]) {
    const samples: FoxholeSceneV2Point[] = [];
    const seen = new Set<string>();
    const add = (x: number, y: number) => {
        const key = `${Math.round(x * 1e6)},${Math.round(y * 1e6)}`;
        if (!seen.has(key)) {
            seen.add(key);
            samples.push({ x, y });
        }
    };
    for (const { x, y } of polygon) add(x, y);
    // Intersect the authored edges with the same local rows and columns used inside the footprint.
    for (const [index, a] of polygon.entries()) {
        const b = polygon[(index + 1) % polygon.length]!;
        for (const x of columns) {
            if (x > Math.min(a.x, b.x) && x < Math.max(a.x, b.x)) add(x, a.y + (x - a.x) * (b.y - a.y) / (b.x - a.x));
        }
        for (const y of rows) {
            if (y > Math.min(a.y, b.y) && y < Math.max(a.y, b.y)) add(a.x + (y - a.y) * (b.x - a.x) / (b.y - a.y), y);
        }
    }
    for (const x of columns) {
        for (const y of rows) {
            if (foxholePointInPolygon({ x, y }, polygon, false)) {
                samples.push({ x, y });
            }
        }
    }
    return samples;
}

function foundationSupportGrid(polygon: readonly FoxholeSceneV2Point[]) {
    const cached = supportGrids.get(polygon);
    if (cached) return cached;
    const { minX, maxX, minY, maxY } = pointBounds(polygon)!;
    const ticks = (min: number, max: number) => Array.from({ length: FOUNDATION_GRID_INTERVALS + 1 },
        (_, index) => min + (max - min) * index / FOUNDATION_GRID_INTERVALS);
    const grid = footprintGridPoints(polygon, ticks(minX, maxX), ticks(minY, maxY));
    supportGrids.set(polygon, grid);
    return grid;
}

interface FoxholePlacementSceneEntry {
    entity: NixieComponentEntitySnapshotV1;
    asset?: FoxholeSceneV2AssetMetadata;
    spline: boolean;
    bounds?: FoxholePlacementBounds;
    world?: FoxholeSceneV2Matrix;
    local?: ReturnType<typeof localFootprint>;
    polygons?: FoxholeSceneV2Point[][];
    foundationSurfaces?: FoxholeSceneV2Point[][];
    levelDecks?: FoxholeLevelFoundationDeck[];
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

const localFootprintCache = new WeakMap<FoxholeSceneV2AssetMetadata, {
    polygons: FoxholeSceneV2Point[][];
    supportPolygons: FoxholeSceneV2Point[][];
    bounds?: FoxholePlacementBounds;
    foundationSurfaces: FoxholeSceneV2Point[][];
}>();

function localFootprint(asset: FoxholeSceneV2AssetMetadata) {
    const cached = localFootprintCache.get(asset);
    if (cached) return cached;
    const authored = (asset.footprintPolygons ?? []).filter(polygon => polygon.source ? polygon.source === 'dedicated'
        : foxholeFootprintHelpers(polygon, asset).length === 0);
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
    const bounds = pointBounds(points);
    const result = { polygons, supportPolygons, bounds, foundationSurfaces };
    localFootprintCache.set(asset, result);
    return result;
}

function pointBounds(points: readonly FoxholeSceneV2Point[]): FoxholePlacementBounds | undefined {
    return points.length ? {
        minX: Math.min(...points.map(point => point.x)), minY: Math.min(...points.map(point => point.y)),
        maxX: Math.max(...points.map(point => point.x)), maxY: Math.max(...points.map(point => point.y)),
    } : undefined;
}

function worldBounds(bounds: FoxholePlacementBounds, matrix: FoxholeSceneV2Matrix): FoxholePlacementBounds {
    const halfWidth = (bounds.maxX - bounds.minX) / 2;
    const halfHeight = (bounds.maxY - bounds.minY) / 2;
    const center = transformFoxholeSceneV2Point(matrix, bounds.minX + halfWidth, bounds.minY + halfHeight);
    const x = Math.abs(matrix.a) * halfWidth + Math.abs(matrix.c) * halfHeight;
    const y = Math.abs(matrix.b) * halfWidth + Math.abs(matrix.d) * halfHeight;
    return { minX: center.x - x, minY: center.y - y, maxX: center.x + x, maxY: center.y + y };
}

function worldPolygon(entry: FoxholePlacementSceneEntry, polygon: readonly FoxholeSceneV2Point[]): FoxholeSceneV2Point[] {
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
    let spatialProjection: ReturnType<typeof createFoxholeSpatialProjection> | undefined;
    let queryId = 0;
    function* nearby(subject: FoxholePlacementSceneEntry) {
        if (!subject.cellKeys.length) {
            yield* entries.values();
            return;
        }
        const currentQuery = ++queryId;
        for (const key of subject.cellKeys) {
            for (const entry of cells.get(key) ?? []) {
                if (entry.lastQuery === currentQuery) continue;
                entry.lastQuery = currentQuery;
                yield entry;
            }
        }
        yield* largeFootprints;
    }

    function state(entry: FoxholePlacementSceneEntry, firstOverlapOnly = false,
        diagnostics?: { sample: SupportSampleVisitor; grid: SupportSampleVisitor }): FoxholeStructurePlacementState {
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
        const foundationEntries: FoxholePlacementSceneEntry[] = [];
        for (const candidate of nearby(entry)) {
            if (candidate === entry || !candidate.asset) continue;
            if (requiresFoundation && candidate.local?.foundationSurfaces.length) {
                const appearance = componentData(candidate.entity, 'nixie.foxhole-planner', 'appearance');
                if (!appearance?.destroyed && !appearance?.packaged && !appearance?.blueprint) {
                    foundations.push(...(candidate.foundationSurfaces ??= candidate.local.foundationSurfaces.map(polygon => worldPolygon(candidate, polygon))));
                    if (boundsOverlap(entry.bounds, candidate.bounds)) foundationEntries.push(candidate);
                }
            }
            if (!boundsOverlap(entry.bounds, candidate.bounds) || isFoundation !== (candidate.asset.category === 'foundation') || attached?.has(candidate.entity.entityId)) continue;
            if (worldFootprints(entry).some(subject => worldFootprints(candidate).some(polygon => foxholePolygonsOverlap(subject, polygon)))) {
                overlapEntityIds.push(candidate.entity.entityId);
                if (firstOverlapOnly) return { overlapEntityIds, requiresFoundation, foundationSupported: !requiresFoundation };
            }
        }
        const support = entry.local?.supportPolygons ?? [];
        const touchesDeck = (point: FoxholeSceneV2Point, touchesSeam?: (point: FoxholeSceneV2Point) => boolean,
            visit?: SupportSampleVisitor) => {
            const onDeck = foundations.some(foundation => foxholePointInPolygon(point, foundation));
            const seam = !onDeck && touchesSeam?.(point) === true;
            const supported = onDeck || seam;
            visit?.(point, supported, seam);
            return supported;
        };
        let foundationSupported = !requiresFoundation;
        const world = entry.world;
        if (requiresFoundation && world) {
            foundationSupported = true;
            for (const polygon of support) {
                let seams: ReturnType<typeof foxholeFoundationSeams> | undefined;
                const touchesSeam = (point: FoxholeSceneV2Point) => {
                    if (!seams) {
                        // A footprint has to reach both real decks before the strip between them can support it.
                        const worldFootprint = worldPolygon(entry, polygon);
                        spatialProjection ??= createFoxholeSpatialProjection(entities);
                        const levels = foundationEntries.flatMap(candidate =>
                            (candidate.levelDecks ??= projectFoxholeLevelFoundationDecks(candidate.entity, candidate.asset!, spatialProjection!))
                                .filter(deck => foxholePolygonsOverlap(worldFootprint, deck.polygon)));
                        seams = foxholeFoundationSeams(levels);
                    }
                    return seams.some(seam => foxholePointInPolygon(point, seam.polygon));
                };
                const seamQuery = foundationEntries.length > 1 ? touchesSeam : undefined;
                for (const { x, y } of polygonSamples(polygon, world)) {
                    if (!touchesDeck(transformFoxholeSceneV2Point(world, x, y), seamQuery, diagnostics?.sample)) {
                        if (!diagnostics) return { overlapEntityIds, requiresFoundation, foundationSupported: false };
                        foundationSupported = false;
                    }
                }
                if (diagnostics) {
                    // The displayed grid stays anchored to the footprint when support changes.
                    for (const { x, y } of foundationSupportGrid(polygon)) {
                        touchesDeck(transformFoxholeSceneV2Point(world, x, y), seamQuery, diagnostics.grid);
                    }
                }
            }
            if (!support.length) {
                const origin = transformFoxholeSceneV2Point(world, 0, 0);
                foundationSupported = touchesDeck(origin, undefined, diagnostics?.sample);
                diagnostics?.grid(origin, foundationSupported, false);
            }
        }
        return { overlapEntityIds, requiresFoundation, foundationSupported };
    }
    return { entries, nearby, state };
}

/** Project the validation samples and the display grid into entity-local overlay coordinates. */
export function inspectFoxholeStructureFoundationSupport(entity: NixieComponentEntitySnapshotV1,
    context: NixieEntityRendererContextV1, metadata: Record<string, FoxholeSceneV2AssetMetadata>) {
    if (!requiresFoundationSupport(entityAsset(entity, id => metadata[id]))) return;
    const { entries, state } = preparePlacementScene(context.entities, id => metadata[id]);
    const entry = entries.get(entity.entityId);
    const inverse = entry?.world && invertFoxholeSceneV2Matrix(entry.world);
    if (!entry || !inverse) return;
    const samples: FoxholeFoundationSupportSample[] = [];
    const grid: FoxholeFoundationSupportSample[] = [];
    const gridPositions = new Set<string>();
    const localSample = (point: FoxholeSceneV2Point, supported: boolean, seam: boolean): FoxholeFoundationSupportSample => {
        const local = transformFoxholeSceneV2Point(inverse, point.x, point.y);
        return { point: [local.x, local.y, 0], supported, ...(seam ? { seam: true } : {}) };
    };
    state(entry, false, {
        sample: (point, supported, seam) => samples.push(localSample(point, supported, seam)),
        grid: (point, supported, seam) => {
            if (grid.length === MAX_FOXHOLE_FOUNDATION_MARKERS) return;
            const sample = localSample(point, supported, seam);
            const [x, y] = sample.point;
            const key = `${Math.round(x * 1e6)},${Math.round(y * 1e6)}`;
            if (gridPositions.has(key)) return;
            gridPositions.add(key);
            grid.push(sample);
        },
    });
    if (!samples.length) return;
    return { polygons: entry.local?.supportPolygons ?? [], samples, grid };
}

/** Supply the trusted renderer with only foundations near the support checks. */
export function prepareFoxholeFoundationSupportNeighbors(entities: readonly NixieComponentEntitySnapshotV1[],
    assets: ReadonlyMap<string, FoxholeSceneV2AssetMetadata>): (entityId: string) => readonly string[] {
    const { entries, nearby } = preparePlacementScene(entities, id => assets.get(id));
    return (id) => {
        const entry = entries.get(id);
        if (!entry?.world) return [];
        let bounds = entry.bounds;
        if (entry.spline && isFoxholeFoundationTrack(entry.asset)) {
            const data = componentData(entry.entity, 'nixie.foxhole-planner', 'spline-connector') as unknown as FoxholeSceneV2SplineConnectorData;
            const points = sampleFoxholeSceneV2Connector(data, entry.asset).points;
            if (!points.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))) return [];
            bounds = pointBounds(worldPolygon(entry, points));
        } else if (entry.spline || !requiresFoundationSupport(entry.asset)) return [];
        if (!bounds) return [];
        const margin = FOXHOLE_FOUNDATION_SEAM_WIDTH;
        const search = { minX: bounds.minX - margin, minY: bounds.minY - margin, maxX: bounds.maxX + margin, maxY: bounds.maxY + margin };
        return [...nearby({ ...entry, cellKeys: footprintCells(search) })]
            .filter(candidate => candidate !== entry && candidate.local?.foundationSurfaces.length && boundsOverlap(search, candidate.bounds))
            .slice(0, MAX_FOUNDATION_NEIGHBORS)
            .map(candidate => candidate.entity.entityId);
    };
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
