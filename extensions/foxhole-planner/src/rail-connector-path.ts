import { buildArcLengthTable } from '@nixiejs/extension-sdk/scene-v2';
import type { SplinePathEndpoint } from '@nixiejs/extension-sdk/scene-v2';
import type { ConnectorSplinePathSample } from './spline-ribbon-mesh.ts';
import type { FoxholeSceneV2AssetMetadata } from './scene-v2-asset-metadata.ts';
import type { FoxholeSceneV2SplineConnectorData } from './scene-v2-spline-connectors.ts';
import { usesBiarcRailPath } from './connector-behavior.ts';

type Point = Pick<SplinePathEndpoint, 'x' | 'y'>;
const EPSILON = 1e-8;
// Two arcs share their join and must fit the spatial plan's 512-point limit.
const MAX_SEGMENTS_PER_ARC = 255;

export function railPathMode(data: Pick<FoxholeSceneV2SplineConnectorData, 'foxholeKey'>): 'arc' | 'biarc' {
    return usesBiarcRailPath(data.foxholeKey) ? 'biarc' : 'arc';
}

/** RailZOffset in board units, or the exported railhead for crane tracks with no RailZOffset. */
export function railRunningSurfaceHeight(gauge: 'standard' | 'small' | 'crane', model?: FoxholeSceneV2AssetMetadata['model']): number {
    if (gauge === 'crane') return model ? model.offsetZ + model.height / 2 : 26.506 * 0.32;
    return (gauge === 'small' ? 20 : 36) * 0.32;
}

export function railUsesBothHeadings(data: Pick<FoxholeSceneV2SplineConnectorData, 'foxholeKey' | 'endAttachmentNodeId' | 'endFixedRailEnd'>): boolean {
    // A connected receiving socket supplies a second heading even for a track with no tangent handles.
    return railPathMode(data) === 'biarc' || Boolean(data.endAttachmentNodeId || data.endFixedRailEnd);
}

export function railSocketEndHeading(data: Pick<FoxholeSceneV2SplineConnectorData, 'foxholeKey' | 'endAttachmentNodeId' | 'endFixedRailEnd'>,
    start: SplinePathEndpoint, end: SplinePathEndpoint): number {
    return railUsesBothHeadings(data) ? end.rotation : railArcEndRotation(start, end);
}

/** Stop position drags at the plane through the first handle, perpendicular to its heading. */
export function clampRailEndpointForward(data: FoxholeSceneV2SplineConnectorData, role: 'start' | 'end', point: Point): Point {
    const anchorX = role === 'end' ? data.startX : data.endX;
    const anchorY = role === 'end' ? data.startY : data.endY;
    const sign = role === 'end' ? 1 : -1;
    const ux = Math.cos(data.startRotation) * sign, uy = Math.sin(data.startRotation) * sign;
    const dx = point.x - anchorX, dy = point.y - anchorY;
    const forward = dx * ux + dy * uy;
    const lateral = dy * ux - dx * uy;
    if (Math.abs(lateral) <= EPSILON && forward <= EPSILON) {
        // The projection has no direction on the boundary. Use the shortest forward straight span.
        return { x: anchorX + data.minLength * ux, y: anchorY + data.minLength * uy };
    }
    if (forward >= 0) return point;
    return { x: anchorX - lateral * uy, y: anchorY + lateral * ux };
}

/** The fixed endpoint owns the straight heading when the free end is near it. */
export function snapRailEndpointStraight(data: FoxholeSceneV2SplineConnectorData, role: 'start' | 'end',
    point: Point, alignment: number): (Point & { rotation: number }) | undefined {
    const movingEnd = role === 'end';
    const biarc = railPathMode(data) === 'biarc';
    const heading = movingEnd || !biarc ? data.startRotation : data.endRotation;
    const movingHeading = movingEnd ? data.endRotation : data.startRotation;
    if (biarc && Math.cos(movingHeading - heading) < alignment) return undefined;

    const anchorX = movingEnd ? data.startX : data.endX;
    const anchorY = movingEnd ? data.startY : data.endY;
    const sign = movingEnd ? 1 : -1;
    const ux = Math.cos(heading) * sign, uy = Math.sin(heading) * sign;
    const dx = point.x - anchorX, dy = point.y - anchorY;
    const forward = dx * ux + dy * uy;
    if (forward <= 0 || forward < Math.hypot(dx, dy) * alignment) return undefined;
    const length = Math.min(data.maxLength, Math.max(data.minLength, forward));
    return { x: anchorX + length * ux, y: anchorY + length * uy,
        rotation: biarc ? heading : movingHeading };
}

