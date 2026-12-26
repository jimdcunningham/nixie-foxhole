import { connectorGrade } from './connector-grade.ts';
import type { NixieComponentEntitySnapshotV1 as Entity, NixieComponentJsonObjectV1, NixieTransformFinalizeRequestV1 as Request,
    NixieTransformFinalizeResultV1 as Result } from '@nixiejs/extension-sdk/scene-v2';
import assets from '#foxhole-scene-v2-assets';
import type { FoxholeModelLayerMetadata } from './model-layer-nodes.ts';
import { createFoxholeSpatialProjection, type FoxholeSpatialPoint } from './scene-v2-spatial-transforms.ts';
import { FOXHOLE_BOARD_UNITS_PER_METRE, foxholePointInPolygon } from './scene-v2-footprints.ts';
import { connectorSurfaceRule, railEndSample, outsideRailClearance } from './connector-surfaces.ts';
import { FOXHOLE_FOUNDATION_HEIGHT_TOLERANCE, foxholeFoundationBuildSurfaces,
    foxholeFoundationSurfaceAt as foundationSurfaceAt, isFoxholeFoundationUsable as usableFoundation } from './foundation-build-surfaces.ts';
import { FOXHOLE_FOUNDATION_SEAM_WIDTH, foxholeFoundationSeams,
    projectFoxholeLevelFoundationDecks } from './foundation-support-seams.ts';
import { foxholeAquaticWaterline } from './aquatic-placement.ts';
import { withFoxholeSceneV2TransformProposal } from './scene-v2-core-transforms.ts';
import { sampleFoxholeSceneV2Connector } from './scene-v2-connector-path.ts';
import type { FoxholeSceneV2SplineConnectorData } from './scene-v2-spline-connectors.ts';
import { isTrenchConnector } from './trench-connector.ts';
import { resolveConnectorBehavior } from './connector-behavior.ts';
import type { FoxholeSceneV2AssetMetadata } from './scene-v2-asset-metadata.ts';
import { normalizeFoxholeBuildSocketName } from './bunker-statistics-sockets.ts';
import type { FoxholeFoundationSupportSample } from './structure-placement.ts';

const data = (entity: Entity, owner: string, id: string) => entity.components.find(component =>
    component.ownerId === owner && component.componentId === id && component.definitionAvailable)?.data;
const planner = 'nixie.foxhole-planner';
const foundationAsset = (asset: FoxholeModelLayerMetadata) => asset.category === 'foundation' || /^Foundation/i.test(asset.codeName);

type ConnectorBindings = Partial<Record<`${'start' | 'end'}${'AttachmentNodeId' | 'FixedRailEnd' | 'Attachment'}`, unknown>>;

function connectorEndpointIsBound(connector: ConnectorBindings, end: 'start' | 'end') {
    return Boolean(connector[`${end}AttachmentNodeId`] || connector[`${end}FixedRailEnd`] || connector[`${end}Attachment`]);
}

function connectorSupportPoints(connector: NonNullable<ReturnType<typeof data>>, asset: FoxholeModelLayerMetadata,
    isSpline: boolean, freeEnd?: 'start' | 'end') {
    if (freeEnd) return [{ x: Number(connector[`${freeEnd}X`]), y: Number(connector[`${freeEnd}Y`]) }];
    if (isSpline) return sampleFoxholeSceneV2Connector(connector as unknown as FoxholeSceneV2SplineConnectorData,
        asset as FoxholeSceneV2AssetMetadata).points;
    const polyline = connector.points;
    return Array.isArray(polyline) ? polyline.flatMap((x, index) => index % 2 === 0 && typeof x === 'number'
        && typeof polyline[index + 1] === 'number' ? [{ x, y: polyline[index + 1] as number }] : []) : [];
}

function sampleSupportSpan(points: FoxholeSpatialPoint[]): FoxholeSpatialPoint[] {
    const lengths = points.slice(1).map(([x, y], index) => Math.hypot(x - points[index]![0], y - points[index]![1]));
    const spacing = Math.max(8, lengths.reduce((total, length) => total + length, 0) / 512);
    return [points[0]!, ...points.slice(1).flatMap((point, index) => {
        const start = points[index]!;
        const segments = Math.max(1, Math.ceil(lengths[index]! / spacing));
        return Array.from({ length: segments }, (_, step): FoxholeSpatialPoint => {
            const t = (step + 1) / segments;
            return [start[0] + (point[0] - start[0]) * t, start[1] + (point[1] - start[1]) * t,
                start[2] + (point[2] - start[2]) * t];
        });
    })];
}

type FoundationSurface = NonNullable<ReturnType<typeof foundationSurfaceAt>>;

function connectorDeckSampleSupported(surface: FoundationSurface, point: FoxholeSpatialPoint, deck: number, originZ: number): boolean {
    return Math.abs((surface(point) ?? Infinity) - deck) < 0.001 && Math.abs(point[2] - originZ) < 0.001;
}

