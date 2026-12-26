import type {
    NixieComponentEntitySnapshotV1,
    NixieEntityRendererContextV1,
} from '@nixiejs/extension-sdk/scene-v2';
import { normalizeFoxholeBuildSocketName } from './bunker-statistics-sockets.ts';
import { structuralGroundCutouts } from './scene-v2-ground-cutouts.ts';
import { resolveSpatialAttachments } from './scene-v2-spatial-sockets.ts';
import { groundSpanPolygons, hasGroundSpan } from './spline-volume-geometry.ts';
import { trenchFloorPolygon } from './trench-connector-pieces.ts';
import { sceneV2TrenchLayers, trenchConnectedEnds } from './scene-v2-trench-pieces.ts';
import { isTrenchConnector } from './trench-connector.ts';
import { harvestRangeFor, validateHarvesters, type HarvestSite, type Harvester } from './harvest-range.ts';
import { resolveFoxholeSceneV2SplineAttachments, resolveFoxholeSceneV2WorldMatrices, transformFoxholeSceneV2Point, type FoxholeSceneV2Matrix } from './scene-v2-attachments.ts';
import type { FoxholeSceneV2AssetMetadata } from './scene-v2-asset-metadata.ts';
import {
    FOXHOLE_BOARD_UNITS_PER_METRE,
    foxholeFootprintHelpers,
    foxholeFootprintMatchesVolume,
    foxholeFootprintPolygons,
    foxholePointInPolygon,
    foxholePolygonsOverlap,
} from './scene-v2-footprints.ts';
import type { FoxholeSceneV2Point } from './scene-v2-footprints.ts';
import { FOXHOLE_FOUNDATION_HEIGHT_TOLERANCE, foxholeFoundationBuildSurfaces,
    foxholeFoundationSurfaceAt, isFoxholeFoundationUsable } from './foundation-build-surfaces.ts';
import { FOXHOLE_FOUNDATION_SEAM_WIDTH, foxholeFoundationSeams, projectFoxholeLevelFoundationDecks,
    type FoxholeLevelFoundationDeck } from './foundation-support-seams.ts';
import { foxholeSceneV2ConnectorEndpoints, sampleFoxholeSceneV2Connector } from './scene-v2-connector-path.ts';
import { createFoxholeSpatialProjection, type FoxholeSpatialPoint } from './scene-v2-spatial-transforms.ts';
import type { FoxholeSceneV2SplineConnectorData } from './scene-v2-spline-connectors.ts';

export const FOXHOLE_PLACEMENT_WARNING_SETTING_ID = 'nixie.foxhole-planner.debug.placementWarnings';
export const FOXHOLE_FOUNDATION_SUPPORT_SETTING_ID = 'nixie.foxhole-planner.debug.foundationSupport';
export const MAX_FOXHOLE_FOUNDATION_MARKERS = 96;
const MAX_FOUNDATION_NEIGHBORS = 32;
const FOOTPRINT_CELL_SIZE = 320;
const MAX_CELLS_PER_FOOTPRINT = 64;

// Native procedural support footprints use UseAreaBox with the blueprint's ProceduralUseVolumeFactor.
const proceduralSupportFactors = new Map([
    ['facilityvehiclefactory1', 1],
    ['facilityvehiclefactory2', 1],
    ['facilitymodificationcenter', 1],
    ['facilitycatwalkstairs', 1],
    ['facilitycatwalkplatform', 1.05], // Inherited from the native Structure constructor.
    ['facilitycrane', 1],
    ['rocketsite', 1],
    ['powerbox', 0.666667],
]);
const supportSamples = new WeakMap<readonly FoxholeSceneV2Point[], FoxholeSceneV2Point[]>();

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

// Midpoint of each rail's lateral bounds in the FoxWatch crane-track mesh, converted from metres.
export const FOXHOLE_CRANE_RAIL_OFFSET = 4.0587158203125 * 32;

export function foxholeSplineFoundationRule(asset: FoxholeSceneV2AssetMetadata | undefined) {
    switch (asset?.codeName?.toLowerCase()) {
        case 'cranerailtrackspline': return 'both-rails';
        case 'facilitycatwalkbridge': return 'both-ends';
        // BPFacilityPipeOverhead requires foundation and skips inner footprint checks.
        case 'facilitypipeoverhead': return 'both-ends';
        default: return isFoxholeFoundationTrack(asset) ? 'rail-path' : undefined;
    }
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
    if (typeof assetId === 'string') return lookup(assetId);
    const key = componentData(entity, 'nixie.foxhole-planner', 'spline-connector')?.foxholeKey;
    return typeof key === 'string' && (isTrenchConnector(key) || hasGroundSpan(key)) ? lookup(key) : undefined;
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
    if (isSpline(entity)) return foxholeSplineFoundationRule(asset) ? 'subject' : undefined;
    if (foxholeFoundationBuildSurfaces(asset).length) return appearance?.blueprint ? undefined : 'neighbor';
    return requiresFoundationSupport(asset) ? 'subject' : undefined;
}

