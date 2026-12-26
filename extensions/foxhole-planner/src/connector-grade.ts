import { isFoxholeReferenceRoad, resolveConnectorBehavior } from './connector-behavior.ts';
import { samplePolylineArcLengthPoint, type ConnectorSplinePathSample } from './spline-ribbon-mesh.ts';

type Span = { foxholeKey: string; startZ?: number; endZ?: number };
type Inset = { startOffset?: number; endOffset?: number };

export function pipeInsets(config?: Inset) {
    return { startInset: config?.startOffset ?? 70.4, endInset: config?.endOffset ?? 70.4 };
}

// Socket metadata supplies yaw but no pitch. Keep a short level segment at
// each joint so the first and last sampled tangents are horizontal. Ease
// into a constant grade in the middle without overshoot or a sharp elbow.
const shoulder = 1 / 32;
function easedRise(fraction: number) {
    const t = (fraction - shoulder) / (1 - 2 * shoulder);
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    const blend = .2;
    const x = Math.min(t, 1 - t);
    const rise = (x < blend ? x * x / (2 * blend) : x - blend / 2) / (1 - blend);
    return t <= .5 ? rise : 1 - rise;
}

export function connectorGrade({ foxholeKey, startZ = 0, endZ = 0 }: Span, length: number, config?: Inset) {
    const flexible = foxholeKey === 'facilitypipe' || foxholeKey === 'facilitypipeoverhead'
        || resolveConnectorBehavior(foxholeKey).railTrack || foxholeKey === 'barbedwirespline'
        || foxholeKey === 'facilityroad' || isFoxholeReferenceRoad(foxholeKey);
    const { startInset, endInset } = foxholeKey === 'facilitypipeoverhead'
        ? pipeInsets(config) : { startInset: 0, endInset: 0 };
    const run = length - startInset - endInset;
    const curve = flexible && startZ !== endZ && run > 1e-6;
    const height = (distance: number) => {
        if (distance <= 0 || startZ === endZ) return startZ;
        if (distance >= length) return endZ;
        const fraction = curve ? easedRise((distance - startInset) / run) : distance / length;
        return startZ + (endZ - startZ) * fraction;
    };
    return { height, curve, startInset, run };
}

/** Preserve authored planar stations, supplement sparse ramps and respect the SDK point limit. */
export function spatialConnectorPath(data: Span, path: ConnectorSplinePathSample, config?: Inset) {
    const { height, curve, startInset, run } = connectorGrade(data, path.totalLength, config);
    let stations = path.lengths;
    if (curve && (startInset || stations.some((d, i) => i && d - stations[i - 1]! > run * shoulder))) {
        const extra = Array.from({ length: 33 }, (_, i) => startInset + run * i / 32)
            .filter(d => d > 1e-6 && d < path.totalLength - 1e-6);
        stations = [...stations, ...extra].sort((a, b) => a - b)
            .filter((d, i, all) => !i || d - all[i - 1]! > 1e-6);
    }
    if (stations.length > 512) {
        stations = Array.from({ length: 512 }, (_, i) => stations[Math.round(i * (stations.length - 1) / 511)]!);
    }
    const points = stations.flatMap((distance, index) => {
        const point = stations === path.lengths ? path.points[index]!
            : samplePolylineArcLengthPoint(path, distance)!;
        return [point.x, point.y, height(distance)];
    });
    return { points, stations };
}
