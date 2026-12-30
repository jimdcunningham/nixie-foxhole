import { railLengthTolerance } from './rail-path-sockets.ts';
import { buildArcLengthTable, evaluateSplinePathViolations, isSplinePathViable } from '@nixiejs/extension-sdk/scene-v2';
import type { SplinePathConstraints, SplinePathEndpoint } from '@nixiejs/extension-sdk/scene-v2';
import { isTrenchConnector } from './trench-connector.ts';
import { CONNECTOR_LENGTH_TOLERANCE } from './connector-length.ts';
import { isFoxholeReferenceRoad, requiresStraightConnectorSocketAlignment, resolveConnectorBehavior, usesSocketFacingEndRotation } from './connector-behavior.ts';
import { isWaterWallSpline } from './water-wall-spline.ts';
import { isBarbedWireFence, sampleBarbedWireFencePath } from './barbed-wire-fence.ts';
import { blendConnectorPathSamples, isExtensionPipeGeometryViable, sampleExtensionPipePath } from './pipe-extension-path.ts';
import { sampleConnectorSplinePath } from './spline-ribbon-mesh.ts';
import type { ConnectorSplinePathSample } from './spline-ribbon-mesh.ts';
import type { FoxholeSceneV2AssetMetadata, FoxholeSceneV2ConnectorMetadata, FoxholeSceneV2VisualMetadata } from './scene-v2-asset-metadata.ts';
import type { FoxholeSceneV2SplineConnectorData } from './scene-v2-spline-connectors.ts';
import { railUsesBothHeadings, sampleRailConnectorPath } from './rail-connector-path.ts';

// The importer can sample the same paths directly from a hydrated FoxWatch connector.
type ConnectorGeometryAsset = {
    connector?: Pick<FoxholeSceneV2ConnectorMetadata, 'pathStyle' | 'behavior' | 'minRadiusCm' | 'maxRadiusCm'
        | 'minBufferCm' | 'maxBufferCm' | 'minLengthCm' | 'maxLengthCm'>;
};

// Saved paths can retain their original key after a tier change. Both the
// renderer and placement checks must use the asset selected in the inspector.
export function selectedFoxholeSplineTier(data: FoxholeSceneV2SplineConnectorData, tier: unknown,
    catalog: Readonly<Record<string, FoxholeSceneV2AssetMetadata>>) {
    return typeof tier === 'string' && tier !== data.foxholeKey && catalog[tier]?.connector
        ? { ...data, foxholeKey: tier } : data;
}

