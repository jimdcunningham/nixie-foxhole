import { buildArcLengthTable, isSplinePathViable } from '@nixiejs/extension-sdk/scene-v2';
import type { SplinePathConstraints, SplinePathEndpoint } from '@nixiejs/extension-sdk/scene-v2';
import { isTrenchConnector } from './trench-connector.ts';
import { isFoxholeReferenceRoad, resolveConnectorBehavior } from './connector-behavior.ts';
import { isWaterWallSpline } from './water-wall-spline.ts';
import { isBarbedWireFence, sampleBarbedWireFencePath } from './barbed-wire-fence.ts';
import { blendConnectorPathSamples, sampleExtensionPipePath } from './pipe-extension-path.ts';
import { sampleConnectorSplinePath } from './spline-ribbon-mesh.ts';
import type { ConnectorSplinePathSample } from './spline-ribbon-mesh.ts';
import type { FoxholeSceneV2AssetMetadata, FoxholeSceneV2VisualMetadata } from './scene-v2-asset-metadata.ts';
import type { FoxholeSceneV2SplineConnectorData } from './scene-v2-spline-connectors.ts';

export function foxholeSceneV2ConnectorConstraints(data: FoxholeSceneV2SplineConnectorData, asset?: FoxholeSceneV2AssetMetadata): SplinePathConstraints {
    const behavior = resolveConnectorBehavior(data.foxholeKey, asset?.connector);
    const adjustable = behavior.pipeCurveScale && (asset?.connector?.pathStyle === 'spline' || behavior.undergroundPipe);
    const maxBuffer = adjustable && data.maxBuffer > 0 ? data.maxBuffer : undefined;
    const straight = ['straight-telescoping', 'endpoints-only'].includes(asset?.connector?.pathStyle ?? '');
    return { minLength: data.minLength, maxLength: data.maxLength, minRadius: straight ? undefined : data.minRadius,
        maxRadius: !straight && data.maxRadius > data.minRadius ? data.maxRadius : undefined, maxBuffer,
        defaultHandleLength: adjustable ? Math.max(maxBuffer ?? 0, data.minLength * 0.5, data.minRadius)
            : Math.hypot(data.endX - data.startX, data.endY - data.startY) * 0.4,
        curveT: adjustable ? data.curveT : 1,
        maxTargetAngleDeg: data.maxTargetAngleDeg,
        maxArcAngleDeg: data.maxArcAngleDeg };
}

export function foxholeSceneV2ConnectorEndpoints(data: FoxholeSceneV2SplineConnectorData): { start: SplinePathEndpoint; end: SplinePathEndpoint; } {
    return { start: { x: data.startX, y: data.startY, rotation: data.startRotation, handleLength: data.startHandleLength },
        end: { x: data.endX, y: data.endY, rotation: data.endRotation, handleLength: data.endHandleLength } };
}

const LENGTH_EPSILON = 1e-4;

export function isFoxholeConnectorLengthInvalid(data: FoxholeSceneV2SplineConnectorData,
    asset?: FoxholeSceneV2AssetMetadata): boolean {
    if (isFoxholeReferenceRoad(data.foxholeKey.toLowerCase())) return false;
    const chord = Math.hypot(data.endX - data.startX, data.endY - data.startY);
    if (chord > data.maxLength + LENGTH_EPSILON) return true;
    const behavior = resolveConnectorBehavior(data.foxholeKey, asset?.connector);
    const length = behavior.undergroundPipe || behavior.powerline ? chord : sampleFoxholeSceneV2Connector(data, asset).totalLength;
    return length < data.minLength - LENGTH_EPSILON || length > data.maxLength + LENGTH_EPSILON;
}

/** A distant invalid endpoint must stay visible without generating unbounded textures or repeats. */
export function useFoxholeConnectorOverstretchPreview(data: FoxholeSceneV2SplineConnectorData): boolean {
    if (isFoxholeReferenceRoad(data.foxholeKey.toLowerCase()) || resolveConnectorBehavior(data.foxholeKey).powerline) return false;
    const chord = Math.hypot(data.endX - data.startX, data.endY - data.startY);
    // Water walls cap their buoy count and retain useful textured geometry on long spans.
    const detailLimit = isWaterWallSpline(data.foxholeKey) ? 4096 : 1024;
    return chord > Math.max(detailLimit, data.maxLength + LENGTH_EPSILON);
}

