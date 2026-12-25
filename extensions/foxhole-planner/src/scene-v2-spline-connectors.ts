import { FOXHOLE_RAIL_BED_RENDER_LANE, FOXHOLE_RAIL_SWITCH_RENDER_LANE, FOXHOLE_SPLINE_CONNECTOR_RENDER_LANE, foxholeRenderLane, resolveFoxholeConnectorRenderLane } from './render-lanes.ts';
import type {
    NixieExtensionGraphicsCommandV1,
    NixieExtensionRenderGraphicsV1,
    NixieExtensionRenderMeshV1,
    NixieExtensionRenderNodeV1,
    NixieExtensionRenderSpriteV1,
} from '@nixiejs/extension-sdk/scene-v2';
import { NIXIE_EXTENSION_RENDER_PLAN_MAX_MESH_VERTICES, NIXIE_EXTENSION_RENDER_PLAN_MAX_MESH_INDICES, resolveSplineControlPoints, isSplinePathViable, SPLINE_PATH_INVALID_TINT } from '@nixiejs/extension-sdk/scene-v2';
import { resolveIntervalMarkerSamples, resolveMeshConfigIntervalMarkerSamples, resolveCenteredMeshConfigIntervalBoundarySamples, resolveMineSplineMarkerSample } from './interval-connector-path.ts';
import { isExtensionPipeGeometryViable } from './pipe-extension-path.ts';
import type { FoxholeSceneV2AssetMetadata, FoxholeSceneV2VisualMetadata } from './scene-v2-asset-metadata.ts';
import { isFoxholeReferenceRoad, requiresStraightConnectorSocketAlignment, resolveConnectorBehavior } from './connector-behavior.ts';
import { resolveIntervalMarkerVariantIds } from './interval-marker-variants.ts';
import { isBarbedWireFence, resolveBarbedWireFencePosts } from './barbed-wire-fence.ts';
import { isWaterWallSpline, resolveWaterWallStations } from './water-wall-spline.ts';
import { resolveFoxholePowerlineStroke } from './powerline-stroke.ts';
import { buildSplineRibbonMeshData, resolveConnectorSplineTextureSlicing, resolveSpanTrimSocketInset, resolveTrimSocketAnchor } from './spline-ribbon-mesh.ts';
import { foxholePipelineMinBuffer, foxholeSceneV2ConnectorConstraints, foxholeSceneV2ConnectorEndpoints, foxholeSceneV2GeometryLayer, isFoxholeConnectorLengthInvalid, isFoxholeRailCurveInvalid, sampleFoxholeSceneV2Connector, useFoxholeConnectorOverstretchPreview } from './scene-v2-connector-path.ts';
import { destroyedTrenchConnectorPieces } from './destroyed-trench-connector.ts';
import { trenchConnectorTier } from './trench-connector.ts';
import { railPathSocket, railSwitchStations } from './rail-path-sockets.ts';
import { foxholePlanarBrightness } from './scene-v2-brightness.ts';
import { foxholeBakedTint } from './scene-v2-tint.ts';

export interface FoxholeSceneV2SplineConnectorData {
    foxholeKey: string;
    startX: number;
    startY: number;
    startZ?: number;
    startRotation: number;
    startHandleLength?: number;
    endX: number;
    endY: number;
    endZ?: number;
    endRotation: number;
    railPathMode?: 'arc' | 'biarc';
    endHandleLength?: number;
    minLength: number;
    maxLength: number;
    minRadius: number;
    maxRadius: number;
    maxBuffer: number;
    curveT: number;
    maxTargetAngleDeg?: number;
    maxArcAngleDeg?: number;
    startSocketName?: string;
    endSocketName?: string;
    startAttachmentNodeId?: string;
    endAttachmentNodeId?: string;
    startAttachmentSocketName?: string;
    endAttachmentSocketName?: string;
    startFixedRailEnd?: string;
    endFixedRailEnd?: string;
    socketAttachments?: Record<string, unknown>;
    /** Derived render-only placement state; never persisted. */
    powerlineObstructed?: boolean;
    blueprint: boolean;
    tint?: number;
    brightness?: number;
}

interface Point {
    x: number;
    y: number;
}