export function foxholeSceneV2ConnectorConstraints(data: FoxholeSceneV2SplineConnectorData, asset?: ConnectorGeometryAsset): SplinePathConstraints {
    const behavior = resolveConnectorBehavior(data.foxholeKey, asset?.connector);
    const adjustable = behavior.pipeCurveScale && (asset?.connector?.pathStyle === 'spline' || behavior.undergroundPipe);
    const buffer = data.maxBuffer ?? (asset?.connector?.maxBufferCm ?? 0) * 0.32;
    const maxBuffer = adjustable && buffer > 0 ? buffer : undefined;
    const straight = ['straight-telescoping', 'endpoints-only'].includes(asset?.connector?.pathStyle ?? '');
    const blueprint = data.foxholeKey === 'facilitypipe' ? asset?.connector : undefined;
    const minRadius = blueprint?.minRadiusCm === undefined ? data.minRadius : blueprint.minRadiusCm * 0.32;
    const maxRadius = blueprint?.maxRadiusCm === undefined ? data.maxRadius : blueprint.maxRadiusCm * 0.32;
    return { ...connectorLengthLimits(data, asset), minRadius: straight ? undefined : minRadius,
        maxRadius: !straight && maxRadius > minRadius ? maxRadius : undefined, maxBuffer,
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

function connectorLengthLimits(data: FoxholeSceneV2SplineConnectorData, asset?: ConnectorGeometryAsset) {
    const blueprint = data.foxholeKey === 'facilitypipe' ? asset?.connector : undefined;
    return { minLength: blueprint?.minLengthCm === undefined ? data.minLength : blueprint.minLengthCm * 0.32,
        maxLength: blueprint?.maxLengthCm === undefined ? data.maxLength : blueprint.maxLengthCm * 0.32 };
}

export function isFoxholeConnectorLengthInvalid(data: FoxholeSceneV2SplineConnectorData, asset?: FoxholeSceneV2AssetMetadata): boolean {
    return !!foxholeConnectorLengthFailure(data, asset);
}

export function foxholeConnectorLengthFailure(data: FoxholeSceneV2SplineConnectorData, asset?: FoxholeSceneV2AssetMetadata) {
    if (isFoxholeReferenceRoad(data.foxholeKey.toLowerCase())) return;
    const chord = Math.hypot(data.endX - data.startX, data.endY - data.startY);
    const { minLength, maxLength } = connectorLengthLimits(data, asset);
    const tolerance = resolveConnectorBehavior(data.foxholeKey, asset?.connector).railTrack
        ? railLengthTolerance(asset?.connector?.maxLengthCm, data)
        : CONNECTOR_LENGTH_TOLERANCE;
    if (chord < minLength - tolerance) return 'ConnectorTooShort';
    if (chord > maxLength + tolerance) return 'ConnectorTooLong';
}

/** Keep extreme geometry editable without generating unbounded textures or repeats. */
export function useFoxholeConnectorOverstretchPreview(data: FoxholeSceneV2SplineConnectorData, asset?: ConnectorGeometryAsset): boolean {
    const behavior = resolveConnectorBehavior(data.foxholeKey, asset?.connector);
    if (isFoxholeReferenceRoad(data.foxholeKey.toLowerCase()) || behavior.powerline) return false;
    const chord = Math.hypot(data.endX - data.startX, data.endY - data.startY);
    // Water walls cap their buoy count and retain useful textured geometry on long spans.
    const detailLimit = isWaterWallSpline(data.foxholeKey) ? 4096 : 1024;
    const limit = Math.max(detailLimit, connectorLengthLimits(data, asset).maxLength + LENGTH_EPSILON);
    if (chord > limit) return true;
    if (!behavior.railTrack) return false;
    // A legal rail arc can be longer than its chord. Reserve the fallback for
    // extreme arcs, such as a near loop whose end is behind its start.
    return sampleFoxholeSceneV2Connector(data, asset).totalLength > 4 * limit;
}

export function isFoxholeRailEndBehindStart(data: FoxholeSceneV2SplineConnectorData): boolean {
    const forward = (data.endX - data.startX) * Math.cos(data.startRotation)
        + (data.endY - data.startY) * Math.sin(data.startRotation);
    return forward < -LENGTH_EPSILON;
}

export function isFoxholeRailCurveInvalid(data: FoxholeSceneV2SplineConnectorData, asset: FoxholeSceneV2AssetMetadata | undefined,
    path: ConnectorSplinePathSample): boolean {
    return !railCurveFailures(data, asset, path).next().done;
}

function* railCurveFailures(data: FoxholeSceneV2SplineConnectorData, asset: FoxholeSceneV2AssetMetadata | undefined,
    path: ConnectorSplinePathSample) {
    if (isFoxholeRailEndBehindStart(data)) yield 'ConnectorConfigurationInvalid';
    const { start, end } = foxholeSceneV2ConnectorEndpoints(data);
    const constraints = foxholeSceneV2ConnectorConstraints(data, asset);
    // MaxArcAngle from the native connector has not been verified as a chord-relative angle.
    // A semicircle naturally leaves the first socket at 90 degrees to its chord.
    if (!isSplinePathViable(start, end, { ...constraints, maxArcAngleDeg: undefined }, path,
        { enforceLengthLimits: false, socketFacingEndRotation: false })) yield 'ConnectorConfigurationInvalid';
    if (path.points.length >= 2) {
        const next = path.points[1]!;
        if ((next.x - start.x) * Math.cos(start.rotation) + (next.y - start.y) * Math.sin(start.rotation) < -1e-6) yield 'ConnectorConfigurationInvalid';
    }

    const minimumRadius = minimumFoxholeRailPathRadius(path);
    if (minimumRadius === 0) yield 'ConnectorConfigurationInvalid';
    else if (minimumRadius + LENGTH_EPSILON < foxholeRailMinimumRadius(data, asset)) yield 'ConnectorRadiusInvalid';
}

/** The same length, shape and radius verdict drives snapping, renderer tint and placement feedback. */
export function foxholeSplineConnectorFailure(...args: Parameters<typeof foxholeSplineConnectorFailures>) {
    return foxholeSplineConnectorFailures(...args).next().value;
}

export function* foxholeSplineConnectorFailures(data: FoxholeSceneV2SplineConnectorData, asset?: FoxholeSceneV2AssetMetadata) {
    const key = data.foxholeKey.toLowerCase();
    if (isFoxholeReferenceRoad(key)) return;
    const length = foxholeConnectorLengthFailure(data, asset);
    if (length) yield length;
    const behavior = resolveConnectorBehavior(key, asset?.connector);
    if (behavior.undergroundPipe) return;
    if (behavior.railTrack) {
        yield* railCurveFailures(data, asset, sampleFoxholeSceneV2Connector(data, asset));
        return;
    }
    const { start, end } = foxholeSceneV2ConnectorEndpoints(data);
    const constraints = foxholeSceneV2ConnectorConstraints(data, asset);
    const style = asset?.connector?.pathStyle;
    const socketFacingEndRotation = key.includes('pipe');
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
    if (style === 'spline' && behavior.pipeExtension && !isExtensionPipeGeometryViable(start, end, constraints,
        key === 'facilitypipe' ? foxholePipelineMinBuffer(asset) : undefined)) yield 'ConnectorConfigurationInvalid';
    const violations = evaluateSplinePathViolations(start, end, constraints, sampleFoxholeSceneV2Connector(data, asset),
        { enforceLengthLimits: false, enforceMinRadius: key !== 'facilitypipe' && asset?.connector?.enforceSplineModeCornerRadius === true,
            socketFacingEndRotation });
    for (const violation of violations) yield violation === 'radius-below-min' ? 'ConnectorRadiusInvalid' : 'ConnectorConfigurationInvalid';
}

function foxholeRailMinimumRadius(data: FoxholeSceneV2SplineConnectorData, asset?: FoxholeSceneV2AssetMetadata): number {
    const radiusCm = asset?.connector?.minRadiusCm;
    return radiusCm === undefined ? data.minRadius : radiusCm * 0.32;
}

function minimumFoxholeRailPathRadius(path: ConnectorSplinePathSample): number {
    let minimum = Infinity;
    for (let index = 1; index < path.points.length - 1; index++) {
        const a = path.points[index - 1]!, b = path.points[index]!, c = path.points[index + 1]!;
        const dx = b.x - a.x, dy = b.y - a.y, ex = c.x - b.x, ey = c.y - b.y;
        const incoming = Math.hypot(dx, dy), outgoing = Math.hypot(ex, ey);
        if (incoming < 1e-6 || outgoing < 1e-6) continue;
        const cross = Math.abs(dx * ey - dy * ex);
        if (cross < 1e-6) {
            if (dx * ex + dy * ey < 0) return 0;
            continue;
        }
        // Circumradius of the three sampled points, using four times the triangle area.
        const radius = incoming * outgoing * Math.hypot(c.x - a.x, c.y - a.y) / (2 * cross);
        minimum = Math.min(minimum, radius);
    }
    return minimum;
}

export function sampleFoxholeSceneV2Connector(data: FoxholeSceneV2SplineConnectorData, asset?: ConnectorGeometryAsset): ConnectorSplinePathSample {
    const behavior = resolveConnectorBehavior(data.foxholeKey, asset?.connector);
    const style = behavior.undergroundPipe ? 'spline' : asset?.connector?.pathStyle;
    const { start, end } = foxholeSceneV2ConnectorEndpoints(data);
    if (behavior.railTrack) return sampleRailConnectorPath(start, end, railUsesBothHeadings(data));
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
            const minBuffer = foxholePipelineMinBuffer(asset);
            return sampleExtensionPipePath(start, end, constraints, minBuffer);
        }
        const routingEnd = behavior.undergroundPipe ? { ...end, rotation: end.rotation + Math.PI } : end;
        const rigid = sampleExtensionPipePath(start, routingEnd, constraints);
        if (constraints.curveT === 0) return rigid;
        // Underground ends already store the Bézier tangent. Only rigid routing needs the opposite direction.
        const bezierEnd = usesSocketFacingEndRotation(data.foxholeKey, behavior)
            ? { ...end, rotation: end.rotation + Math.PI } : end;
        const curved = sampleConnectorSplinePath(start, bezierEnd, { ...constraints, curveT: 1 });
        return constraints.curveT === 1 ? curved : blendConnectorPathSamples(rigid, curved, constraints.curveT ?? 0);
    }
    return sampleConnectorSplinePath(start, end, constraints);
}

export function foxholePipelineMinBuffer(asset?: ConnectorGeometryAsset): number {
    // Retain the Planner's 1 m fallback until FoxWatch can verify the unserialized native default.
    return (asset?.connector?.minBufferCm ?? 100) * 0.32;
}

/** Published dimensions already contain the board scale; the shared V1 geometry expects source pixels. */
export function foxholeSceneV2GeometryLayer(visual: FoxholeSceneV2VisualMetadata) {
    return { width: visual.width * 2, height: visual.height * 2, anchorX: visual.anchorX, anchorY: visual.anchorY,
        offsetY: visual.offsetY * 2, ...(visual.nativeSurface ? { nativeSurface: visual.nativeSurface } : {}) };
}