export function isFoxholeRailCurveInvalid(data: FoxholeSceneV2SplineConnectorData, asset: FoxholeSceneV2AssetMetadata | undefined,
    path: ConnectorSplinePathSample): boolean {
    const { start, end } = foxholeSceneV2ConnectorEndpoints(data);
    const constraints = foxholeSceneV2ConnectorConstraints(data, asset);
    if (!isSplinePathViable(start, end, constraints, path, { enforceLengthLimits: false, socketFacingEndRotation: false })) return true;

    const minRadius = asset?.connector?.minRadiusCm === undefined ? constraints.minRadius ?? 0 : asset.connector.minRadiusCm * 0.32;
    if (minRadius <= 0) return false;
    for (let index = 1; index < path.points.length - 1; index++) {
        const a = path.points[index - 1]!, b = path.points[index]!, c = path.points[index + 1]!;
        const dx = b.x - a.x, dy = b.y - a.y, ex = c.x - b.x, ey = c.y - b.y;
        const incoming = Math.hypot(dx, dy), outgoing = Math.hypot(ex, ey);
        if (incoming < 1e-6 || outgoing < 1e-6) continue;
        const cross = Math.abs(dx * ey - dy * ex);
        if (cross < 1e-6) {
            if (dx * ex + dy * ey < 0) return true;
            continue;
        }
        // Circumradius of the three sampled points, using four times the triangle area.
        const radius = incoming * outgoing * Math.hypot(c.x - a.x, c.y - a.y) / (2 * cross);
        if (radius + 1e-4 < minRadius) return true;
    }
    return false;
}

export function sampleFoxholeSceneV2Connector(data: FoxholeSceneV2SplineConnectorData, asset?: FoxholeSceneV2AssetMetadata): ConnectorSplinePathSample {
    const behavior = resolveConnectorBehavior(data.foxholeKey, asset?.connector);
    const style = behavior.undergroundPipe ? 'spline' : asset?.connector?.pathStyle;
    const { start, end } = foxholeSceneV2ConnectorEndpoints(data);
    if (isBarbedWireFence(data.foxholeKey)) {
        return sampleBarbedWireFencePath(start, end, foxholeSceneV2ConnectorConstraints(data, asset));
    }
    if (isTrenchConnector(data.foxholeKey) || style === 'straight-telescoping' || style === 'endpoints-only' || behavior.mineSpline || data.foxholeKey.toLowerCase().includes('cranerail')) {
        const points = [{ x: start.x, y: start.y }, { x: end.x, y: end.y }];
        const lengths = buildArcLengthTable(points);
        return { points, lengths, totalLength: lengths.at(-1) ?? 0 };
    }
    const constraints = foxholeSceneV2ConnectorConstraints(data, asset);
    if (style === 'spline' && behavior.pipeExtension) {
        if (data.foxholeKey.toLowerCase() === 'facilitypipe') {
            // BPFacilityPipe inherits the native SplineConnectorComponent MinBuffer (100 cm).
            const minBuffer = (asset?.connector?.minBufferCm ?? 100) * 0.32;
            return sampleExtensionPipePath(start, end, constraints, minBuffer);
        }
        const routingEnd = behavior.undergroundPipe ? { ...end, rotation: end.rotation + Math.PI } : end;
        const rigid = sampleExtensionPipePath(start, routingEnd, constraints);
        if (constraints.curveT === 0) return rigid;
        const bezierEnd = data.foxholeKey.toLowerCase().includes('pipe') && !behavior.undergroundPipe
            ? { ...routingEnd, rotation: routingEnd.rotation + Math.PI } : routingEnd;
        const curved = sampleConnectorSplinePath(start, bezierEnd, { ...constraints, curveT: 1 });
        return constraints.curveT === 1 ? curved : blendConnectorPathSamples(rigid, curved, constraints.curveT ?? 0);
    }
    return sampleConnectorSplinePath(start, end, constraints);
}

/** Published dimensions already contain the board scale; the shared V1 geometry expects source pixels. */
export function foxholeSceneV2GeometryLayer(visual: FoxholeSceneV2VisualMetadata) {
    return { width: visual.width * 2, height: visual.height * 2, anchorX: visual.anchorX, anchorY: visual.anchorY,
        offsetY: visual.offsetY * 2, ...(visual.nativeSurface ? { nativeSurface: visual.nativeSurface } : {}) };
}