function foundationTrackSupport(subject: Entity, worldPoints: readonly FoxholeSpatialPoint[], originZ: number,
    entities: readonly Entity[], metadata: Record<string, FoxholeSceneV2AssetMetadata>,
    projection: ReturnType<typeof createFoxholeSpatialProjection>, mixed: boolean, minimum?: number) {
    type Sample = 'deck' | 'seam' | 'unsupported';
    let best = { count: 0, elevation: originZ, samples: worldPoints.map((): Sample => 'unsupported') };
    const consider = (elevation: number, samples: Sample[]) => {
        const count = samples.filter(sample => sample !== 'unsupported').length;
        const preferred = minimum === undefined ? Math.abs(elevation - originZ) < Math.abs(best.elevation - originZ)
            : elevation > best.elevation;
        if (count > best.count || (count === best.count && preferred)) best = { count, elevation, samples };
    };
    if (!mixed && worldPoints.some(point => Math.abs(point[2] - originZ) >= 0.001)) return best;
    const decks: { entity: Entity; asset: FoxholeSceneV2AssetMetadata }[] = [];
    for (const entity of entities) {
        if (entity.entityId === subject.entityId) continue;
        const asset = metadata[String(data(entity, planner, 'asset')?.assetId)];
        const surface = asset && foundationSurfaceAt(entity, asset, projection);
        if (!surface) continue;
        decks.push({ entity, asset });
        const firstHeight = surface(worldPoints[0]!, minimum);
        const elevation = firstHeight ?? (minimum === undefined
            ? worldPoints.slice(1).map(point => surface(point)).find(height => height !== undefined) : undefined);
        if (elevation === undefined) continue;
        consider(elevation, worldPoints.map(point => mixed || connectorDeckSampleSupported(surface, point, elevation, originZ)
            ? 'deck' : 'unsupported'));
    }
    if (mixed || decks.length < 2 || best.count === worldPoints.length) return best;

    // An unbound foundation track can share the flat deck plane across a narrow gap.
    // Either end may reach the strip, but part of the track must reach a real slab.
    const margin = FOXHOLE_FOUNDATION_SEAM_WIDTH;
    const points = worldPoints.map(([x, y]) => ({ x, y }));
    const minX = Math.min(...points.map(point => point.x)) - margin;
    const maxX = Math.max(...points.map(point => point.x)) + margin;
    const minY = Math.min(...points.map(point => point.y)) - margin;
    const maxY = Math.max(...points.map(point => point.y)) + margin;
    const levels = decks.flatMap(({ entity, asset }) => projectFoxholeLevelFoundationDecks(entity, asset, projection))
        .filter(({ polygon, elevation }) => (minimum === undefined || elevation > minimum)
            && polygon.some(point => point.x >= minX) && polygon.some(point => point.x <= maxX)
            && polygon.some(point => point.y >= minY) && polygon.some(point => point.y <= maxY));
    for (const height of new Set(levels.map(deck => deck.elevation))) {
        const level = levels.filter(deck => Math.abs(deck.elevation - height) <= FOXHOLE_FOUNDATION_HEIGHT_TOLERANCE);
        const direct = points.map(point => level.some(deck => foxholePointInPolygon(point, deck.polygon)));
        if (!direct.some(Boolean)) continue;
        const seams = direct.every(Boolean) ? [] : foxholeFoundationSeams(level);
        consider(height, points.map((point, index) => direct[index] ? 'deck'
            : seams.some(seam => foxholePointInPolygon(point, seam.polygon)) ? 'seam' : 'unsupported'));
    }
    return best;
}

/** Inspect the same deck query and path samples used when a rail preview is raised onto a foundation. */
export function inspectFoxholeRailFoundationSupport(subject: Entity, spline: FoxholeSceneV2SplineConnectorData,
    asset: FoxholeSceneV2AssetMetadata, entities: readonly Entity[], metadata: Record<string, FoxholeSceneV2AssetMetadata>) {
    const startBound = connectorEndpointIsBound(spline, 'start');
    const endBound = connectorEndpointIsBound(spline, 'end');
    const mixed = startBound || endBound;
    const path = sampleFoxholeSceneV2Connector(spline, asset).points;
    const points = mixed ? [{ x: startBound ? spline.endX : spline.startX, y: startBound ? spline.endY : spline.startY }] : path;
    if (!points.length || !points.every(point => Number.isFinite(point.x) && Number.isFinite(point.y))) return;
    if (startBound && endBound) return { path, samples: [], summary: 'Both Ends Attached' };
    const projection = createFoxholeSpatialProjection(entities);
    const originZ = projection.toWorld(subject, [0, 0, 0])[2];
    const worldPoints = points.map(point => projection.toWorld(subject, [point.x, point.y, 0]));
    const best = foundationTrackSupport(subject, worldPoints, originZ, entities, metadata, projection, mixed);
    const samples: FoxholeFoundationSupportSample[] = worldPoints.map(([x, y], index) => ({
        point: projection.toLocal(subject, [x, y, best.elevation]), supported: best.samples[index] !== 'unsupported',
        ...(best.samples[index] === 'seam' ? { seam: true } : {}),
    }));
    return { path, samples, summary: mixed ? 'Free End Deck Support' : 'Rail Deck Support' };
}

