import type { NixieSpatialPlanV1 } from '@nixiejs/extension-sdk/scene-v2';
import type { FoxholeSceneV2AssetMetadata, FoxholeSceneV2ConnectorMeshMetadata } from './scene-v2-asset-metadata.ts';
import type { FoxholeSceneV2SplineConnectorData } from './scene-v2-spline-connectors.ts';
import type { NixieSpatialEndpointBindingsV1 } from '@nixiejs/extension-sdk/scene-v2';
import legacyOrientation from './connector-orientations.json' with { type: 'json' };
import { resolveCenteredMeshConfigIntervalBoundaryDistances } from './interval-marker-distances.ts';
import { resolveWaterWallStations } from './water-wall-spline.ts';

type ModelPath = Extract<NixieSpatialPlanV1['nodes'][number], { kind: 'model-path'; }>;

// Mesh indices and socket origins from the existing FoxWatch GLBs. The useful
// meshes are baked into the model at its sample length, in Blueprint space.
export const fieldSpans = {
    fieldbridge: { deck: 2, pillars: [3, 4], ramps: [0, 1], sockets: [0, 128] },
    fieldpier: { deck: 0, pillars: [1, 2], ramps: [3, 4], sockets: [96, 208] },
} as const;

// Remove this FoxWatch supplement once the minimum catalog carries mesh orientation.
type MeshPitch = NonNullable<FoxholeSceneV2ConnectorMeshMetadata['orientation']> & { heightCm?: number };
const missingOrientation = new Map<string, MeshPitch[]>(Object.entries(legacyOrientation));

