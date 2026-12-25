import type { NixieExtensionRenderNodeV1, NixieSpatialMarkerV1, NixieSpatialNodeV1 } from '@nixiejs/extension-sdk/scene-v2';
import type { FoxholeSceneV2AssetMetadata } from './scene-v2-asset-metadata.ts';
import type { FoxholeSceneV2SplineConnectorData } from './scene-v2-spline-connectors.ts';
import { foxholeStructureVolumePresentations, packFoxholeVolumeWireframe, renderFoxholeSpatialStructureVolumeOverlays, renderFoxholeStructureVolumeOverlays } from './scene-v2-structure-volume-overlays.ts';
import { FOXHOLE_STRUCTURE_RENDER_LANES, foxholeRenderLane } from './render-lanes.ts';
import { splineVolumeGeometry, type Point, type OutlineRole } from './spline-volume-geometry.ts';

const FOOTPRINT_SETTING = 'foxhole.debug.structure.volume.footprint';
const SPLINE_OUTLINE_STYLES = {
    box: { label: 'Spline Box', color: 0x6effe2 },
    pairedBox: { label: 'Paired Spline Box', color: 0x93c5fd },
    span: { label: 'Capsule Span', color: 0x6effe2 },
    startBox: { label: 'Start Box', color: 0xfde68a },
    endBox: { label: 'End Box', color: 0xd8b4fe },
} as const satisfies Record<OutlineRole, { label: string; color: number }>;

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
    const geometry = splineVolumeGeometry(data, asset, enabled, footprints);
    if (!geometry) return empty;
    const { anchored, outlines } = geometry;
    const anchoredAsset = { ...asset, structureVolumes: anchored };
    const presentations = foxholeStructureVolumePresentations(asset);
    const planar = renderFoxholeStructureVolumeOverlays(anchoredAsset, settings, appearance, presentations);
    const { nodes: spatial, markers } = renderFoxholeSpatialStructureVolumeOverlays(anchoredAsset, settings, appearance, presentations);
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
