import type { NixieExtensionRenderNodeV1, NixieSpatialMarkerV1, NixieSpatialNodeV1 } from '@nixiejs/extension-sdk/scene-v2';
import type { FoxholeSceneV2AssetMetadata, FoxholeSceneV2SplineFootprint } from './scene-v2-asset-metadata.ts';
import type { FoxholeSceneV2SplineConnectorData } from './scene-v2-spline-connectors.ts';
import { sampleFoxholeSceneV2Connector } from './scene-v2-connector-path.ts';
import { FOXHOLE_BOARD_UNITS_PER_METRE } from './scene-v2-footprints.ts';
import { foxholeStructureVolumePresentations, packFoxholeVolumeWireframe, renderFoxholeSpatialStructureVolumeOverlays, renderFoxholeStructureVolumeOverlays } from './scene-v2-structure-volume-overlays.ts';
import { FOXHOLE_STRUCTURE_RENDER_LANES, foxholeRenderLane } from './render-lanes.ts';
import { samplePolylineArcLengthPoint } from './spline-ribbon-mesh.ts';

const UNITS_PER_CM = FOXHOLE_BOARD_UNITS_PER_METRE / 100;
const FOOTPRINT_SETTING = 'foxhole.debug.structure.volume.footprint';
const MAX_PATH_FRAMES = 48;
type Point = { x: number; y: number; z: number };
type Frame = Point & { tangent: number };
const SPLINE_OUTLINE_STYLES = {
    box: { label: 'Spline Box', color: 0x6effe2 },
    pairedBox: { label: 'Paired Spline Box', color: 0x93c5fd },
    span: { label: 'Capsule Span', color: 0x6effe2 },
    startBox: { label: 'Start Box', color: 0xfde68a },
    endBox: { label: 'End Box', color: 0xd8b4fe },
} as const;
type OutlineRole = keyof typeof SPLINE_OUTLINE_STYLES;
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

/** This visualizes the authored cross-section along the Planner path. The native placement solver is separate. */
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

