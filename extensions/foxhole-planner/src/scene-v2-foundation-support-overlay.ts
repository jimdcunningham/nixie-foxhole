import type { NixieExtensionGraphicsCommandV1, NixieExtensionRenderNodeV1 } from '@nixiejs/extension-sdk';
import type { NixieComponentEntitySnapshotV1, NixieEntityRendererContextV1, NixieSpatialMarkerV1, NixieSpatialNodeV1 } from '@nixiejs/extension-sdk/scene-v2';
import { foxholeFoundationBuildSurfaces } from './foundation-build-surfaces.ts';
import { FOXHOLE_STRUCTURE_RENDER_LANES, foxholeRenderLane } from './render-lanes.ts';
import type { FoxholeSceneV2AssetMetadata } from './scene-v2-asset-metadata.ts';
import { FOXHOLE_BOARD_UNITS_PER_METRE } from './scene-v2-footprints.ts';
import { resolveFoxholeSpatialSplineAttachments } from './scene-v2-spatial-attachments.ts';
import type { FoxholeSceneV2SplineConnectorData } from './scene-v2-spline-connectors.ts';
import { inspectFoxholeRailFoundationSupport } from './surface-placement.ts';
import { inspectFoxholeStructureFoundationSupport, isFoxholeFoundationTrack,
    MAX_FOXHOLE_FOUNDATION_MARKERS, type FoxholeFoundationSupportSample } from './structure-placement.ts';

const deckColor = 0x55c8ff;
const footprintColor = 0xffcb65;
const passColor = 0x67e39b;
const seamColor = 0xd5a1ff;
const failColor = 0xff606b;
const failureMarkColor = 0xffb3b8;
const failureMarkRadius = 3.5;

function evenlySpaced<T>(list: readonly T[], limit: number): readonly T[] {
    return list.length <= limit ? list
        : Array.from({ length: limit }, (_, i) => list[Math.floor(i * (list.length - 1) / Math.max(1, limit - 1))]!);
}

function spacedSupportMarkers(groups: readonly (readonly FoxholeFoundationSupportSample[])[]) {
    const drawn: FoxholeFoundationSupportSample[] = [];
    const spacingSquared = FOXHOLE_BOARD_UNITS_PER_METRE ** 2;
    for (const group of groups) {
        for (const sample of group) {
            if (drawn.length === MAX_FOXHOLE_FOUNDATION_MARKERS) return drawn;
            const [x, y] = sample.point;
            if (drawn.every(({ point: [px, py] }) => (x - px) ** 2 + (y - py) ** 2 >= spacingSquared - 1e-6)) drawn.push(sample);
        }
    }
    return drawn;
}