function resolveControlPoints(data: FoxholeSceneV2SplineConnectorData, asset?: FoxholeSceneV2AssetMetadata): [Point, Point, Point, Point] {
    const { start, end } = foxholeSceneV2ConnectorEndpoints(data);
    const points = resolveSplineControlPoints(start, end, foxholeSceneV2ConnectorConstraints(data, asset));
    return [points.p0, points.p1, points.p2, points.p3];
}

function resolveStrokeColor(data: FoxholeSceneV2SplineConnectorData): number {
    if (data.tint !== undefined) {
        return data.tint;
    }
    const key = data.foxholeKey.toLowerCase();
    if (key.includes('rail')) {
        return 0xAAB3BE;
    }
    if (key.includes('pipe')) {
        return 0x52C7E8;
    }
    return 0xD9F6FF;
}

function curveCommands(
    data: FoxholeSceneV2SplineConnectorData,
    points: [Point, Point, Point, Point],
    textured: boolean,
    asset?: FoxholeSceneV2AssetMetadata,
): NixieExtensionGraphicsCommandV1[] {
    const [start, control1, control2, end] = points;
    const color = resolveStrokeColor(data);
    if (!textured && resolveConnectorBehavior(data.foxholeKey, asset?.connector).railTrack) {
        const { points: rail } = sampleFoxholeSceneV2Connector(data, asset);
        return [{ op: 'move-to', x: start.x, y: start.y },
            ...rail.slice(1).map(point => ({ op: 'line-to' as const, ...point })),
            { op: 'stroke', color, width: 6, alpha: data.blueprint ? 0.65 : 1, cap: 'round', join: 'round' }];
    }
    const outline: NixieExtensionGraphicsCommandV1[] = [
        { op: 'move-to', x: start.x, y: start.y },
        {
            op: 'bezier-curve-to',
            control1X: control1.x,
            control1Y: control1.y,
            control2X: control2.x,
            control2Y: control2.y,
            x: end.x,
            y: end.y,
        },
        {
            op: 'stroke',
            color: 0x071014,
            width: 10,
            alpha: data.blueprint ? 0.45 : 0.8,
            cap: 'round',
            join: 'round',
        },
    ];
    if (textured) {
        return outline;
    }
    return [
        ...outline,
        { op: 'move-to', x: start.x, y: start.y },
        {
            op: 'bezier-curve-to',
            control1X: control1.x,
            control1Y: control1.y,
            control2X: control2.x,
            control2Y: control2.y,
            x: end.x,
            y: end.y,
        },
        {
            op: 'stroke',
            color,
            width: data.blueprint ? 4 : 6,
            alpha: data.blueprint ? 0.65 : 1,
            cap: 'round',
            join: 'round',
        },
    ];
}