export function renderFoxholeSplineVolumeOverlays(data: FoxholeSceneV2SplineConnectorData & { startZ?: number; endZ?: number },
    asset: FoxholeSceneV2AssetMetadata | undefined, settings: Readonly<Record<string, boolean>>,
    appearance: { destroyed: boolean; packaged: boolean }): { planar: NixieExtensionRenderNodeV1[];
        spatial: NixieSpatialNodeV1[]; markers: NixieSpatialMarkerV1[] } {
    const empty = { planar: [], spatial: [], markers: [] };
    if (!asset || appearance.destroyed || appearance.packaged) return empty;
    const volumes = asset.structureVolumes ?? [];
    const enabled = (volume: typeof volumes[number]) => settings['foxhole.debug.structure.volume.' + volume.category] === true;
    const footprints = settings[FOOTPRINT_SETTING] ? asset.connector?.footprints ?? [] : [];
    if (!volumes.some(enabled) && !footprints.length) return empty;
    const path = sampleFoxholeSceneV2Connector(data, asset);
    if (path.totalLength <= 1e-6) return empty;
    const { totalLength: length } = path;
    const startZ = data.startZ ?? 0, endZ = data.endZ ?? 0;
    const frameAt = (distance: number): Frame => {
        const along = Math.min(length, Math.max(0, distance));
        const point = samplePolylineArcLengthPoint(path, along)!;
        return { ...project({ ...point, z: startZ + (endZ - startZ) * along / length }, distance - along, 0, 0), tangent: point.tangent };
    };

    const anchored = volumes.map(volume => {
        if (!enabled(volume)) return volume;
        const placement = volume.splinePlacement ?? volume;
        const fraction = volume.splinePlacement?.distance ?? (volume.splineAnchor === 'center' ? 0.5 : 0);
        const frame = frameAt(fraction * length);
        const point = project(frame, placement.x * UNITS_PER_CM, placement.y * UNITS_PER_CM, (placement.z ?? 0) * UNITS_PER_CM);
        return { ...volume, x: point.x / UNITS_PER_CM, y: point.y / UNITS_PER_CM, z: point.z / UNITS_PER_CM,
            rotation: placement.rotation + frame.tangent * 180 / Math.PI };
    });
    const anchoredAsset = { ...asset, structureVolumes: anchored };
    const presentations = foxholeStructureVolumePresentations(asset);
    const planar = renderFoxholeStructureVolumeOverlays(anchoredAsset, settings, appearance, presentations);
    const { nodes: spatial, markers } = renderFoxholeSpatialStructureVolumeOverlays(anchoredAsset, settings, appearance, presentations);
    const outlines = footprints.flatMap(footprint => footprintOutlines(footprint, frameAt, path.lengths, length));
    const footprintNodes: NixieExtensionRenderNodeV1[] = [];
    for (const [index, outline] of outlines.entries()) {
        const { points, halfHeight, spine, capsuleRadius } = outline;
        const cylinderHalfHeight = capsuleRadius === undefined ? undefined : Math.max(0, halfHeight - capsuleRadius);
        const nodeCount = spine ? cylinderHalfHeight === 0 ? 3 : 4 : 1;
        if (spatial.length + nodeCount > 64) break;
        const id = 'spline-footprint-' + index;
        const { color, label } = SPLINE_OUTLINE_STYLES[outline.role];
        const corner = points[0]!;
        footprintNodes.push({ id, kind: 'graphics', commands: [
            { op: 'polygon', points: points.map(({ x, y }) => ({ x, y })), close: true },
            { op: 'fill', color, alpha: 0.16 }, { op: 'stroke', color, alpha: 0.95, width: 1, join: 'bevel' },
        ] }, { id: id + '-label', kind: 'text', text: label, x: corner.x + 6, y: corner.y + 6,
            style: { fontFamily: 'monospace', fontSize: 11, fontWeight: '700', fill: color } });
        markers.push({ id: id + '-label', point: [corner.x, corner.y, corner.z + (cylinderHalfHeight ?? halfHeight)], color, label });
        const ring = (points: Point[], height: number) => points.flatMap(({ x, y, z }) => [x, y, z + height]);
        if (spine && cylinderHalfHeight !== undefined) {
            // When the widest section collapses to one ring, draw that ring once.
            spatial.push({ id: id + '-base', kind: 'line', color, closed: true, points: ring(points, -cylinderHalfHeight) });
            if (cylinderHalfHeight > 0) {
                spatial.push({ id: id + '-top', kind: 'line', color, closed: true, points: ring(points, cylinderHalfHeight) });
            }
            spatial.push({ id: id + '-spine-base', kind: 'line', color, points: ring(spine, -halfHeight) },
                { id: id + '-spine-top', kind: 'line', color, points: ring(spine, halfHeight) });
        } else {
            // Box footprints list one side forward and the opposite side backward.
            // The joins between the sides mark the two ends of the swept box.
            const sideLength = points.length / 2;
            const corners = [0, sideLength - 1, sideLength, points.length - 1];
            const face = (height: number) => points.map(({ x, y, z }) => [x, y, z + height]);
            spatial.push({ id, kind: 'line', color, points: packFoxholeVolumeWireframe(face(-halfHeight), face(halfHeight), corners) });
        }
    }
    if (footprintNodes.length) {
        const existing = planar[0];
        if (existing?.kind === 'group') existing.children.push(...footprintNodes);
        else planar.push({ id: 'structure-volume-overlays', kind: 'group', presentation: { contractVersion: 1, excludeFromBounds: true },
            ...foxholeRenderLane(FOXHOLE_STRUCTURE_RENDER_LANES.hitboxDebug), children: footprintNodes });
    }
    return { planar, spatial, markers };
}