function footprintPointKey(x: number, y: number): string {
    return `${Math.round(x * 1e6)},${Math.round(y * 1e6)}`;
}

function footprintGridPoints(polygon: readonly FoxholeSceneV2Point[], columns: readonly number[], rows: readonly number[]) {
    const samples: FoxholeSceneV2Point[] = [];
    const seen = new Set<string>();
    const add = (x: number, y: number) => {
        const key = footprintPointKey(x, y);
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

function foundationSupportPoints(polygon: readonly FoxholeSceneV2Point[]) {
    const cached = supportSamples.get(polygon);
    if (cached) return cached;
    const { minX, maxX, minY, maxY } = pointBounds(polygon)!;
    const x = (minX + maxX) / 2;
    const y = (minY + maxY) / 2;
    const isRectangle = polygon.length === 4 && polygon.every(point =>
        (point.x === minX || point.x === maxX) && (point.y === minY || point.y === maxY));
    // The game's rectangular footprint path probes the corners, center, and halfway from center to each edge.
    const points = isRectangle ? [...polygon, { x, y },
        { x: (minX + x) / 2, y }, { x: (maxX + x) / 2, y },
        { x, y: (minY + y) / 2 }, { x, y: (maxY + y) / 2 }]
        : footprintGridPoints(polygon, [minX, x, maxX], [minY, y, maxY]);
    supportSamples.set(polygon, points);
    return points;
}

interface FoxholePlacementSceneEntry {
    entity: NixieComponentEntitySnapshotV1;
    asset?: FoxholeSceneV2AssetMetadata;
    spline: boolean;
    bounds?: FoxholePlacementBounds;
    world?: FoxholeSceneV2Matrix;
    local?: ReturnType<typeof localFootprint>;
    polygons?: FoxholeSceneV2Point[][];
    foundationHeightAt?: ReturnType<typeof foxholeFoundationSurfaceAt> | null;
    levelDecks?: FoxholeLevelFoundationDeck[];
    cellKeys: string[];
    lastQuery?: number;
}

function bunkerSocketPosition(entry: FoxholePlacementSceneEntry, name: unknown) {
    const key = normalizeFoxholeBuildSocketName(name).toLowerCase();
    const socket = entry.asset?.buildSockets?.find(candidate => normalizeFoxholeBuildSocketName(candidate.name).toLowerCase() === key);
    return socket && entry.world && transformFoxholeSceneV2Point(entry.world, socket.x, socket.y);
}

// A drag preview can retain the old socket links until the transform is finalized.

function connectedStructurePairs(entities: readonly NixieComponentEntitySnapshotV1[], entries: ReadonlyMap<string, FoxholePlacementSceneEntry>): Map<string, Set<string>> {
    const connected = new Map(entities.map(entity => [entity.entityId, new Set<string>()]));
    for (const entity of entities) {
        // A placed trench span may only carry the endpoint references.
        const span = componentData(entity, 'nixie.foxhole-planner', 'spline-connector');
        if (span && typeof span.foxholeKey === 'string' && (isTrenchConnector(span.foxholeKey) || hasGroundSpan(span.foxholeKey))) {
            for (const role of ['start', 'end']) {
                const id = span[role + 'AttachmentNodeId'];
                if (typeof id !== 'string' || !span[role + 'AttachmentSocketName'] || !connected.has(id)) continue;
                connected.get(entity.entityId)!.add(id);
                connected.get(id)!.add(entity.entityId);
            }
        }
        const attachments = componentData(entity, 'nixie.foxhole-planner', 'socket-attachments')?.attachments;
        if (!Array.isArray(attachments)) continue;
        for (const link of attachments) {
            if (!link || typeof link !== 'object' || Array.isArray(link)
                || typeof link.targetEntityId !== 'string' || link.targetEntityId === entity.entityId
                || typeof (link.localSocketName ?? link.socketName) !== 'string'
                || typeof link.targetSocketName !== 'string') continue;
            const target = connected.get(link.targetEntityId);
            if (!target) continue;
            const sourceEntry = entries.get(entity.entityId);
            const targetEntry = entries.get(link.targetEntityId);
            if (sourceEntry?.asset?.isBunker && targetEntry?.asset?.isBunker && !sourceEntry.spline && !targetEntry.spline) {
                const a = bunkerSocketPosition(sourceEntry, link.localSocketName ?? link.socketName);
                const b = bunkerSocketPosition(targetEntry, link.targetSocketName);
                if (!a || !b || Math.hypot(a.x - b.x, a.y - b.y) > FOXHOLE_BOARD_UNITS_PER_METRE / 1000) continue;
            }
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

// FoxWatch exports these native box components even when the legacy
// footprint is a copy of UseAreaBox. Extents are half-sizes in centimetres.
function buildSitePolygons(asset: FoxholeSceneV2AssetMetadata) {
    if (asset.category !== 'bunker') return [];
    const volumes = asset.structureVolumes ?? [];
    const overlap = volumes.filter(v => v.label.replace(/\s/g, '').split('_')[0]?.match(/^BuildsiteOverlapBlock\d*$/i));
    const boxes = overlap.length ? overlap : volumes.filter(v => v.label === 'Obstruction Check');
    return foxholeFootprintPolygons({ footprintPolygons: boxes.map(v => {
        const angle = v.rotation * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle);
        return { shape: [[-1,-1],[1,-1],[1,1],[-1,1]].flatMap(([dx,dy]) => [
            (v.x + dx! * v.width * c - dy! * v.length * s) / 100,
            (v.y + dx! * v.width * s + dy! * v.length * c) / 100,
        ]) };
    }) });
}

function localFootprint(asset: FoxholeSceneV2AssetMetadata) {
    const cached = localFootprintCache.get(asset);
    if (cached) return cached;
    const footprints = asset.footprintPolygons ?? [];
    const authored = footprints.filter(polygon => polygon.source ? polygon.source === 'dedicated'
        : foxholeFootprintHelpers(polygon, asset).length === 0);
    const collision = footprints.filter(polygon => polygon.source === 'collision');
    // Native mask bits have no verified mapping to Planner structures. Keep masked
    // footprints out of generic obstruction warnings until their targets are known.
    const obstruction = foxholeFootprintPolygons({ footprintPolygons: (asset.isBunker ? authored : [...authored, ...collision]).filter(polygon =>
        polygon.bCheckForObstructions !== false && !polygon.ignoreMask) });
    const landscape = authored.filter(polygon => polygon.bCheckForLandscape === true);
    const needsSupport = requiresFoundationSupport(asset);
    // Unmarked collision outlines in a packed catalog must not override procedural support.
    const supportFootprints = landscape;
    const factor = proceduralSupportFactors.get(asset.codeName?.toLowerCase() ?? '');
    if (needsSupport && !supportFootprints.length && factor !== undefined) {
        const useArea = asset.structureVolumes?.find(volume => volume.category === 'useArea');
        const footprint = useArea && asset.footprintPolygons?.find(polygon => foxholeFootprintMatchesVolume(polygon, useArea));
        if (useArea && footprint) {
            const shape = footprint.shape.map((coordinate, index) => {
                const origin = (index % 2 === 0 ? useArea.x : useArea.y) / 100;
                return origin + (coordinate - origin) * factor;
            });
            supportFootprints.push({ ...footprint, shape });
        }
    }
    if (needsSupport && !supportFootprints.length) {
        supportFootprints.push(...authored.filter(polygon => polygon.bCheckForLandscape !== false));
    }
    const supportPolygons = needsSupport ? foxholeFootprintPolygons({ footprintPolygons: supportFootprints }) : [];
    const foundationSurfaces = foxholeFoundationBuildSurfaces(asset).map(surface => surface.polygon);
    let polygons = obstruction.length ? obstruction : foundationSurfaces;
    if (!polygons.length) polygons = buildSitePolygons(asset);
    // In legacy catalogs these ground footprints coincide with helper boxes.
    // Keep the larger interaction halo out of terrain and overlap checks.
    const defense = asset.codeName?.toLowerCase();
    polygons = !polygons.length && asset.category === 'defense'
        && (defense === 'watchtower' || defense?.endsWith('pillbox'))
        ? foxholeFootprintPolygons({ footprintPolygons: footprints.filter(p => !p.source
            && p.bCheckForObstructions !== false && !p.ignoreMask && asset.structureVolumes?.some(v =>
                v.category === (defense === 'watchtower' ? 'other' : 'killVolume') && foxholeFootprintMatchesVolume(p, v))) })
        : polygons;
    if (!polygons.length && asset.isEmplacedWeapon) {
        // Gun bases may coincide with a use area. The extracted footprint is
        // still the occupied area, independent of the gun's interaction trigger.
        polygons = foxholeFootprintPolygons({ footprintPolygons: footprints.filter(p =>
            !p.source && !p.ignoreMask && p.bCheckForObstructions !== false) });
    }
    if (!polygons.length && (asset.landscapeHoles?.length || (asset.bunker && asset.model?.structuralProfile))) {
        // Cutouts are board units. Do not use interaction volumes as walls.
        polygons = structuralGroundCutouts(asset, new Set()).map(({ polygon }) =>
            Array.from({ length: polygon.length / 2 }, (_, i) => ({ x: polygon[i * 2]!, y: polygon[i * 2 + 1]! })));
    }
    // Bunker inlet hulls supplement the room cutout. Using one as the entire
    // footprint would let other structures overlap the room itself.
    if (asset.isBunker && collision.length) {
        polygons = polygons.concat(foxholeFootprintPolygons({ footprintPolygons: collision.filter(polygon =>
            polygon.bCheckForObstructions !== false && !polygon.ignoreMask) }));
    }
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

// FoxWatch rounds footprints to millimetres. A rotated corner can intrude
// by a fraction of that precision even when all neighboring sockets line up.
function touchesBunkerEdge(a: readonly FoxholeSceneV2Point[], b: readonly FoxholeSceneV2Point[]): boolean {
    const tolerance = FOXHOLE_BOARD_UNITS_PER_METRE / 1000;
    return a.some((start, i) => {
        const end = a[(i + 1) % a.length]!;
        const nx = start.y - end.y, ny = end.x - start.x;
        const length = Math.hypot(nx, ny);
        if (!length) return false;
        const project = (point: FoxholeSceneV2Point) => (point.x - start.x) * nx + (point.y - start.y) * ny;
        const left = a.map(project), right = b.map(project);
        return Math.min(Math.max(...left), Math.max(...right)) - Math.max(Math.min(...left), Math.min(...right)) <= tolerance * length;
    });
}

function worldFootprints(entry: FoxholePlacementSceneEntry): FoxholeSceneV2Point[][] {
    return entry.polygons ??= entry.local?.polygons.map(polygon => worldPolygon(entry, polygon)) ?? [];
}

export function foxholeTerrainSubject(entity: NixieComponentEntitySnapshotV1,
    assets: ReadonlyMap<string, FoxholeSceneV2AssetMetadata>): boolean {
    const asset = entityAsset(entity, id => assets.get(id));
    if (!asset || asset.isVehicle || asset.isItem || asset.isDestroyed || asset.isBreached) return false;
    const appearance = componentData(entity, 'nixie.foxhole-planner', 'appearance');
    if (appearance?.destroyed || appearance?.packaged) return false;
    if (isSpline(entity)) return isTrenchConnector(asset.codeName) || hasGroundSpan(asset.codeName.toLowerCase());
    return Boolean(harvestRangeFor(asset.requiredResourceFieldCodeName) || harvestRangeFor(asset.codeName)
        || localFootprint(asset).polygons.length || asset.landscapeHoles?.length
        || (asset.bunker && asset.model?.structuralProfile));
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
    // Resolve the same local endpoints and end caps as the 3D trench renderer.
    // Share a projection across connectors, including their socket targets.
    let projection: ReturnType<typeof createFoxholeSpatialProjection> | undefined;
    let context: NixieEntityRendererContextV1 | undefined;
    let catalog: Record<string, FoxholeSceneV2AssetMetadata> | undefined;
    const connectedSpans = new Set<string>();
    function connectorPolygons(entry: FoxholePlacementSceneEntry) {
        const { entity, asset } = entry;
        if (!asset || asset.isDestroyed || asset.isBreached) return undefined;
        const appearance = componentData(entity, 'nixie.foxhole-planner', 'appearance');
        if (appearance?.destroyed || appearance?.packaged) return undefined;
        if (!isTrenchConnector(asset.codeName) && !hasGroundSpan(asset.codeName.toLowerCase())) return undefined;
        const input = componentData(entity, 'nixie.foxhole-planner', 'spline-connector') as unknown as FoxholeSceneV2SplineConnectorData;
        context ??= { contractVersion: 1, entities: [...entities] };
        projection ??= createFoxholeSpatialProjection(entities);
        if (!catalog) {
            catalog = {};
            for (const item of entities) {
                const key = entityAsset(item, lookup);
                const id = componentData(item, 'nixie.foxhole-planner', 'asset')?.assetId
                    ?? componentData(item, 'nixie.foxhole-planner', 'spline-connector')?.foxholeKey;
                if (key && typeof id === 'string') catalog[id] = key;
            }
        }
        const planar = resolveFoxholeSceneV2SplineAttachments(entity, input, context, catalog, matrices);
        const data = resolveSpatialAttachments(entity, planar, context, catalog, projection);
        const { start, end } = foxholeSceneV2ConnectorEndpoints(data);
        if (Math.hypot(end.x - start.x, end.y - start.y) < 1e-6) return undefined;
        if (hasGroundSpan(data.foxholeKey)) {
            const frame = projection;
            const polygons = groundSpanPolygons(data, asset);
            return polygons.length ? polygons.map(polygon => polygon.map(p => {
                const [x, y] = frame.toWorld(entity, [p.x, p.y, p.z]);
                return { x, y };
            })) : undefined;
        }
        const { back, front } = trenchConnectedEnds(data);
        if (back && front) connectedSpans.add(entity.entityId);
        const polygon = trenchFloorPolygon(start, end, sceneV2TrenchLayers(asset), back, front);
        const frame = projection;
        return [polygon.map(p => {
            const [x, y] = frame.toWorld(entity, [p.x, p.y, 0]);
            return { x, y };
        })];
    }

    const largeFootprints: FoxholePlacementSceneEntry[] = [];
    for (const entity of entities) {
        const asset = entityAsset(entity, lookup);
        const world = matrices.get(entity.entityId);
        const spline = isSpline(entity);
        const local = asset && world && !asset.isVehicle && !asset.isItem && !spline ? localFootprint(asset) : undefined;
        const connector = spline && world ? connectorPolygons({ entity, asset, spline, world, cellKeys: [] }) : undefined;
        const bounds = connector ? pointBounds(connector.flat()) : local?.bounds && world ? worldBounds(local.bounds, world) : undefined;
        const cellKeys = bounds ? footprintCells(bounds) : [];
        const entry: FoxholePlacementSceneEntry = { entity, asset, spline, bounds, world, local, cellKeys };
        if (connector) entry.polygons = connector;
        entries.set(entity.entityId, entry);
        if (!bounds) continue;
        if (!cellKeys.length) largeFootprints.push(entry);
        for (const key of cellKeys) {
            const bucket = cells.get(key);
            if (bucket) bucket.push(entry);
            else cells.set(key, [entry]);
        }
    }
    const connected = connectedStructurePairs(entities, entries);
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

    function state(entry: FoxholePlacementSceneEntry, firstOverlapOnly = false, onSample?: SupportSampleVisitor): FoxholeStructurePlacementState {
        const requiresFoundation = requiresFoundationSupport(entry.asset);
        if (!entry.asset || entry.asset.isVehicle || entry.asset.isItem || (entry.spline && !entry.polygons)) {
            return { overlapEntityIds: [], requiresFoundation, foundationSupported: !requiresFoundation };
        }
        if (!entry.bounds) {
            return { overlapEntityIds: [], requiresFoundation, foundationSupported: true };
        }
        const isFoundation = entry.asset.category === 'foundation';
        const attached = connected.get(entry.entity.entityId);
        const overlapEntityIds: string[] = [];
        const foundationEntries: FoxholePlacementSceneEntry[] = [];
        for (const candidate of nearby(entry)) {
            if (candidate === entry || !candidate.asset) continue;
            if (requiresFoundation && candidate.local?.foundationSurfaces.length && isFoxholeFoundationUsable(candidate.entity)) {
                foundationEntries.push(candidate);
            }
            // An emplacement is a floor for its gun. Two weapons still collide.
            if ((entry.asset.supportsEmplacedStructures && candidate.asset.isEmplacedWeapon)
                || (entry.asset.isEmplacedWeapon && candidate.asset.supportsEmplacedStructures)) continue;
            if (!boundsOverlap(entry.bounds, candidate.bounds) || isFoundation !== (candidate.asset.category === 'foundation') || attached?.has(candidate.entity.entityId)) continue;
            const bunkerPair = entry.asset.isBunker && candidate.asset.isBunker;
            if (worldFootprints(entry).some(subject => worldFootprints(candidate).some(polygon =>
                foxholePolygonsOverlap(subject, polygon) && !(bunkerPair
                    && (touchesBunkerEdge(subject, polygon) || touchesBunkerEdge(polygon, subject)))))) {
                overlapEntityIds.push(candidate.entity.entityId);
                if (firstOverlapOnly) return { overlapEntityIds, requiresFoundation, foundationSupported: !requiresFoundation };
            }
        }
        let foundationSupported = !requiresFoundation;
        if (requiresFoundation && entry.world) {
            const projection = spatialProjection ??= createFoxholeSpatialProjection(entities);
            const surfaces = foundationEntries.flatMap(candidate => {
                if (candidate.foundationHeightAt === undefined) {
                    candidate.foundationHeightAt = foxholeFoundationSurfaceAt(candidate.entity, candidate.asset!, projection) ?? null;
                }
                return candidate.foundationHeightAt ? [candidate.foundationHeightAt] : [];
            });
            const touchesDeck = (local: FoxholeSceneV2Point, touchesSeam?: (point: FoxholeSpatialPoint) => boolean) => {
                const point = projection.toWorld(entry.entity, [local.x, local.y, 0]);
                const onDeck = surfaces.some(heightAt => {
                    const height = heightAt(point, undefined, point[2] + FOXHOLE_FOUNDATION_HEIGHT_TOLERANCE);
                    return height !== undefined && Math.abs(height - point[2]) <= FOXHOLE_FOUNDATION_HEIGHT_TOLERANCE;
                });
                const seam = !onDeck && touchesSeam?.(point) === true;
                const supported = onDeck || seam;
                onSample?.(local, supported, seam);
                return supported;
            };
            foundationSupported = true;
            const support = entry.local?.supportPolygons ?? [];
            for (const polygon of support) {
                let seams: ReturnType<typeof foxholeFoundationSeams> | undefined;
                const touchesSeam = ([x, y, z]: FoxholeSpatialPoint) => {
                    if (!seams) {
                        // A footprint has to reach both real decks before the strip between them can support it.
                        const worldFootprint = polygon.map(point => {
                            const [x, y] = projection.toWorld(entry.entity, [point.x, point.y, 0]);
                            return { x, y };
                        });
                        const levels = foundationEntries.flatMap(candidate =>
                            (candidate.levelDecks ??= projectFoxholeLevelFoundationDecks(candidate.entity, candidate.asset!, projection))
                                .filter(deck => foxholePolygonsOverlap(worldFootprint, deck.polygon)));
                        seams = foxholeFoundationSeams(levels);
                    }
                    return seams.some(seam => Math.abs(seam.elevation - z) <= FOXHOLE_FOUNDATION_HEIGHT_TOLERANCE
                        && foxholePointInPolygon({ x, y }, seam.polygon));
                };
                const seamQuery = foundationEntries.length > 1 ? touchesSeam : undefined;
                for (const point of foundationSupportPoints(polygon)) {
                    if (!touchesDeck(point, seamQuery)) {
                        if (!onSample) return { overlapEntityIds, requiresFoundation, foundationSupported: false };
                        foundationSupported = false;
                    }
                }
            }
            if (!support.length) {
                foundationSupported = touchesDeck({ x: 0, y: 0 });
            }
        }
        return { overlapEntityIds, requiresFoundation, foundationSupported };
    }
    return { entries, nearby, state, matrices, connectedSpans };
}

/** Project the foundation checks into entity-local overlay coordinates. */
export function inspectFoxholeStructureFoundationSupport(entity: NixieComponentEntitySnapshotV1,
    context: NixieEntityRendererContextV1, metadata: Record<string, FoxholeSceneV2AssetMetadata>) {
    if (!requiresFoundationSupport(entityAsset(entity, id => metadata[id]))) return;
    const { entries, state } = preparePlacementScene(context.entities, id => metadata[id]);
    const entry = entries.get(entity.entityId);
    if (!entry?.world) return;
    const grid = new Map<string, FoxholeFoundationSupportSample>();
    state(entry, false, ({ x, y }, supported, seam) => {
        const key = footprintPointKey(x, y);
        // Overlapping authored footprints can test the same spot. A failure on either footprint wins.
        if (!grid.has(key) || !supported) {
            grid.set(key, { point: [x, y, 0], supported, ...(seam ? { seam: true } : {}) });
        }
    });
    if (!grid.size) return;
    return { polygons: entry.local?.supportPolygons ?? [], samples: [...grid.values()] };
}

type PlacementCatalog = ReadonlyMap<string, FoxholeSceneV2AssetMetadata>;
type PlacementSnapshot = readonly NixieComponentEntitySnapshotV1[];
const prepareCatalogScene = (entities: PlacementSnapshot, assets: PlacementCatalog) =>
    preparePlacementScene(entities, id => assets.get(id));

/** Only the host supplies immutable snapshot arrays. Mutable callers use fresh geometry by default. */
export function createFoxholePlacementSnapshotCache(): typeof prepareCatalogScene {
    const snapshots = new WeakMap<PlacementSnapshot, { assets: PlacementCatalog; scene: ReturnType<typeof prepareCatalogScene> }>();
    return (entities, assets) => {
        const cached = snapshots.get(entities);
        if (cached?.assets === assets) return cached.scene;
        const scene = prepareCatalogScene(entities, assets);
        snapshots.set(entities, { assets, scene });
        return scene;
    };
}

/** Supply the trusted renderer with only foundations near the support checks. */
// Bunker walls read spline identity and build state in resolveStructureOccupiedTags.
// Socket names, buried connections and placement warnings remain on the subject.
export function bunkerSplineDependencyKey(subject: NixieComponentEntitySnapshotV1,
    neighbor: NixieComponentEntitySnapshotV1, assets: PlacementCatalog): string | undefined {
    const owner = 'nixie.foxhole-planner';
    const spline = componentData(neighbor, owner, 'spline-connector');
    if (!spline || isSpline(subject) || !entityAsset(subject, id => assets.get(id))?.isBunker) return;
    return JSON.stringify([componentData(neighbor, owner, 'asset')?.assetId, spline.foxholeKey,
        spline.blueprint, componentData(neighbor, owner, 'appearance')]);
}

export function prepareFoxholeFoundationSupportNeighbors(entities: readonly NixieComponentEntitySnapshotV1[],
    assets: PlacementCatalog, prepare = prepareCatalogScene): (entityId: string) => readonly string[] {
    const { entries, nearby } = prepare(entities, assets);
    return (id) => {
        const entry = entries.get(id);
        if (!entry?.world) return [];
        let bounds = entry.bounds;
        const splineRule = entry.spline && foxholeSplineFoundationRule(entry.asset);
        if (splineRule) {
            const data = componentData(entry.entity, 'nixie.foxhole-planner', 'spline-connector') as unknown as FoxholeSceneV2SplineConnectorData;
            const points = sampleFoxholeSceneV2Connector(data, entry.asset).points;
            if (!points.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))) return [];
            bounds = pointBounds(worldPolygon(entry, points));
        } else if (entry.spline || !requiresFoundationSupport(entry.asset)) return [];
        if (!bounds) return [];
        const margin = FOXHOLE_FOUNDATION_SEAM_WIDTH + (splineRule === 'both-rails' ? FOXHOLE_CRANE_RAIL_OFFSET : 0);
        const search = { minX: bounds.minX - margin, minY: bounds.minY - margin, maxX: bounds.maxX + margin, maxY: bounds.maxY + margin };
        return [...nearby({ ...entry, cellKeys: footprintCells(search) })]
            .filter(candidate => candidate !== entry && candidate.local?.foundationSurfaces.length && boundsOverlap(search, candidate.bounds))
            .slice(0, MAX_FOUNDATION_NEIGHBORS)
            .map(candidate => candidate.entity.entityId);
    };
}


export function foxholeCrossingSubject(entity: NixieComponentEntitySnapshotV1) {
    const data = componentData(entity, 'nixie.foxhole-planner', 'spline-connector') as unknown as FoxholeSceneV2SplineConnectorData | undefined;
    if (data) return isTrenchConnector(data.foxholeKey);
    const links = componentData(entity, 'nixie.foxhole-planner', 'socket-attachments')?.attachments;
    return Array.isArray(links) && links.length > 0;
}

// The attachment schema caps this at 128 entries. Preserve slot order without
// sending scene IDs or changing the authored network used for snapping.
export function foxholeRoadCrossingAttachments(entity: NixieComponentEntitySnapshotV1, crossings: ReadonlySet<string>) {
    const links = componentData(entity, 'nixie.foxhole-planner', 'socket-attachments')?.attachments;
    if (!Array.isArray(links)) return;
    const mask = links.map(link => link && typeof link === 'object' && !Array.isArray(link)
        && typeof link.targetEntityId === 'string' && crossings.has(link.targetEntityId) ? '1' : '0').join('');
    return mask.includes('1') ? mask : undefined;
}

export function collectFoxholeRoadCrossings(entities: readonly NixieComponentEntitySnapshotV1[],
    assets: PlacementCatalog, intersects: (polygon: readonly FoxholeSceneV2Point[]) => boolean, prepare = prepareCatalogScene) {
    const crossings = new Set<string>();
    if (!entities.some(entity => isTrenchConnector(componentData(entity, 'nixie.foxhole-planner', 'spline-connector')?.foxholeKey as string | undefined))) return crossings;
    const { entries, connectedSpans } = prepare(entities, assets);
    for (const id of connectedSpans) {
        if (entries.get(id)?.polygons?.some(intersects)) crossings.add(id);
    }
    return crossings;
}

// BPFortEmpT3.FortUpgrades supplies the family via FoxWatch conversionStructureIds.
// The decoded FortEmp, FortT3 and BPStructureDynamicData exports don't expose the
// native neighbor predicate. Replace these exceptions if FoxWatch gains that rule.
// https://foxhole.wiki.gg/wiki/Large_Structure_Foundation#Construction
// Planner accepts reported ramps, power connections, firing ports and ladders.
// Hearth (same Fort profile and obstruction extents as Ramp) and interior ports
// are Planner allowances pending confirmation of the native support rule.
const concreteSupports = new Set(['fortt3', 'fortcornert3', 'fortrampt3', 'fortfirepitt3', 'engineroomt3', 'ammoroomt3',
    'fortartillerysheltert3', 'fortflamet3', 'medicalroomt3']);

function allowsLargeStructure(entry: FoxholePlacementSceneEntry, center: boolean) {
    const asset = entry.asset;
    if (!asset || asset.isDestroyed || asset.isBreached) return false;
    const appearance = componentData(entry.entity, 'nixie.foxhole-planner', 'appearance');
    if (appearance?.destroyed || appearance?.breached || appearance?.packaged || (!center && appearance?.blueprint)) return false;
    const selections = componentData(entry.entity, 'nixie.foxhole-planner', 'modification')?.selections;
    return !Array.isArray(selections) || selections.every(selection => {
        if (center || !selection || typeof selection !== 'object' || Array.isArray(selection)
            || typeof selection.slotId !== 'string') return false;
        const slot = asset.modifications?.[selection.slotId];
        if (!slot) return false;
        if (slot.componentType === 'BPFortInfraModSlot_C') return true;
        const variant = selection.variantId;
        if (variant === 'powerconnection') {
            return slot.componentType === 'BPFortEngineRoomModSlot_C' && Boolean(slot.variants.powerconnection);
        }
        return (variant === 'firingport' || variant === 'interiorfiringport' || variant === 'ladder')
            && Boolean(slot.variants[variant]);
    });
}

// Compare live socket geometry, not authored links. A planner layout can be
// aligned by hand, and dragging a neighbor can leave its last link in the snapshot.
function hasConcreteRing(center: FoxholePlacementSceneEntry,
    nearby: (entry: FoxholePlacementSceneEntry) => Iterable<FoxholePlacementSceneEntry>,
    projection: ReturnType<typeof createFoxholeSpatialProjection>) {
    if (!allowsLargeStructure(center, true)) return false;
    const sockets = center.asset!.buildSockets;
    const front = sockets.find(s => normalizeFoxholeBuildSocketName(s.name) === 'FrontFortSocket');
    const right = sockets.find(s => normalizeFoxholeBuildSocketName(s.name) === 'RightFortSocket');
    if (!front || !right) return false;
    const at = (x: number, y: number) => projection.toWorld(center.entity, [x * front.x + y * right.x, x * front.y + y * right.y, 0]);
    const close = (a: FoxholeSpatialPoint, b: FoxholeSpatialPoint) =>
        Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) <= FOXHOLE_BOARD_UNITS_PER_METRE / 1000;
    const slots: { position: FoxholeSpatialPoint; seams: FoxholeSpatialPoint[] }[] = [];
    for (const x of [-2, 0, 2]) for (const y of [-2, 0, 2]) {
        if (!x && !y) continue;
        const seams: FoxholeSpatialPoint[] = [];
        if (x) seams.push(at(x / 2, y));
        if (y) seams.push(at(x, y / 2));
        slots.push({ position: at(x, y), seams });
    }
    const bounds = pointBounds(slots.map(({ position: [x, y] }) => ({ x, y })))!;
    for (const candidate of nearby({ ...center, cellKeys: footprintCells(bounds) })) {
        const asset = candidate.asset;
        if (!asset || !concreteSupports.has(asset.codeName?.toLowerCase()) || asset.tier !== center.asset!.tier) continue;
        const position = projection.toWorld(candidate.entity, [0, 0, 0]);
        const index = slots.findIndex(slot => close(position, slot.position));
        if (index < 0 || !allowsLargeStructure(candidate, false)) continue;
        const { seams } = slots[index]!;
        if (asset.codeName.toLowerCase() === 'fortcornert3' && seams.length !== 2) continue;
        // A triangular corner must expose both straight faces toward the ring.
        const faces = asset.buildSockets.filter(s => ['FrontFortSocket', 'BackFortSocket', 'LeftFortSocket', 'RightFortSocket']
            .includes(normalizeFoxholeBuildSocketName(s.name))).map(s => projection.toWorld(candidate.entity, [s.x, s.y, 0]));
        if (!seams.every(seam => faces.some(face => close(face, seam)))) continue;
        slots.splice(index, 1);
        if (!slots.length) return true;
    }
    return false;
}

export function collectFoxholeInvalidPlacements(entities: readonly NixieComponentEntitySnapshotV1[],
    assets: ReadonlyMap<string, FoxholeSceneV2AssetMetadata>,
    blocksPlacement?: (polygon: readonly FoxholeSceneV2Point[], subjectKind?: string) => boolean,
    mapSites?: () => readonly HarvestSite[], prepare = prepareCatalogScene): ReadonlySet<string> {
    const { entries, state, connectedSpans, nearby } = prepare(entities, assets);
    // Only this full-scene pass can prove a diagonal neighbor is missing.
    // Individual renderer contexts may contain only directly connected pieces.
    const foundation = assets.get('fortempt3');
    const centers = new Set(foundation ? [foundation.codeName, ...foundation.conversionStructureIds ?? []] : []);
    let projection: ReturnType<typeof createFoxholeSpatialProjection> | undefined;
    const invalid = new Set<string>();
    const sites: HarvestSite[] = [];
    const harvesters: Harvester[] = [];
    for (const [id, entry] of entries) {
        const { asset, world, entity } = entry;
        if (asset && world && (asset.requiredResourceFieldCodeName || harvestRangeFor(asset.codeName))
            && !asset.isDestroyed && !asset.isBreached) {
            const appearance = componentData(entity, 'nixie.foxhole-planner', 'appearance');
            if (!appearance?.packaged && !appearance?.destroyed
                && componentData(entity, 'nixie.foxhole-planner', 'asset')?.catalogId !== 'foxhole.icons') {
                const position = { x: world.tx, y: world.ty };
                if (asset.requiredResourceFieldCodeName) harvesters.push({ id, kind: asset.requiredResourceFieldCodeName, ...position });
                else if (asset.codeName) sites.push({ kind: asset.codeName, ...position });
            }
        }
        const placement = state(entry, true);
        // Only a connector attached at both ends qualifies for the road exemption.
        const kind = entry.spline && !connectedSpans.has(id) ? undefined : entry.asset?.codeName;
        if (placement.overlapEntityIds.length || !placement.foundationSupported
            || (entry.asset && centers.has(entry.asset.codeName)
                && !hasConcreteRing(entry, nearby, projection ??= createFoxholeSpatialProjection(entities)))
            || (blocksPlacement && foxholeTerrainSubject(entry.entity, assets) && worldFootprints(entry).some(p => blocksPlacement(p, kind)))) invalid.add(id);
    }
    if (harvesters.length) validateHarvesters(harvesters, [...sites, ...(mapSites?.() ?? [])], FOXHOLE_BOARD_UNITS_PER_METRE, invalid);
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