// Sweep the centre and both edges of each footprint. Sample density is a Planner approximation.
function craneSupportPoints(start: FoxholeSpatialPoint, end: FoxholeSpatialPoint,
    rule: { offset: number; halfWidth: number }, world: (point: FoxholeSpatialPoint) => FoxholeSpatialPoint) {
    const dx = end[0] - start[0], dy = end[1] - start[1];
    const length = Math.hypot(dx, dy);
    if (!(length > 1e-8)) return [];
    return [-1, 1].flatMap(side => [-rule.halfWidth, 0, rule.halfWidth].flatMap(edge => {
        const scale = (side * rule.offset + edge) / length;
        return sampleSupportSpan([start, end].map(([x, y, z]) => world([x - dy * scale, y + dx * scale, z])));
    }));
}

/** Check the spline at its resolved placement height. */
export function hasFoxholePlacedSplineFoundationSupport(subject: Entity,
    spline: FoxholeSceneV2SplineConnectorData & { startZ: number; endZ: number; },
    asset: FoxholeSceneV2AssetMetadata, entities: readonly Entity[], metadata: Record<string, FoxholeSceneV2AssetMetadata>): boolean {
    const rule = connectorSurfaceRule(asset);
    if (!rule) return true;
    const projection = createFoxholeSpatialProjection(entities);
    const decks = entities.flatMap(entity => {
        if (entity.entityId === subject.entityId) return [];
        const asset = metadata[String(data(entity, planner, 'asset')?.assetId)];
        const surface = asset && foundationSurfaceAt(entity, asset, projection);
        return surface ? [{ entity, asset, surface }] : [];
    });
    if (!decks.length) return rule.kind === 'mixed-rail';
    const start: FoxholeSpatialPoint = [spline.startX, spline.startY, spline.startZ];
    const end: FoxholeSpatialPoint = [spline.endX, spline.endY, spline.endZ];
    const onDeck = ([x, y, z]: FoxholeSpatialPoint) => decks.some(({ surface }) => {
        const height = surface([x, y, z], undefined, z + FOXHOLE_FOUNDATION_HEIGHT_TOLERANCE);
        return height !== undefined && Math.abs(height - z) <= FOXHOLE_FOUNDATION_HEIGHT_TOLERANCE;
    });
    const points = [start, end].map(point => projection.toWorld(subject, point));
    if (rule.kind === 'mixed-rail') return points.every(point => {
        const deck = closestFoundationHeight(point, decks.map(entry => entry.surface));
        return deck === undefined || !outsideRailClearance(railEndSample(point, rule.limits), deck);
    });
    if (rule.kind === 'both-ends') return points.every(onDeck);

    if (rule.kind === 'both-rails') {
        const samples = craneSupportPoints(start, end, rule, point => projection.toWorld(subject, point));
        const cm = FOXHOLE_BOARD_UNITS_PER_METRE / 100;
        const above = (rule.limits?.MaxFootprintHeightAboveSurface ?? 0) * cm;
        const below = (rule.limits?.MaxFootprintDepthBelowSurface ?? 0) * cm;
        const supported = (point: FoxholeSpatialPoint) => decks.some(({ surface }) =>
            surface(point, point[2] - above - 1e-6, point[2] + below + 1e-6) !== undefined);
        return samples.length > 0 && samples.every(supported);
    }
    const path = sampleFoxholeSceneV2Connector(spline, asset);
    if (!(path.totalLength > 0)) return false;
    const { height } = connectorGrade(spline, path.totalLength);
    const samples = path.points.map(({ x, y }, index) => projection.toWorld(subject, [x, y,
        height(path.lengths[index]!)]));
    const supported = samples.map(onDeck);
    if (supported.every(Boolean)) return true;
    if (decks.length < 2 || !supported.some(Boolean)) return false;
    const seams = foxholeFoundationSeams(decks.flatMap(({ entity, asset }) => projectFoxholeLevelFoundationDecks(entity, asset, projection)));
    return samples.every(([x, y, z], index) => supported[index] || seams.some(({ polygon, elevation }) =>
        Math.abs(elevation - z) <= FOXHOLE_FOUNDATION_HEIGHT_TOLERANCE && foxholePointInPolygon({ x, y }, polygon)));
}

function foundationHeading(foundation: Entity, parent: Entity | undefined,
    projection: ReturnType<typeof createFoxholeSpatialProjection>): number | undefined {
    const toParent = (point: FoxholeSpatialPoint) => {
        const world = projection.toWorld(foundation, point);
        return parent ? projection.toLocal(parent, world) : world;
    };
    const [x, y] = toParent([0, 0, 0]);
    const [ax, ay] = toParent([1, 0, 0]);
    if (Math.hypot(ax - x, ay - y) >= 1e-6) return Math.atan2(ay - y, ax - x);
}