function buildSplineRibbon(
    data: FoxholeSceneV2SplineConnectorData,
    asset: FoxholeSceneV2AssetMetadata | undefined,
    visual: FoxholeSceneV2VisualMetadata | undefined = asset?.renderLayers.span,
    id = 'spline-connector-span',
): NixieExtensionRenderMeshV1 | null {
    const behavior = resolveConnectorBehavior(data.foxholeKey, asset?.connector);
    const style = asset?.connector?.pathStyle;
    const sandbag = /^sandbag(?:half|full)spline$/iu.test(data.foxholeKey);
    // Some published interval catalogs (crane rail) still declare a continuous spline mesh.
    const hasSplineMesh = asset?.connector?.meshConfigs.some(config => config.mode.includes('spline'));
    if (!visual || visual.width <= 0 || visual.height <= 0 || (style === 'interval' && !sandbag && !hasSplineMesh) || style === 'endpoints-only' || behavior.undergroundPipe) {
        return null;
    }
    const rawLayer = foxholeSceneV2GeometryLayer(visual);
    const back = asset?.renderLayers.backtrim;
    const front = asset?.renderLayers.fronttrim;
    const layeredWall = /^wallsplinet[123]$/iu.test(data.foxholeKey);
    const primaryConfig = asset?.connector?.meshConfigs.find(config => config.mode.includes('spline')) ?? asset?.connector?.meshConfigs[0];
    const repeatLength = style === 'straight-telescoping' && !layeredWall && (primaryConfig?.interval ?? 0) > 0
        ? primaryConfig!.interval
        : visual.width;
    const pathSample = sampleFoxholeSceneV2Connector(data, asset);
    const waterWall = isWaterWallSpline(data.foxholeKey);
    const endBuoy = waterWall ? resolveWaterWallStations(pathSample.totalLength, data.maxLength, asset?.connector)?.buoys.at(-1) : undefined;
    if (waterWall && endBuoy === undefined) return null;
    const insets = endBuoy !== undefined
        ? { startInset: 0, endInset: Math.max(0, pathSample.totalLength - endBuoy) }
        : id !== 'spline-connector-span' || behavior.fieldConnectorSpan || layeredWall
        || data.foxholeKey === 'barbedwirespline' || isBarbedWireFence(data.foxholeKey)
        ? { startInset: 0, endInset: 0 }
        : style === 'straight-telescoping'
            ? { startInset: primaryConfig?.startOffset ?? 0, endInset: primaryConfig?.endOffset ?? 0 }
            : resolveSpanTrimSocketInset(back && foxholeSceneV2GeometryLayer(back), front && foxholeSceneV2GeometryLayer(front));
    const { start, end } = foxholeSceneV2ConnectorEndpoints(data);
    const railRibbonCount = behavior.railTrack
        ? [asset?.renderLayers.span, asset?.renderLayers.underlay].filter(layer => layer && layer.width > 0 && layer.height > 0).length
        : 0;
    const geometry = buildSplineRibbonMeshData({ spanLayer: rawLayer, pathSample,
        compactStraightRuns: data.foxholeKey.includes('pipe'),
        textureMapping: { repeatLength }, textureMaterialScale: primaryConfig?.materialScale, ...insets,
        // Rails and ballast share the plan budget. Each ribbon has two vertices
        // per section and six indices per segment.
        ...(railRibbonCount ? { maxSegments: Math.min(
            Math.floor(NIXIE_EXTENSION_RENDER_PLAN_MAX_MESH_VERTICES / (2 * railRibbonCount)) - 1,
            Math.floor(NIXIE_EXTENSION_RENDER_PLAN_MAX_MESH_INDICES / (6 * railRibbonCount)),
        ) } : {}),
        ...(layeredWall ? { perpendicularOffset: 0, centerTextureRepeats: true } : {}),
        ...(id === 'spline-connector-span' ? { textureSlicing: resolveConnectorSplineTextureSlicing(data.foxholeKey, rawLayer, primaryConfig?.materialScale) } : {}) }, start, end,
    foxholeSceneV2ConnectorConstraints(data, asset));
    if (!geometry) {
        return null;
    }
    const lane = behavior.railTrack && id === 'spline-connector-underlay' ? FOXHOLE_RAIL_BED_RENDER_LANE : FOXHOLE_SPLINE_CONNECTOR_RENDER_LANE;
    return { id, kind: 'mesh', ...foxholeRenderLane(lane), resourceId: visual.resourceId,
        positions: [...geometry.positions], uvs: [...geometry.uvs], indices: [...geometry.indices],
        textureAddressMode: resolveConnectorSplineTextureSlicing(data.foxholeKey, rawLayer, primaryConfig?.materialScale) ? 'clamp-to-edge' : 'repeat', textureScaleMode: 'linear',
        ...(data.tint === undefined && !data.blueprint ? {} : { tint: data.tint ?? 0x335CFF }),
        ...foxholePlanarBrightness(data.brightness, data.blueprint) };
}

function rawMeshConfig(config: import('./scene-v2-asset-metadata.ts').FoxholeSceneV2ConnectorMeshMetadata | undefined) {
    return config && { ...config, interval: config.interval / 0.32, startOffset: config.startOffset / 0.32, endOffset: config.endOffset / 0.32 };
}

