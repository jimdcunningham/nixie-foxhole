import { connectorGrade } from './connector-grade.ts';
import type { FoxholeSceneV2AssetMetadata, FoxholeSceneV2SplineFootprint } from './scene-v2-asset-metadata.ts';
import type { FoxholeSceneV2SplineConnectorData } from './scene-v2-spline-connectors.ts';
import { sampleFoxholeSceneV2Connector } from './scene-v2-connector-path.ts';
import { FOXHOLE_BOARD_UNITS_PER_METRE } from './scene-v2-footprints.ts';
import { samplePolylineArcLengthPoint } from './spline-ribbon-mesh.ts';

import { fieldSpans } from './scene-v2-straight-spans.ts';

const UNITS_PER_CM = FOXHOLE_BOARD_UNITS_PER_METRE / 100;
const MAX_PATH_FRAMES = 48;
export type Point = { x: number; y: number; z: number };
type Frame = Point & { tangent: number };
export type OutlineRole = 'box' | 'pairedBox' | 'span' | 'startBox' | 'endBox';
type Outline = { role: OutlineRole; points: Point[]; halfHeight: number; spine?: Point[]; capsuleRadius?: number };

function project(frame: Frame, along: number, lateral: number, height: number): Point {
    const cos = Math.cos(frame.tangent), sin = Math.sin(frame.tangent);
    return { x: frame.x + cos * along - sin * lateral, y: frame.y + sin * along + cos * lateral, z: frame.z + height };
}

function rectangle(frame: Frame, halfLength: number, halfWidth: number, halfHeight: number, vertical: number,
    role: 'startBox' | 'endBox'): Outline {
    return { role, halfHeight, points: [
        project(frame, -halfLength, -halfWidth, vertical), project(frame, halfLength, -halfWidth, vertical),
        project(frame, halfLength, halfWidth, vertical), project(frame, -halfLength, halfWidth, vertical),
    ] };
}

// Use the same sampled cross-section for debug outlines and placement.
function footprintOutlines(footprint: FoxholeSceneV2SplineFootprint, frameAt: (distance: number) => Frame,
    pathDistances: readonly number[], length: number): Outline[] {
    const fields = footprint.dimensionsCm;
    const cm = (value: number) => value * UNITS_PER_CM;
    const start = cm(fields.StartOffset ?? 0), end = length - cm(fields.EndOffset ?? 0);
    const vertical = cm(fields.VerticalOffset ?? 0);
    const profiles: Outline[] = [];
    const frames = (from: number, to: number) => {
        const interior = pathDistances.filter(distance => distance > from && distance < to);
        const count = Math.min(interior.length, MAX_PATH_FRAMES - 2);
        return [from, ...Array.from({ length: count }, (_, index) => interior[Math.floor(index * interior.length / count)]!), to].map(frameAt);
    };
    const sweep = (from: number, to: number, halfWidth: number, halfHeight: number, lateral: number, role: OutlineRole) => {
        const rounded = role === 'span';
        if (from >= to || halfWidth <= 0 || halfHeight <= 0) return;
        const path = frames(from, to);
        const left = path.map(frame => project(frame, 0, lateral - halfWidth, vertical));
        const right = path.map(frame => project(frame, 0, lateral + halfWidth, vertical)).reverse();
        // The capsule profile places the authored radius around each end of the sampled span.
        const cap = (frame: Frame, sign: 1 | -1) => rounded ? Array.from({ length: 7 }, (_, index) => {
            const angle = Math.PI * (index + 1) / 8;
            return project(frame, sign * Math.sin(angle) * halfWidth, lateral - sign * Math.cos(angle) * halfWidth, vertical);
        }) : [];
        profiles.push({ role, halfHeight, points: [...left, ...cap(path.at(-1)!, 1), ...right, ...cap(path[0]!, -1)],
            ...(rounded ? { spine: path.map(frame => project(frame, 0, lateral, vertical)), capsuleRadius: halfWidth } : {}) });
    };

    const shape = footprint.shape?.split('::').at(-1)?.toLowerCase();
    if (shape === 'capsule' || shape === 'capsulewithboxends') {
        if (fields.CapsuleRadius !== undefined && fields.CapsuleHalfHeight !== undefined) {
            sweep(start, end, cm(fields.CapsuleRadius), cm(fields.CapsuleHalfHeight), 0, 'span');
        }
        if (shape === 'capsulewithboxends') {
            const boxLength = fields.BoxEndLengthOverride ?? fields.Length;
            const boxHeight = fields.BoxEndHeightOverride ?? fields.Height;
            if (fields.Width !== undefined && fields.Width > 0 && boxLength !== undefined && boxLength > 0
                && boxHeight !== undefined && boxHeight > 0) {
                const boxZ = cm(fields.BoxEndVerticalOffset ?? fields.VerticalOffset ?? 0);
                for (const [distance, role] of [[0, 'startBox'], [length, 'endBox']] as const) {
                    profiles.push(rectangle(frameAt(distance), cm(boxLength) / 2, cm(fields.Width) / 2, cm(boxHeight) / 2, boxZ, role));
                }
            }
        }
    }
    if ((shape === 'box' || shape === 'dualboxes') && fields.Width !== undefined && fields.Length !== undefined
        && fields.Height !== undefined && fields.Length > 0) {
        const halfLength = cm(fields.Length) / 2;
        const offsets = shape === 'box' ? [0] : fields.DualBoxOffset === undefined ? [] : [-fields.DualBoxOffset, fields.DualBoxOffset];
        for (const offset of offsets) {
            sweep(start - halfLength, end + halfLength, cm(fields.Width) / 2, cm(fields.Height) / 2, cm(offset), shape === 'box' ? 'box' : 'pairedBox');
        }
    }
    return profiles;
}