function foundationAtDragStart(position: unknown, entities: readonly Entity[], moving: ReadonlySet<string>,
    metadata: Record<string, FoxholeModelLayerMetadata>, projection: ReturnType<typeof createFoxholeSpatialProjection>): Entity | undefined {
    if (typeof position !== 'string') return;
    const coordinates = position.split(',').map(Number);
    if (coordinates.length !== 3 || !coordinates.every(Number.isFinite)) return;
    const start = coordinates as FoxholeSpatialPoint;
    let nearest: Entity | undefined;
    let closestDistance = 0.5;
    for (const entity of entities) {
        if (moving.has(entity.entityId) || !usableFoundation(entity)) continue;
        const floor = metadata[String(data(entity, planner, 'asset')?.assetId)];
        const elevation = floor && foundationSurfaceAt(entity, floor, projection)?.(start);
        if (elevation === undefined) continue;
        const distance = Math.abs(elevation - start[2]);
        if (distance >= closestDistance) continue;
        nearest = entity;
        closestDistance = distance;
    }
    return nearest;
}

function closestFoundationHeight(point: FoxholeSpatialPoint, surfaces: readonly FoundationSurface[],
    rest: readonly FoxholeSpatialPoint[] = []): number | undefined {
    let target: number | undefined;
    let distance = Infinity;
    for (const surface of surfaces) {
        const elevation = surface(point);
        if (elevation === undefined) continue;
        const delta = elevation - point[2];
        const gap = Math.abs(delta);
        if (!(gap < distance - 1e-6 || (target !== undefined && Math.abs(gap - distance) <= 1e-6 && elevation < target))) continue;
        if (!rest.every(sample => surfaces.some(at => Math.abs((at(sample) ?? Infinity) - sample[2] - delta) < 0.001))) continue;
        target = elevation;
        distance = gap;
    }
    return target;
}

const splineEnds = ['start', 'end'] as const;
type SplineEnd = typeof splineEnds[number];

function alignSplineEnds(subject: Entity, spline: FoxholeSceneV2SplineConnectorData,
    projection: ReturnType<typeof createFoxholeSpatialProjection>, surfaces: readonly FoundationSurface[],
    assetFor: (entity: Entity) => FoxholeModelLayerMetadata | undefined, result: Result): Result {
    const patches = new Map<string, NixieComponentJsonObjectV1>();
    const point = (geometry: FoxholeSceneV2SplineConnectorData, end: SplineEnd): FoxholeSpatialPoint =>
        [geometry[`${end}X`], geometry[`${end}Y`], geometry[`${end}Z`] ?? 0];
    const socket = (entity: Entity, geometry: FoxholeSceneV2SplineConnectorData, end: SplineEnd) =>
        normalizeFoxholeBuildSocketName(geometry[`${end}SocketName`]
            ?? (end === 'start' ? assetFor(entity)?.connector?.backSocketName : assetFor(entity)?.connector?.frontSocketName));
    const store = (entity: Entity, end: SplineEnd, local: FoxholeSpatialPoint, world: FoxholeSpatialPoint, height: number) => {
        if (Math.abs(height - world[2]) < 1e-6) return;
        const aligned = projection.toLocal(entity, [world[0], world[1], height]);
        if (!aligned.every(Number.isFinite)) return;
        const set = patches.get(entity.entityId) ?? {};
        for (const [axis, key] of ['X', 'Y', 'Z'].entries()) {
            if (Math.abs(aligned[axis]! - local[axis]!) >= 1e-6) set[end + key] = aligned[axis]!;
        }
        if (Object.keys(set).length) patches.set(entity.entityId, set);
    };
    for (const end of splineEnds) {
        const local = point(spline, end);
        if (!local.every(Number.isFinite)) continue;
        const world = projection.toWorld(subject, local);
        if (!connectorEndpointIsBound(spline, end)) {
            const height = closestFoundationHeight(world, surfaces);
            if (height !== undefined) store(subject, end, local, world, height);
            continue;
        }
        const peerId = spline[`${end}AttachmentNodeId`];
        const peer = peerId ? projection.entityById(peerId) : undefined;
        const other = peer ? data(peer, planner, 'spline-connector') as unknown as FoxholeSceneV2SplineConnectorData | undefined : undefined;
        const peerSocket = normalizeFoxholeBuildSocketName(spline[`${end}AttachmentSocketName`]);
        const ownSocket = socket(subject, spline, end);
        if (!peer || !other || !peerSocket || !ownSocket || isTrenchConnector(other.foxholeKey)
            || resolveConnectorBehavior(other.foxholeKey, assetFor(peer)?.connector).undergroundPipe) continue;
        const peerEnd = splineEnds.find(role => socket(peer, other, role) === peerSocket
            && other[`${role}AttachmentNodeId`] === subject.entityId
            && normalizeFoxholeBuildSocketName(other[`${role}AttachmentSocketName`]) === ownSocket);
        if (!peerEnd) continue;
        const peerLocal = point(other, peerEnd);
        if (!peerLocal.every(Number.isFinite)) continue;
        const peerWorld = projection.toWorld(peer, peerLocal);
        // Use one sample for the joint regardless of which side of the joint is selected.
        const joint: FoxholeSpatialPoint = [(world[0] + peerWorld[0]) / 2, (world[1] + peerWorld[1]) / 2, (world[2] + peerWorld[2]) / 2];
        const height = closestFoundationHeight(joint, surfaces);
        if (height === undefined) continue;
        store(subject, end, local, world, height);
        store(peer, peerEnd, peerLocal, peerWorld, height);
    }
    if (!patches.size) return result;
    return { ...result, transaction: { contractVersion: 1, transactionId: `foundation-${globalThis.crypto.randomUUID()}`,
        operations: [...patches].map(([entityId, set]) => ({ op: 'patch', entityId, componentId: 'spline-connector', set })) } };
}