function renderInvalidRailSleepers(path: ReturnType<typeof sampleFoxholeSceneV2Connector>, asset?: FoxholeSceneV2AssetMetadata): NixieExtensionRenderGraphicsV1 {
    const config = rawMeshConfig(asset?.connector?.meshConfigs[0]);
    const halfWidth = (asset?.renderLayers.span?.height ?? 32) / 2;
    const commands: NixieExtensionGraphicsCommandV1[] = [];
    for (const sample of resolveMeshConfigIntervalMarkerSamples(path, config)) {
        const x = Math.sin(sample.rotation) * halfWidth;
        const y = Math.cos(sample.rotation) * halfWidth;
        commands.push({ op: 'move-to', x: sample.x - x, y: sample.y + y },
            { op: 'line-to', x: sample.x + x, y: sample.y - y });
    }
    commands.push({ op: 'stroke', color: SPLINE_PATH_INVALID_TINT, width: 4 });
    return { id: 'spline-connector-invalid-sleepers', kind: 'graphics',
        ...foxholeRenderLane(FOXHOLE_SPLINE_CONNECTOR_RENDER_LANE), commands };
}

function buildIntervalMarkers(data: FoxholeSceneV2SplineConnectorData, asset: FoxholeSceneV2AssetMetadata | undefined): NixieExtensionRenderSpriteV1[] {
    if (/^sandbag(?:half|full)spline$/iu.test(data.foxholeKey)) {
        return [];
    }
    const connector = asset?.connector;
    if (!connector) {
        return [];
    }
    const path = sampleFoxholeSceneV2Connector(data, asset);
    const behavior = resolveConnectorBehavior(data.foxholeKey, connector);
    const layers = resolveIntervalMarkerVariantIds(Object.keys(asset?.renderLayers ?? {}), behavior.tankStop)
        .map(id => asset!.renderLayers[id]!);
    const raw = { meshConfigs: connector.meshConfigs.map(rawMeshConfig).filter(config => config !== undefined) };
    const nodes: NixieExtensionRenderSpriteV1[] = [];
    const append = (sample: { x: number; y: number; rotation: number; }, visual: FoxholeSceneV2VisualMetadata | undefined, prefix: string) => {
        if (!visual) {
            return;
        }
        nodes.push({ id: `spline-connector-${prefix}-${nodes.length + 1}`, kind: 'sprite', ...foxholeRenderLane(FOXHOLE_SPLINE_CONNECTOR_RENDER_LANE), resourceId: visual.resourceId,
            x: sample.x, y: sample.y, rotation: sample.rotation, anchorX: 0.5, anchorY: 0.5,
            scaleX: 0.5, scaleY: 0.5, alpha: 1,
            ...(data.tint === undefined && !data.blueprint ? {} : { tint: data.tint ?? 0x335CFF }),
            ...foxholePlanarBrightness(data.brightness, data.blueprint) });
    };
    if (connector.pathStyle === 'interval' && behavior.mineSpline) {
        for (let index = layers.length - 1; index >= 0; index--) {
            const config = raw.meshConfigs[index] ?? raw.meshConfigs[0];
            for (const [markerIndex, sample] of resolveMeshConfigIntervalMarkerSamples(path, config).entries()) {
                append(resolveMineSplineMarkerSample(sample, config, markerIndex), layers[index], 'interval');
            }
        }
    } else if (connector.pathStyle === 'interval') {
        for (const sample of resolveIntervalMarkerSamples(path, raw, connector.pathStyle, layers.length)) {
            append(sample, layers[sample.meshIndex], 'interval');
        }
    }
    if (/^wallsplinet[123]$/iu.test(data.foxholeKey)) {
        for (const sample of resolveCenteredMeshConfigIntervalBoundarySamples(path, raw.meshConfigs[2])) {
            append(sample, asset?.renderLayers.middlepillars, 'middle-pillar');
        }
    }
    if (isWaterWallSpline(data.foxholeKey)) {
        const stations = resolveWaterWallStations(path.totalLength, data.maxLength, connector);
        if (stations && path.totalLength > 0) {
            const rotation = Math.atan2(data.endY - data.startY, data.endX - data.startX);
            for (const distance of [0, ...stations.buoys]) {
                const t = distance / path.totalLength;
                append({ x: data.startX + (data.endX - data.startX) * t, y: data.startY + (data.endY - data.startY) * t, rotation },
                    distance > 0 && distance === stations.buoys.at(-1) ? asset?.renderLayers.fronttrim : asset?.renderLayers.backtrim, 'buoy');
            }
        }
    }
    if (isBarbedWireFence(data.foxholeKey)) {
        for (const sample of resolveBarbedWireFencePosts(path, raw.meshConfigs[2])) {
            append(sample, sample.bend ? asset?.renderLayers.backtrim : asset?.renderLayers.middlepillars, 'fence-post');
        }
    }
    return nodes;
}