/** Match the equal-tangent-distance construction used by the preplaced rail exporter. */
function biarcJoin(start: SplinePathEndpoint, end: SplinePathEndpoint): Point {
    const ux = Math.cos(start.rotation), uy = Math.sin(start.rotation);
    const vx = Math.cos(end.rotation), vy = Math.sin(end.rotation);
    const dx = end.x - start.x, dy = end.y - start.y;
    const a = (ux - vx) ** 2 + (uy - vy) ** 2;
    const b = 2 * (dx * (ux + vx) + dy * (uy + vy));
    const c = dx * dx + dy * dy;
    const root = Math.sqrt(b * b + 4 * a * c);
    // For parallel tangents, the join of the equal arcs is the chord midpoint.
    const distance = a < EPSILON ? 0 : b < 0 ? (root - b) / (2 * a) : 2 * c / (root + b);
    return { x: (start.x + end.x + (ux - vx) * distance) / 2,
        y: (start.y + end.y + (uy - vy) * distance) / 2 };
}

function sampleArc(start: SplinePathEndpoint, end: Point): Point[] {
    const dx = end.x - start.x, dy = end.y - start.y;
    const ux = Math.cos(start.rotation), uy = Math.sin(start.rotation);
    const along = dx * ux + dy * uy, across = dy * ux - dx * uy;
    if (Math.abs(across) <= EPSILON * Math.max(1, Math.hypot(dx, dy))) {
        const steps = Math.max(1, Math.min(MAX_SEGMENTS_PER_ARC, Math.ceil(Math.hypot(dx, dy) / 4)));
        return [...Array.from({ length: steps }, (_, i) => ({
            x: start.x + dx * i / steps, y: start.y + dy * i / steps,
        })), { x: end.x, y: end.y }];
    }
    const turn = 2 * Math.atan2(across, along);
    const radius = (dx * dx + dy * dy) / (2 * across);
    const steps = Math.max(2, Math.min(MAX_SEGMENTS_PER_ARC, Math.ceil(Math.max(Math.abs(turn) * 32, turn * radius / 4))));
    const points: Point[] = [{ x: start.x, y: start.y }];
    for (let index = 1; index < steps; index++) {
        const angle = turn * index / steps;
        const x = radius * Math.sin(angle), y = 2 * radius * Math.sin(angle / 2) ** 2;
        points.push({ x: start.x + x * ux - y * uy, y: start.y + x * uy + y * ux });
    }
    return [...points, { x: end.x, y: end.y }];
}

export function sampleRailConnectorPath(start: SplinePathEndpoint, end: SplinePathEndpoint, biarc: boolean): ConnectorSplinePathSample {
    let points: Point[];
    if (biarc && Math.hypot(end.x - start.x, end.y - start.y) > EPSILON) {
        const join = biarcJoin(start, end);
        points = [...sampleArc(start, join), ...sampleArc({ ...end, rotation: end.rotation + Math.PI }, join).reverse().slice(1)];
    } else {
        points = sampleArc(start, end);
    }
    const lengths = buildArcLengthTable(points);
    return { points, lengths, totalLength: lengths.at(-1) ?? 0 };
}

/** Heading at the free end of an arc defined by the first endpoint's heading and the chord. */
export function railArcEndRotation(start: SplinePathEndpoint, end: Point): number {
    const dx = end.x - start.x, dy = end.y - start.y;
    if (Math.hypot(dx, dy) <= EPSILON) return start.rotation;
    return 2 * Math.atan2(dy, dx) - start.rotation;
}