/** Explicit alignment uses the nearest floor to the current world height. Equal distances prefer the lower floor. */
export function proposeFoxholeFoundationAlignment(request: Request, metadata = assets as Record<string, FoxholeModelLayerMetadata>): Result {
    const result: Result = { contractVersion: 1, transform: { x: request.transform.x, y: request.transform.y } };
    const { entities } = request.context;
    const projection = createFoxholeSpatialProjection(entities);
    const subject = projection.entityById(request.entityId);
    if (!subject) return result;
    const assetFor = (entity: Entity) => metadata[String(data(entity, planner, 'asset')?.assetId)];
    const asset = assetFor(subject);
    if (!asset || asset.isVehicle || asset.isItem) return result;
    const attachments = data(subject, planner, 'socket-attachments')?.attachments;
    const spline = data(subject, planner, 'spline-connector');
    const connector = spline ?? data(subject, planner, 'connector');
    // Rail-bed splines are cataloged as foundations, but lack a foundation floor of their own.
    if (foundationAsset(asset) && (!connector || foxholeFoundationBuildSurfaces(asset).length)) return result;
    const surfaces = entities.flatMap(entity => {
        const floor = assetFor(entity);
        const appearance = data(entity, planner, 'appearance');
        if (entity === subject || !floor || appearance?.destroyed || appearance?.packaged || appearance?.blueprint) return [];
        const surface = foundationSurfaceAt(entity, floor, projection);
        return surface ? [surface] : [];
    });
    if (!surfaces.length) return result;
    const origin = projection.toWorld(subject, [0, 0, 0]);
    let support = [origin];
    if (connector || asset.connector) {
        if (!connector || isTrenchConnector(asset.codeName)
            || resolveConnectorBehavior(asset.codeName, asset.connector).undergroundPipe) return result;
        const startBound = connectorEndpointIsBound(connector, 'start');
        const endBound = connectorEndpointIsBound(connector, 'end');
        if (spline) return alignSplineEnds(subject, spline as unknown as FoxholeSceneV2SplineConnectorData, projection, surfaces, assetFor, result);
        if (startBound || endBound || (Array.isArray(attachments) && attachments.length)) return result;
        const points = connectorSupportPoints(connector, asset, false);
        if (points.length < 2 || points.some(({ x, y }) => !Number.isFinite(x) || !Number.isFinite(y))) return result;
        const worldPoints = points.map(({ x, y }) => projection.toWorld(subject, [x, y, 0]));
        if (worldPoints.some(point => !point.every(Number.isFinite))) return result;
        support = sampleSupportSpan(worldPoints);
    } else if (Array.isArray(attachments) && attachments.some(attachment => {
        // Flexible connectors follow the moved structure, whereas rigid sockets own its XYZ.
        if (!attachment || typeof attachment !== 'object' || Array.isArray(attachment)
            || typeof attachment.targetEntityId !== 'string') return true;
        const target = projection.entityById(attachment.targetEntityId);
        return !target || !assetFor(target)?.connector;
    })) return result;
    const first = support[0]!;
    const target = closestFoundationHeight(first, surfaces, support.slice(1));
    if (target === undefined || Math.abs(target - first[2]) < 1e-6) return result;
    const parentId = data(subject, 'nixie.core', 'hierarchy')?.parentId;
    const parent = typeof parentId === 'string' ? projection.entityById(parentId) : undefined;
    const world: FoxholeSpatialPoint = [origin[0], origin[1], target + (origin[2] - first[2])];
    const [x, y, elevation] = parent ? projection.toLocal(parent, world) : world;
    return { contractVersion: 1, transform: { x, y, elevation } };
}