export function isFoxholeSplineConnectorInvalid(data: FoxholeSceneV2SplineConnectorData, asset?: FoxholeSceneV2AssetMetadata): boolean {
    const key = data.foxholeKey.toLowerCase();
    if (isFoxholeReferenceRoad(key)) return false;
    if (isFoxholeConnectorLengthInvalid(data, asset)) return true;
    const { start, end } = foxholeSceneV2ConnectorEndpoints(data);
    const constraints = foxholeSceneV2ConnectorConstraints(data, asset);
    const behavior = resolveConnectorBehavior(data.foxholeKey, asset?.connector);
    const style = behavior.undergroundPipe ? 'spline' : asset?.connector?.pathStyle;
    const socketFacingEndRotation = key.includes('pipe') && !behavior.undergroundPipe;
    // Free ends of rigid spans turn with the span. Only attached ends face a fixed socket.
    if (style === 'straight-telescoping' && requiresStraightConnectorSocketAlignment(key)) {
        const heading = Math.atan2(end.y - start.y, end.x - start.x);
        if (!data.startAttachmentNodeId && !(data.startSocketName && data.socketAttachments?.[data.startSocketName])) {
            start.rotation = heading;
        }
        if (!data.endAttachmentNodeId && !(data.endSocketName && data.socketAttachments?.[data.endSocketName])) {
            end.rotation = heading + (socketFacingEndRotation ? Math.PI : 0);
        }
    }
    return !(behavior.railTrack ? !isFoxholeRailCurveInvalid(data, asset, sampleFoxholeSceneV2Connector(data, asset))
        : behavior.undergroundPipe || ((!(style === 'spline' && behavior.pipeExtension)
            || isExtensionPipeGeometryViable(start, end, constraints, key === 'facilitypipe' ? foxholePipelineMinBuffer(asset) : undefined))
        && isSplinePathViable(start, end, constraints, sampleFoxholeSceneV2Connector(data, asset),
            { enforceLengthLimits: false, enforceMinRadius: key !== 'facilitypipe' && asset?.connector?.enforceSplineModeCornerRadius === true,
                socketFacingEndRotation })));
}

export function renderFoxholeConnectorOverstretch(data: FoxholeSceneV2SplineConnectorData): NixieExtensionRenderGraphicsV1 {
    return { id: 'spline-connector-path', kind: 'graphics', ...foxholeRenderLane(FOXHOLE_SPLINE_CONNECTOR_RENDER_LANE),
        commands: [{ op: 'move-to', x: data.startX, y: data.startY }, { op: 'line-to', x: data.endX, y: data.endY },
            { op: 'stroke', color: SPLINE_PATH_INVALID_TINT, width: 6, alpha: 1, cap: 'round' }] };
}

function buildSplineTrim(
    id: string,
    visual: FoxholeSceneV2AssetMetadata['renderLayers'][string] | undefined,
    point: Point,
    tangent: Point,
    data: FoxholeSceneV2SplineConnectorData,
): NixieExtensionRenderSpriteV1 | null {
    if (!visual || visual.width <= 0 || visual.height <= 0) {
        return null;
    }
    const role = id.includes('-back-') ? 'back' : 'front';
    const behavior = resolveConnectorBehavior(data.foxholeKey);
    const anchor = id.endsWith('-ramp')
        ? { x: role === 'back' ? 1 : 0, y: visual.anchorY }
        : behavior.trimSpan
            ? { x: 0.5, y: 0.5 }
            : resolveTrimSocketAnchor(foxholeSceneV2GeometryLayer(visual), role);
    return {
        id,
        kind: 'sprite',
        ...foxholeRenderLane(FOXHOLE_SPLINE_CONNECTOR_RENDER_LANE),
        resourceId: visual.resourceId,
        x: point.x,
        y: point.y,
        rotation: Math.atan2(tangent.y, tangent.x),
        anchorX: anchor.x,
        anchorY: anchor.y,
        scaleX: 0.5,
        scaleY: 0.5,
        alpha: 1,
        ...(data.tint === undefined && !data.blueprint
            ? {}
            : { tint: data.tint ?? 0x335CFF }),
        ...foxholePlanarBrightness(data.brightness, data.blueprint),
    };
}