export function renderFoxholeFoundationSupportOverlay(entity: NixieComponentEntitySnapshotV1, context: NixieEntityRendererContextV1,
    asset: FoxholeSceneV2AssetMetadata, metadata: Record<string, FoxholeSceneV2AssetMetadata>,
    appearance: { destroyed: boolean; packaged: boolean; blueprint?: boolean },
    spline: FoxholeSceneV2SplineConnectorData | undefined, spatialNodeBudget: number) {
    if (appearance.destroyed || appearance.packaged || asset.isDestroyed || asset.isBreached) return;
    const nodes: NixieSpatialNodeV1[] = [];
    const markers: NixieSpatialMarkerV1[] = [];
    const commands: NixieExtensionGraphicsCommandV1[] = [];
    const outline = (id: string, points: readonly { x: number; y: number }[], z: number, color: number, closed: boolean) => {
        const drawn = evenlySpaced(points, 512);
        if (drawn.length < 2) return;
        for (const [index, { x, y }] of drawn.entries()) {
            commands.push({ op: index === 0 ? 'move-to' : 'line-to', x, y });
        }
        if (closed) commands.push({ op: 'close-path' });
        commands.push({ op: 'stroke', color, width: 1.5 });
        nodes.push({ id, kind: 'line', points: drawn.flatMap(({ x, y }) => [x, y, z]), color, ...(closed ? { closed } : {}) });
    };

    let samples: readonly FoxholeFoundationSupportSample[] = [];
    let grid: readonly FoxholeFoundationSupportSample[] | undefined;
    let caption = '';
    let captionPoint: [number, number, number] = [0, 0, 0];
    const decks = !spline && !appearance.blueprint ? foxholeFoundationBuildSurfaces(asset) : [];
    if (decks.length) {
        for (const [index, deck] of decks.entries()) {
            outline(`foundation-support-deck-${index}`, deck.polygon, deck.elevation + 0.4, deckColor, true);
        }
        const { x, y } = decks[0]!.polygon[0]!;
        captionPoint = [x, y, decks[0]!.elevation + 0.4];
        caption = 'BuildSurface';
    } else if (spline && isFoxholeFoundationTrack(asset)) {
        const resolved = resolveFoxholeSpatialSplineAttachments(entity, spline, context, metadata);
        const rail = inspectFoxholeRailFoundationSupport(entity, resolved, asset, context.entities, metadata);
        if (!rail) return;
        samples = rail.samples;
        const elevation = samples[0]?.point[2] ?? resolved.startZ ?? 0;
        outline('foundation-support-rail-path', rail.path, elevation + 0.4, footprintColor, false);
        const start = rail.path[0];
        if (start) captionPoint = [start.x, start.y, elevation];
        caption = rail.summary;
    } else if (!spline) {
        const rigid = inspectFoxholeStructureFoundationSupport(entity, context, metadata);
        if (!rigid) return;
        samples = rigid.samples;
        grid = rigid.grid;
        const outlineColor = samples.some(sample => !sample.supported) ? failColor : footprintColor;
        for (const [index, footprint] of rigid.polygons.entries()) {
            outline(`foundation-support-footprint-${index}`, footprint, 0.4, outlineColor, true);
        }
        captionPoint = samples[0]!.point;
        caption = 'Footprint Support';
    }
    if (!caption) return;
    const failed = samples.filter(sample => !sample.supported);
    const passed = samples.filter(sample => sample.supported && !sample.seam);
    const seams = samples.filter(sample => sample.seam);
    const drawn = grid ?? spacedSupportMarkers([failed, seams, passed]);
    const summary = samples.length ? `${caption} · ${passed.length} Pass${seams.length ? ` · ${seams.length} Seam` : ''} · ${failed.length} Fail` : caption;
    for (const [index, { point: [x, y, z], supported, seam }] of drawn.entries()) {
        const color = seam ? seamColor : supported ? passColor : failColor;
        commands.push({ op: 'circle', x, y, radius: 2.6 }, { op: 'fill', color },
            { op: 'stroke', width: 0.75, color: 0x172133 });
        markers.push({ id: `foundation-support-sample-${index}`, point: [x, y, z + 1], color,
            label: seam ? 'Supported Across Narrow Gap' : supported ? 'Supported' : 'Unsupported' });
    }
    let display = grid ? `${summary} · ${grid.length} Grid Dots` :
        drawn.length < samples.length ? `${summary} · ${drawn.length} Shown` : summary;
    if (grid && failed.length) {
        const pointKey = ({ point }: FoxholeFoundationSupportSample) => point.map(value => Math.round(value * 1e6)).join(',');
        const marked = new Set(grid.filter(sample => !sample.supported).map(pointKey));
        const unmarked = failed.filter(sample => {
            const key = pointKey(sample);
            if (marked.has(key)) return false;
            marked.add(key);
            return true;
        });
        const crosses = evenlySpaced(unmarked, Math.max(0, spatialNodeBudget - nodes.length));
        const radius = failureMarkRadius;
        for (const [index, { point: [x, y, z] }] of crosses.entries()) {
            commands.push({ op: 'move-to', x: x - radius, y: y - radius }, { op: 'line-to', x: x + radius, y: y + radius },
                { op: 'move-to', x: x - radius, y: y + radius }, { op: 'line-to', x: x + radius, y: y - radius });
            // Retrace through the center to draw both diagonals without a connecting edge.
            const elevation = z + 1;
            nodes.push({ id: `foundation-support-failed-check-${index}`, kind: 'line', color: failureMarkColor,
                points: [x - radius, y - radius, elevation, x, y, elevation, x + radius, y + radius, elevation,
                    x, y, elevation, x - radius, y + radius, elevation, x, y, elevation, x + radius, y - radius, elevation] });
        }
        if (crosses.length) commands.push({ op: 'stroke', color: failureMarkColor, width: 1.5 });
        if (crosses.length < unmarked.length) display += ` · ${crosses.length}/${unmarked.length} Failure Marks`;
    }
    const [x, y, z] = captionPoint;
    const captionColor = decks.length ? deckColor : failed.length ? failColor : footprintColor;
    markers.push({ id: 'foundation-support-summary', point: [x, y - 9, z + 2], color: captionColor, label: display });
    const planar: NixieExtensionRenderNodeV1 = { id: 'foundation-support-overlay', kind: 'group',
        ...foxholeRenderLane(FOXHOLE_STRUCTURE_RENDER_LANES.hitboxDebug),
        presentation: { contractVersion: 1, excludeFromBounds: true },
        children: [
            { id: 'foundation-support-graphics', kind: 'graphics', commands },
            { id: 'foundation-support-caption', kind: 'text', text: display, x, y: y - 15,
                style: { fontFamily: 'monospace', fontSize: 11, fontWeight: '700', fill: captionColor } },
        ] };
    return { planar, nodes, markers };
}