export function renderFoxholeStraightSpatialSpan(
    data: FoxholeSceneV2SplineConnectorData & {
        startZ?: number;
        endZ?: number;
        endpointBindings?: NixieSpatialEndpointBindingsV1;
    },
    asset?: FoxholeSceneV2AssetMetadata,
): NixieSpatialPlanV1 | undefined {
    const model = asset?.model;
    if (!model) return undefined;
    const start = { x: data.startX, y: data.startY };
    const end = { x: data.endX, y: data.endY };
    const length2D = Math.hypot(end.x - start.x, end.y - start.y);
    const startZ = data.startZ ?? 0;
    const endZ = data.endZ ?? 0;
    // Match the SDK's 3D path length exactly. Nested hypot can overshoot by one ULP.
    const length = Math.hypot(end.x - start.x, end.y - start.y, endZ - startZ);
    if (length2D < 1e-6) return undefined;

    const nodes: ModelPath[] = [];
    const common = {
        kind: 'model-path' as const, resourceId: model.resourceId, unitsPerMetre: 32,
        points: [start.x, start.y, startZ, end.x, end.y, endZ],
        ...(data.endpointBindings?.start || data.endpointBindings?.end ? { endpointBindings: data.endpointBindings } : {}),
    };
    const span = (id: string, meshIndex: number) => nodes.push({ ...common, id, meshIndex });
    const key = data.foxholeKey;
    const configs = asset.connector?.meshConfigs ?? [];
    const orientation = (index: number) => configs[index]?.orientation ?? missingOrientation.get(key)?.[index];
    const upright = (index: number) => {
        const pitch = orientation(index);
        return pitch?.fixedPitchEnabled && pitch.fixedPitchDeg === 0;
    };
    const distance3D = (distance: number) => distance >= length2D ? length : Math.min(length, distance * (length / length2D));
    const rigid = (id: string, meshIndex: number, sourceX: number, distances: number[], fixed = false) => {
        if (distances.length) {
            nodes.push({ ...common, id, meshIndex, ...(fixed ? { instanceAlignment: 'upright' as const } : {}), sourceOrigin: [sourceX, 0, 0],
                instances: distances.map(distance => ({ distance: distance3D(distance) })) });
        }
    };
    const atIntervals = (step: number, endInset: number) => Array.from({
        length: Math.min(512, Math.max(0, Math.floor((length2D - endInset) / step))),
    }, (_, index) => (index + 1) * step);

    // RampBack/Front and PillarBack/Front are rigid socket assemblies.
    // Keep them level at each socket independently of the span's attachment rules.
    const profile = Object.hasOwn(fieldSpans, key) ? fieldSpans[key as keyof typeof fieldSpans] : undefined;
    if (profile) {
        span('deck', profile.deck);
        for (const [index, role] of (['start', 'end'] as const).entries()) {
            const distance = role === 'start' ? 0 : length2D;
            rigid(role + '-pillar', profile.pillars[index]!, profile.sockets[index]!, [distance], true);
            const socket = role === 'start' ? data.startSocketName : data.endSocketName;
            const attached = data[role === 'start' ? 'startAttachmentNodeId' : 'endAttachmentNodeId']
                || (socket && data.socketAttachments?.[socket]);
            if (!attached) {
                rigid(role + '-ramp', profile.ramps[index]!, profile.sockets[index]!, [distance], true);
            }
        }
    } else if (key === 'facilitycatwalkbridge') {
        span('deck', 6);
        const step = asset.connector?.meshConfigs[1]?.interval || 74.08;
        rigid('cross-braces', 7, 0, [0, ...atIntervals(step, step)].slice(0, 512));
    } else if (/^wallsplinet[123]$/.test(key)) {
        const [wire, panel, support] = configs;
        if (startZ !== endZ && panel && panel.interval > 0 && length2D / panel.interval <= 510
            && support && support.interval > 0 && upright(1)) {
            // Match the centered planar bays. Crop the two partial panels at the
            // sockets while sampling each rigid piece at its visible midpoint.
            const boundaries = resolveCenteredMeshConfigIntervalBoundaryDistances(
                { interval: panel.interval / 0.32 }, length2D).map(marker => marker.distance);
            const edges = [0, ...boundaries, length2D];
            const dx = (end.x - start.x) / length2D, dy = (end.y - start.y) / length2D;
            const clipPolygons = [[start, end].flatMap((point, i) => {
                const side = (i ? 1 : -1) * panel.interval;
                return [point.x - dy * side, point.y + dx * side, point.x + dy * side, point.y - dx * side];
            })];
            nodes.push({ ...common, id: 'wall', meshIndex: 3, sourceOrigin: [panel.startOffset, 0, 0],
                instanceAlignment: 'upright', clipPolygons,
                instances: edges.slice(1).map((right, i) => {
                    const left = edges[i]!, width = right - left;
                    // Slide the unused portion outwards, behind the clip plane.
                    return { distance: distance3D((left + right) / 2),
                        offset: [(i ? 1 : -1) * (panel.interval - width) / 2, 0, 0] };
                }) });
            const wirePitch = orientation(0);
            const heightCm = wire?.relativeLocation?.[2] ?? missingOrientation.get(key)?.[0]?.heightCm;
            if (wire && wire.interval > 0 && length / wire.interval <= 512 && wirePitch?.applySlopeOffset && heightCm !== undefined) {
                // The source wire is already raised. Reapply that height vertically
                // in the inclined frame so the coil doesn't shift downhill.
                const height = heightCm * 0.32;
                const offset: [number, number, number] = [height * (endZ - startZ) / length, 0, height * length2D / length];
                nodes.push({ ...common, id: 'barbed-wire', meshIndex: 0, clipPolygons,
                    sourceOrigin: [wire.startOffset, 0, height],
                    instances: Array.from({ length: Math.ceil(length / wire.interval) },
                        (_, i) => ({ distance: i * wire.interval, offset })) });
            } else span('barbed-wire', 0);
            rigid('start-pillar', 5, 0, [0], upright(2));
            rigid('end-pillar', 6, 96, [length2D], upright(2));
            rigid('supports', 4, support.startOffset, boundaries, upright(2));
            return { contractVersion: 1, nodes };
        }
        span('wall', 3);
        span('barbed-wire', 0);
        rigid('start-pillar', 5, 0, [0]);
        rigid('end-pillar', 6, 96, [length2D]);
        const step = asset.connector?.meshConfigs[2]?.interval || 64;
        rigid('supports', 4, 64, atIntervals(step, step / 2));
    } else if (key === 'waterwallsplinet1') {
        const stations = resolveWaterWallStations(length2D, data.maxLength, asset.connector);
        if (!stations) return undefined;
        // FoxWatch bakes the first instance at each config's start offset.
        rigid('net', 0, stations.netOrigin, stations.nets, upright(0));
        rigid('start-buoy', 2, 0, [0], upright(1));
        rigid('buoys', 1, stations.buoyOrigin, stations.buoys, upright(1));
    } else if (key === 'cranerailtrackspline') {
        span('track', 0);
    }
    return nodes.length ? { contractVersion: 1, nodes } : undefined;
}
