import type { NixieComponentEntitySnapshotV1 as Entity } from '@nixiejs/extension-sdk/scene-v2';
import { RAIL_ENDPOINT_TOLERANCE } from './rail-path-sockets.ts';
import { connectorGrade } from './connector-grade.ts';
import { createFoxholeSpatialProjection, type FoxholeSpatialPoint } from './scene-v2-spatial-transforms.ts';
import { FOXHOLE_BOARD_UNITS_PER_METRE, foxholePointInPolygon } from './scene-v2-footprints.ts';
import { connectorSurfaceRule, railEndSample, outsideRailClearance } from './connector-surfaces.ts';
import { FOXHOLE_FOUNDATION_HEIGHT_TOLERANCE, foxholeFoundationSurfaceAt as foundationSurfaceAt } from './foundation-build-surfaces.ts';
import { foxholeFoundationSeams, projectFoxholeLevelFoundationDecks } from './foundation-support-seams.ts';
import { sampleFoxholeSceneV2Connector } from './scene-v2-connector-path.ts';
import type { FoxholeSceneV2SplineConnectorData } from './scene-v2-spline-connectors.ts';
import type { FoxholeSceneV2AssetMetadata } from './scene-v2-asset-metadata.ts';

type FoundationSurface = NonNullable<ReturnType<typeof foundationSurfaceAt>>;

export function sampleSupportSpan(points: FoxholeSpatialPoint[]): FoxholeSpatialPoint[] {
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

export function closestFoundationHeight(point: FoxholeSpatialPoint, surfaces: readonly FoundationSurface[],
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

// Sweep the centre and both edges of each footprint. Sample density is a Planner approximation.
export function craneSupportPoints(start: FoxholeSpatialPoint, end: FoxholeSpatialPoint,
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
    asset: FoxholeSceneV2AssetMetadata, entities: readonly Entity[], metadata: Record<string, FoxholeSceneV2AssetMetadata>,
    frame?: ReturnType<typeof createFoxholeSpatialProjection>): boolean {
    const rule = connectorSurfaceRule(asset);
    if (!rule) return true;
    const projection = frame ?? createFoxholeSpatialProjection(entities);
    const boundaryTolerance = rule.kind === 'rail-path' ? RAIL_ENDPOINT_TOLERANCE : undefined;
    const decks = entities.flatMap(entity => {
        if (entity.entityId === subject.entityId) return [];
        const assetId = entity.components.find(component => component.ownerId === 'nixie.foxhole-planner'
            && component.componentId === 'asset' && component.definitionAvailable)?.data.assetId;
        const asset = typeof assetId === 'string' ? metadata[assetId] : undefined;
        const surface = asset && foundationSurfaceAt(entity, asset, projection, boundaryTolerance);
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
        Math.abs(elevation - z) <= FOXHOLE_FOUNDATION_HEIGHT_TOLERANCE && foxholePointInPolygon({ x, y }, polygon, true, boundaryTolerance)));
}