/** Vertical query against the authored BuildSurface collider. */
export function finalizeFoxholeSurfacePlacement(request: Request, metadata = assets as Record<string, FoxholeModelLayerMetadata>): Result {
    const result: Result = { contractVersion: 1, transform: { x: request.transform.x, y: request.transform.y } };
    const settings = request.context.settings;
    const rotationReference = request.interaction === 'transform' && settings?.['nixie.scene.rotationReference'] === true;
    if (!rotationReference && request.interaction !== 'placement' && request.interaction !== 'planar-translation') return result;
    const original = request.context.entities.find(entity => entity.entityId === request.entityId);
    if (!original) return result;
    const asset = metadata[String(data(original, 'nixie.foxhole-planner', 'asset')?.assetId)];
    const foundationSubject = asset && (asset.category === 'foundation' || /^Foundation/i.test(asset.codeName));
    const translating = request.interaction === 'planar-translation';
    if (!asset || (asset.isItem && !translating)) return result;
    const spline = data(original, planner, 'spline-connector');
    const connector = spline ?? data(original, planner, 'connector');
    // For this surface finalizer, Studio sends snappingEnabled: false while Shift is held.
    const alignRotation = (settings?.['nixie.foxhole-planner.foundation.snap-rotation'] === true) !== (request.snappingEnabled === false);
    if (rotationReference) {
        if (!alignRotation || foundationSubject || asset.isVehicle || connector || asset.connector) return result;
        const projection = createFoxholeSpatialProjection(request.context.entities);
        const origin = projection.toWorld(original, [0, 0, 0]);
        const floor = foundationAtDragStart(origin.join(','), request.context.entities, new Set([original.entityId]), metadata, projection);
        const heading = floor && foundationHeading(floor, undefined, projection);
        if (heading !== undefined) result.transform.rotation = heading;
        return result;
    }
    const dragging = translating && request.geometryGesture?.handleId === 'object-translation';
    const moving = new Set(request.movingEntityIds ?? [original.entityId]);
    // Rigid catwalk pieces have connector metadata for their sockets, but no editable path.
    if (!connector && asset.connector?.spline) return result;
    if (connector && translating && (['start', 'end'] as const).some(end => {
        if (!connectorEndpointIsBound(connector, end)) return false;
        if (connector[`${end}FixedRailEnd`]) return true;
        const link = connector[`${end}Attachment`];
        const target = connector[`${end}AttachmentNodeId`]
            ?? (link && typeof link === 'object' && !Array.isArray(link) ? link.nodeId : undefined);
        return !moving.has(String(target ?? ''));
    })) return result;
    if (connector && request.interaction === 'placement') {
        if (moving.size > 1) return result;
        const startBound = connectorEndpointIsBound(connector, 'start');
        const endBound = connectorEndpointIsBound(connector, 'end');
        if (startBound && endBound) return result;
        const mixed = startBound || endBound;
        // Only splines resolve a bound endpoint independently of the entity height.
        if (mixed && (!spline || request.geometryGesture?.handleId === 'start')) return result;
        const canSeatOnDeck = request.context.settings?.['nixie.scene.placeOnBuildings'] !== false
            && !isTrenchConnector(asset.codeName) && !resolveConnectorBehavior(asset.codeName, asset.connector).undergroundPipe;
        if (!canSeatOnDeck) return result;
        const subject = withFoxholeSceneV2TransformProposal(original, request.transform);
        const projection = createFoxholeSpatialProjection(request.context.entities.map(entity => entity === original ? subject : entity));
        const origin = projection.toWorld(subject, [0, 0, 0]);
        const parentId = data(subject, 'nixie.core', 'hierarchy')?.parentId;
        const parent = typeof parentId === 'string' ? projection.entityById(parentId) : undefined;
        const points = connectorSupportPoints(connector, asset, Boolean(spline), mixed ? startBound ? 'end' : 'start' : undefined);
        if (points.length < (mixed ? 1 : 2) || points.some(point => !Number.isFinite(point.x) || !Number.isFinite(point.y))) return result;
        const worldPoints = points.map(point => projection.toWorld(subject, [point.x, point.y, 0]));
        const minimum = mixed ? -Infinity : Math.max(origin[2], request.groundElevation ?? -Infinity);
        let height = minimum;
        const rule = spline && connectorSurfaceRule(asset);
        if (rule?.kind === 'rail-path') {
            const support = foundationTrackSupport(subject, worldPoints, origin[2], request.context.entities, metadata, projection, mixed, minimum);
            if (support.count === worldPoints.length) height = support.elevation;
        } else if (rule && !mixed) {
            const surfaces = request.context.entities.flatMap(entity => {
                const floor = metadata[String(data(entity, planner, 'asset')?.assetId)];
                const at = floor && foundationSurfaceAt(entity, floor, projection);
                return at ? [at] : [];
            });
            const span = connector as unknown as FoxholeSceneV2SplineConnectorData;
            const start: FoxholeSpatialPoint = [span.startX, span.startY, span.startZ ?? 0];
            const end: FoxholeSpatialPoint = [span.endX, span.endY, span.endZ ?? 0];
            const worldAt = (point: FoxholeSpatialPoint) => projection.toWorld(subject, point);
            const samples = rule.kind === 'both-rails' ? craneSupportPoints(start, end, rule, worldAt) : [worldAt(start), worldAt(end)];
            if (!samples.length) return result;
            // Legs may stand on separate slabs. A free mixed rail may have only one deck end.
            for (const at of surfaces) {
                const candidate = at(samples[0]!, height);
                if (candidate !== undefined && samples.every(point => surfaces.some(surface =>
                    connectorDeckSampleSupported(surface, point, candidate, origin[2])))) height = candidate;
            }
            if (height <= minimum && rule.kind === 'mixed-rail') {
                return alignSplineEnds(subject, span, projection, surfaces.map(at => point => at(point, minimum)),
                    () => asset, result);
            }
        } else {
            for (const foundation of request.context.entities) {
                const floor = metadata[String(data(foundation, planner, 'asset')?.assetId)];
                if (!floor || foundation === original) continue;
                const heightAt = foundationSurfaceAt(foundation, floor, projection);
                const deck = heightAt?.(worldPoints[0]!, height);
                if (heightAt && deck !== undefined && (mixed || worldPoints.every(point => connectorDeckSampleSupported(heightAt, point, deck, origin[2])))) height = deck;
            }
        }
        if (height <= minimum) return result;
        // Seat the path's reference point, then let spatial attachments resolve the bound end.
        const world: FoxholeSpatialPoint = [origin[0], origin[1], height + (origin[2] - worldPoints[0]![2])];
        const [x, y, elevation] = parent ? projection.toLocal(parent, world) : world;
        return { ...result, transform: { x, y, elevation } };
    }
    if (!translating && (asset.isVehicle || foundationSubject) && request.groundElevation === undefined) return result;
    if (request.geometryGesture && !dragging) return result;
    // Internal sockets retain the group's rigid pose. A stationary structure
    // connection owns XYZ; flexible connectors continue following their endpoints.
    for (const member of request.context.entities.filter(entity => moving.has(entity.entityId))) {
        const attachments = data(member, 'nixie.foxhole-planner', 'socket-attachments')?.attachments;
        if (Array.isArray(attachments) && attachments.some(attachment => {
            if (!attachment || typeof attachment !== 'object' || Array.isArray(attachment)) return false;
            if (moving.has(String(attachment.targetEntityId))) return false;
            const target = request.context.entities.find(entity => entity.entityId === attachment.targetEntityId);
            return !target || (!data(target, planner, 'connector') && !data(target, planner, 'spline-connector'));
        })) return result;
    }
    const subject = withFoxholeSceneV2TransformProposal(original, request.transform);
    const entities = request.context.entities.map(entity => entity.entityId === subject.entityId ? subject : entity);
    const projection = createFoxholeSpatialProjection(entities);
    const origin = projection.toWorld(subject, [0, 0, 0]);
    if (moving.size === 1 && request.snappingEnabled !== false && settings?.['foxhole.viewport.socketSnapping'] !== false
        && asset.isEmplacedWeapon) {
        let nearest = 96; // Three metres, inside the circular opening.
        let pad: FoxholeSpatialPoint | undefined;
        for (const candidate of entities) {
            const id = String(data(candidate, planner, 'asset')?.assetId);
            const host = metadata[id];
            const location = host?.emplacementLocation;
            if (!host?.supportsEmplacedStructures || !location || host.isDestroyed || host.isBreached) continue;
            const appearance = data(candidate, planner, 'appearance');
            if (appearance?.destroyed || appearance?.packaged) continue;
            const cm = 32 / 100;
            const center = projection.toWorld(candidate, [
                (location.x ?? 0) * cm, (location.y ?? 0) * cm, (location.z ?? 0) * cm,
            ]);
            const distance = Math.hypot(center[0] - origin[0], center[1] - origin[1]);
            if (distance < nearest) {
                // Saved projects have poses, not ownership links. Check in world space
                // so a grouped weapon still reserves its socket when the parent moves.
                const occupied = entities.some(other => {
                    if (moving.has(other.entityId)) return false;
                    const weapon = metadata[String(data(other, planner, 'asset')?.assetId)];
                    if (!weapon?.isEmplacedWeapon || weapon.isDestroyed) return false;
                    const state = data(other, planner, 'appearance');
                    if (state?.destroyed || state?.packaged) return false;
                    const at = projection.toWorld(other, [0, 0, 0]);
                    return Math.hypot(at[0] - center[0], at[1] - center[1]) < 96;
                });
                if (occupied) continue;
                nearest = distance;
                pad = center;
            }
        }
        if (pad) {
            const parentId = data(subject, 'nixie.core', 'hierarchy')?.parentId;
            const parent = entities.find(entity => entity.entityId === parentId);
            const [x, y, elevation] = parent ? projection.toLocal(parent, pad) : pad;
            return { ...result, transform: { x, y, elevation } };
        }
    }
    let surface = request.groundElevation ?? (moving.size > 1 ? origin[2] : 0);
    const members = moving.size > 1 ? entities.filter(entity => moving.has(entity.entityId)) : [subject];
    // The host's rigid-group support is measured at entity origins. In water,
    // compare the members' floating references instead of their hull bottoms.
    const water = request.waterElevation;
    const lowestOrigin = Math.min(...members.map(member => projection.toWorld(member, [0, 0, 0])[2]));
    const supportedByWater = water !== undefined && request.groundElevation !== undefined
        && Math.abs(request.groundElevation - (origin[2] + water - lowestOrigin)) < 0.01;
    let floatingSurface: number | undefined;
    if (supportedByWater) {
        const correction = Math.max(...members.map(member => {
            const memberAsset = metadata[String(data(member, 'nixie.foxhole-planner', 'asset')?.assetId)];
            const waterline = memberAsset && foxholeAquaticWaterline(memberAsset);
            return water - projection.toWorld(member, [0, 0, waterline ?? 0])[2];
        }));
        surface = floatingSurface = origin[2] + correction;
    }
    // During translation the deck is terrain under each moving origin.
    // Connector span checks are reserved for placement and validation.
    const supportedOrigins = members.filter(member => {
        if (translating) return true;
        const memberAsset = metadata[String(data(member, 'nixie.foxhole-planner', 'asset')?.assetId)];
        return memberAsset?.category !== 'foundation' && !/^Foundation/i.test(memberAsset?.codeName ?? '');
    }).map(member => projection.toWorld(member, [0, 0, 0]));
    let supportingFoundation: Entity | undefined;
    for (const foundation of supportedOrigins.length ? entities : []) {
        if (moving.has(foundation.entityId)) continue;
        const floor = metadata[String(data(foundation, 'nixie.foxhole-planner', 'asset')?.assetId)];
        const heightAt = floor && foundationSurfaceAt(foundation, floor, projection);
        if (!heightAt) continue;
        for (const memberOrigin of supportedOrigins) {
            const height = heightAt(memberOrigin, surface - origin[2] + memberOrigin[2]);
            if (height !== undefined) {
                surface = origin[2] + height - memberOrigin[2];
                supportingFoundation = foundation;
            }
        }
    }
    if ((asset.isVehicle || foundationSubject) && request.groundElevation === undefined && !supportingFoundation) return result;
    const parentId = data(subject, 'nixie.core', 'hierarchy')?.parentId;
    const parent = entities.find(entity => entity.entityId === parentId);
    let placement: [number, number, number] = [origin[0], origin[1], surface];
    const waterline = foxholeAquaticWaterline(asset);
    if (request.interaction === 'placement' && waterline !== undefined && floatingSurface !== undefined
        && Math.abs(surface - floatingSurface) < 0.01) {
        const reference = projection.toWorld(subject, [0, 0, waterline]);
        placement = [origin[0] - (reference[0] - origin[0]), origin[1] - (reference[1] - origin[1]), surface];
    }
    const local = parent ? projection.toLocal(parent, placement) : placement;
    result.transform = { x: local[0]!, y: local[1]!, elevation: local[2]! };
    if (supportingFoundation && moving.size === 1 && (request.interaction === 'placement' || dragging) && !asset.isVehicle && !asset.connector
        && alignRotation && settings?.['nixie.scene.placeOnBuildings'] !== false && usableFoundation(supportingFoundation)) {
        const heading = foundationHeading(supportingFoundation, parent, projection);
        if (heading !== undefined) {
            const startFoundation = dragging && foundationAtDragStart(settings?.['nixie.scene.dragStartPosition'], entities, moving, metadata, projection);
            // Older hosts don't supply the starting point. Keep their drag rotation unchanged.
            if (dragging && typeof settings?.['nixie.scene.dragStartPosition'] !== 'string') return result;
            if (dragging && !startFoundation) {
                const savedRotation = settings?.['nixie.scene.dragStartRotation'];
                const initial = typeof savedRotation === 'string' ? Number(savedRotation) : NaN;
                const startRotation = Number.isFinite(initial) ? initial : request.transform.rotation;
                // Enter along the nearest pad edge, then apply any deliberate turn made during the drag.
                const quarterTurn = Math.PI / 2;
                const relative = startRotation - heading;
                const edge = Math.round(relative / quarterTurn) * quarterTurn;
                const angle = heading + edge + (request.transform.rotation - startRotation);
                result.transform.rotation = Math.atan2(Math.sin(angle), Math.cos(angle));
                return result;
            }
            const startHeading = startFoundation ? foundationHeading(startFoundation, parent, projection) ?? 0 : 0;
            const delta = heading - startHeading;
            result.transform.rotation = request.transform.rotation + Math.atan2(Math.sin(delta), Math.cos(delta));
        }
    }
    return result;
}