export function renderFoxholeSceneV2SplineConnector(
    data: FoxholeSceneV2SplineConnectorData,
    asset?: FoxholeSceneV2AssetMetadata,
    destroyedAsset?: FoxholeSceneV2AssetMetadata,
    invalid?: boolean,
): NixieExtensionRenderNodeV1[] {
    const destroyedTier = trenchConnectorTier(data.foxholeKey);
    if (destroyedTier && destroyedAsset) {
        const frames = Object.entries(destroyedAsset.renderLayers).map(([id, visual]) => ({
            ...foxholeSceneV2GeometryLayer(visual), id, textureUrl: visual.resourceId, offsetX: visual.offsetX * 2,
        }));
        const { start, end } = foxholeSceneV2ConnectorEndpoints(data);
        return destroyedTrenchConnectorPieces(destroyedTier, frames, start, end,
            Boolean(data.startAttachmentNodeId || (data.startSocketName && data.socketAttachments?.[data.startSocketName])),
            Boolean(data.endAttachmentNodeId || (data.endSocketName && data.socketAttachments?.[data.endSocketName])))
            .map(piece => ({
                id: `destroyed-trench-${piece.id}`, kind: 'mesh' as const,
                ...foxholeRenderLane(FOXHOLE_SPLINE_CONNECTOR_RENDER_LANE),
                resourceId: piece.textureUrl, positions: piece.positions, uvs: piece.uvs,
                indices: Array.from({ length: piece.positions.length / 2 - 2 }, (_, i) => [0, i + 1, i + 2]).flat(),
                alpha: 1,
                ...(data.tint === undefined && !data.blueprint ? {} : { tint: data.tint ?? 0x335CFF }),
                ...foxholePlanarBrightness(data.brightness, data.blueprint),
            }));
    }
    const behavior = resolveConnectorBehavior(data.foxholeKey, asset?.connector);
    if (behavior.powerline) {
        const invalid = data.powerlineObstructed === true || isFoxholeConnectorLengthInvalid(data);
        return [{ id: 'spline-connector-path', kind: 'graphics',
            ...foxholeRenderLane(resolveFoxholeConnectorRenderLane(data.foxholeKey, FOXHOLE_SPLINE_CONNECTOR_RENDER_LANE)),
            ...foxholePlanarBrightness(data.brightness),
            commands: [{ op: 'move-to', x: data.startX, y: data.startY }, { op: 'line-to', x: data.endX, y: data.endY },
                { op: 'stroke', ...resolveFoxholePowerlineStroke(1, invalid),
                    ...(!invalid && data.blueprint ? { color: 0x335cff } : !invalid && data.tint !== undefined ? { color: data.tint } : {}) }] }];
    }
    if (useFoxholeConnectorOverstretchPreview(data, asset)) return [renderFoxholeConnectorOverstretch(data)];
    invalid ??= isFoxholeSplineConnectorInvalid(data, asset);
    if (invalid && behavior.railTrack) {
        const path = sampleFoxholeSceneV2Connector(data, asset);
        if (isFoxholeRailCurveInvalid(data, asset, path)) return [renderInvalidRailSleepers(path, asset)];
    }
    const blueprint = data.blueprint && asset !== undefined;
    data = { ...data, blueprint, tint: invalid ? SPLINE_PATH_INVALID_TINT : blueprint ? 0x335CFF : foxholeBakedTint(data.tint) };
    const controlPoints = resolveControlPoints(data, asset);
    const ribbon = buildSplineRibbon(data, asset);
    const underlay = asset?.renderLayers.underlay ? buildSplineRibbon(data, asset, asset.renderLayers.underlay, 'spline-connector-underlay') : null;
    const straight = ['straight-telescoping', 'endpoints-only'].includes(asset?.connector?.pathStyle ?? '');
    const chordAngle = Math.atan2(data.endY - data.startY, data.endX - data.startX);
    const startAngle = straight ? chordAngle : data.startRotation;
    const endAngle = straight ? chordAngle : data.endRotation + (data.foxholeKey.includes('pipe') && !behavior.undergroundPipe ? Math.PI : 0);
    const intervalMarkers = buildIntervalMarkers(data, asset);
    const barbedWire = /^wallsplinet[123]$/iu.test(data.foxholeKey) && asset?.renderLayers.barbedwire
        ? buildSplineRibbon(data, asset, asset.renderLayers.barbedwire, 'spline-connector-barbed-wire')
        : null;
    const netOverBuoys = isWaterWallSpline(data.foxholeKey);
    const backTrim = buildSplineTrim(
        'spline-connector-back-trim',
        behavior.renderEndCaps && !netOverBuoys ? asset?.renderLayers.backtrim ?? asset?.renderLayers.backswitch : undefined,
        controlPoints[0],
        { x: Math.cos(startAngle), y: Math.sin(startAngle) },
        data,
    );
    const frontTrim = buildSplineTrim(
        'spline-connector-front-trim',
        behavior.renderEndCaps && !netOverBuoys ? asset?.renderLayers.fronttrim ?? asset?.renderLayers.frontswitch : undefined,
        controlPoints[3],
        { x: Math.cos(endAngle), y: Math.sin(endAngle) },
        data,
    );
    const path: NixieExtensionRenderGraphicsV1 = {
        id: 'spline-connector-path',
        kind: 'graphics',
        ...foxholeRenderLane(FOXHOLE_SPLINE_CONNECTOR_RENDER_LANE),
        ...foxholePlanarBrightness(data.brightness),
        commands: curveCommands(data, controlPoints, ribbon !== null, asset),
    };
    const ramps = [
        buildSplineTrim('spline-connector-back-ramp', data.startAttachmentNodeId || (data.startSocketName && data.socketAttachments?.[data.startSocketName]) ? undefined : asset?.renderLayers.backramp, controlPoints[0], { x: Math.cos(startAngle), y: Math.sin(startAngle) }, data),
        buildSplineTrim('spline-connector-front-ramp', data.endAttachmentNodeId || (data.endSocketName && data.socketAttachments?.[data.endSocketName]) ? undefined : asset?.renderLayers.frontramp, controlPoints[3], { x: Math.cos(endAngle), y: Math.sin(endAngle) }, data),
    ].filter(node => node !== null);
    const switchVisual = asset?.renderLayers.backswitch;
    const stations = switchVisual ? railSwitchStations(data.foxholeKey, data.socketAttachments) : [];
    const switches: NixieExtensionRenderSpriteV1[] = [];
    if (switchVisual && stations.length) {
        const railPath = sampleFoxholeSceneV2Connector(data, asset);
        for (const station of stations) {
            const socket = railPathSocket(data.foxholeKey, railPath, station.name);
            if (socket) switches.push({ id: station.name, kind: 'sprite',
                ...foxholeRenderLane(FOXHOLE_RAIL_SWITCH_RENDER_LANE), resourceId: switchVisual.resourceId,
                x: socket.x, y: socket.y, rotation: socket.rotation, anchorX: 0.5, anchorY: 0,
                scaleX: 0.5, scaleY: 0.5, alpha: 1,
                ...(data.tint !== undefined || data.blueprint ? { tint: data.tint ?? 0x335CFF } : {}),
                ...foxholePlanarBrightness(data.brightness),
            });
        }
    }
    return [
        ...(!ribbon && (invalid || (!backTrim && !frontTrim && !intervalMarkers.length)) ? [path] : []),
        ...[underlay, netOverBuoys ? null : ribbon].filter(node => node !== null),
        ...intervalMarkers,
        ...(barbedWire ? [barbedWire] : []),
        ...ramps,
        ...[backTrim, frontTrim].filter(node => node !== null),
        ...(netOverBuoys && ribbon ? [ribbon] : []),
        ...switches,
    ];
}