type Volume = NonNullable<FoxholeSceneV2AssetMetadata['structureVolumes']>[number];
type Span = FoxholeSceneV2SplineConnectorData & { startZ?: number; endZ?: number };

export function splineVolumeGeometry(data: Span, asset: FoxholeSceneV2AssetMetadata,
    enabled: (volume: Volume) => boolean, footprints: readonly FoxholeSceneV2SplineFootprint[]) {
    const volumes = asset.structureVolumes ?? [];
    const path = sampleFoxholeSceneV2Connector(data, asset);
    if (path.totalLength <= 1e-6) return undefined;
    const { totalLength: length } = path;
    const { height } = connectorGrade(data, length, asset.connector?.meshConfigs[0]);
    const frameAt = (distance: number): Frame => {
        const along = Math.min(length, Math.max(0, distance));
        const point = samplePolylineArcLengthPoint(path, along)!;
        return { ...project({ ...point, z: height(along) }, distance - along, 0, 0), tangent: point.tangent };
    };

    // Older catalogs store ramp boxes in the same sample space as the meshes.
    // Rebase duplicate footprint boxes too, preserving any explicit component binding.
    const key = data.foxholeKey;
    const endpoint = (volume: typeof volumes[number]) => {
        if (volume.splineAnchor) return undefined;
        if (key === 'fieldbridge' || key === 'fieldpier') {
            // The pier's kill box belongs to FrontRamp even though it extends back over the deck.
            const frontRamp = key === 'fieldpier' && volume.category === 'killVolume';
            const distance = frontRamp || volume.x * UNITS_PER_CM >= fieldSpans[key].sockets[1] ? 1 : 0;
            return { ...volume, distance, x: volume.x - fieldSpans[key].sockets[distance] / UNITS_PER_CM };
        }
        // Pipe use areas already contain signed local offsets from their respective ends.
        if (key === 'facilitypipe' || key === 'facilitypipeoverhead' || key === 'facilitypipeunderground') {
            return { ...volume, distance: volume.x > 0 ? 1 : 0 };
        }
        if (key === 'trenchconnectorbuildsite' && Math.abs(volume.x) > 1) {
            return { ...volume, distance: volume.x > 0 ? 1 : 0, x: 0 };
        }
        return undefined;
    };
    const anchored = volumes.map(volume => {
        if (!enabled(volume)) return volume;
        const binding = volume.splinePlacement ?? endpoint(volume);
        const placement = binding ?? volume;
        const fraction = binding?.distance ?? (volume.splineAnchor === 'center' ? 0.5 : 0);
        const frame = frameAt(fraction * length);
        const point = project(frame, placement.x * UNITS_PER_CM, placement.y * UNITS_PER_CM, (placement.z ?? 0) * UNITS_PER_CM);
        return { ...volume, x: point.x / UNITS_PER_CM, y: point.y / UNITS_PER_CM, z: point.z / UNITS_PER_CM,
            rotation: placement.rotation + frame.tangent * 180 / Math.PI };
    });
    const outlines = footprints.flatMap(footprint => footprintOutlines(footprint, frameAt, path.lengths, length));
    return { anchored, outlines };
}

export function hasGroundSpan(key: string) {
    return key === 'fieldbridge' || key === 'fieldpier' || key === 'facilitypipe';
}

export function groundSpanPolygons(data: Span, asset: FoxholeSceneV2AssetMetadata, fallback?: FoxholeSceneV2SplineFootprint) {
    // Use the authored build strip, never UseArea, Dock or KillVolume copies.
    const ramps = data.foxholeKey === 'fieldbridge' || data.foxholeKey === 'fieldpier' ? fieldSpans[data.foxholeKey] : undefined;
    const footprints = asset.connector?.footprints;
    const geometry = splineVolumeGeometry(data, asset, v => !!ramps && v.category === 'footprint',
        footprints?.length ? footprints : fallback ? [fallback] : []);
    if (!geometry) return [];
    const polygons = geometry.outlines.map(outline => outline.points);
    if (!ramps) return polygons;

    // FoxWatch also exports a duplicate footprint for each tagged ramp and kill box.
    // Identify the original ramp boxes before rebasing, when matching copies coincide.
    const volumes = asset.structureVolumes ?? [];
    for (const [index, v] of volumes.entries()) {
        if (v.category !== 'footprint' || volumes.some((other, i) =>
            (i < index || other.category === 'killVolume') && other.x === v.x && other.y === v.y
            && other.width === v.width && other.length === v.length)) continue;
        const front = v.x * UNITS_PER_CM >= ramps.sockets[1];
        if (front ? data.endAttachmentNodeId || (data.endSocketName && data.socketAttachments?.[data.endSocketName])
            : data.startAttachmentNodeId || (data.startSocketName && data.socketAttachments?.[data.startSocketName])) continue;
        const box = geometry.anchored[index]!;
        const frame = { x: box.x * UNITS_PER_CM, y: box.y * UNITS_PER_CM, z: (box.z ?? 0) * UNITS_PER_CM,
            tangent: box.rotation * Math.PI / 180 };
        polygons.push(rectangle(frame, box.width * UNITS_PER_CM, box.length * UNITS_PER_CM, 0, 0,
            front ? 'endBox' : 'startBox').points);
    }
    return polygons;
}
