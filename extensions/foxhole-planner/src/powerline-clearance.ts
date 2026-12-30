import type {
    NixieComponentEntitySnapshotV1,
    NixieEntityRendererContextV1,
} from '@nixiejs/extension-sdk/scene-v2';
import {
    resolveFoxholeSceneV2WorldMatrices,
} from './scene-v2-attachments.ts';
import { createFoxholeSpatialProjection, type FoxholeSpatialPoint } from './scene-v2-spatial-transforms.ts';
import { POWERLINE_SEGMENTS, powerlinePath } from './powerline-path.ts';
import type { FoxholeSceneV2AssetMetadata } from './scene-v2-asset-metadata.ts';
import type { FoxholeSceneV2SplineConnectorData } from './scene-v2-spline-connectors.ts';
import { foxholeFootprintPolygons, foxholeLineBounds, foxholeLineTouchesPolygon, type FoxholeSceneV2Point } from './scene-v2-footprints.ts';

const DEFAULT_POWERLINE_CLEARANCE = 3.2;

function componentData(entity: NixieComponentEntitySnapshotV1, ownerId: string, componentId: string) {
    return entity.components.find(component => component.ownerId === ownerId && component.componentId === componentId
        && component.definitionAvailable)?.data;
}

// Clip each rendered segment to the obstacle's height range before testing XY.
// The lowest part of a span may lie well outside the building footprint.
function crossesHeightBand(points: FoxholeSpatialPoint[], polygon: FoxholeSceneV2Point[],
    bottom: number, top: number, clearance: number) {
    for (let i = 1; i < points.length; i++) {
        const a = points[i - 1]!, b = points[i]!;
        if (Math.min(a[2], b[2]) > top || Math.max(a[2], b[2]) < bottom) continue;
        const dz = b[2] - a[2];
        const from = dz ? Math.max(0, ((dz > 0 ? bottom : top) - a[2]) / dz) : 0;
        const to = dz ? Math.min(1, ((dz > 0 ? top : bottom) - a[2]) / dz) : 1;
        const at = (t: number) => ({ x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t });
        if (foxholeLineTouchesPolygon(at(from), at(to), polygon, clearance)) return true;
    }
    return false;
}

/** Use spatially resolved socket endpoints. Keep planar checks for assets without model bounds. */
export function findFoxholePowerlineObstructions(
    entity: NixieComponentEntitySnapshotV1,
    data: FoxholeSceneV2SplineConnectorData,
    context: NixieEntityRendererContextV1,
    metadata: Record<string, FoxholeSceneV2AssetMetadata>,
    worldMatrices?: ReturnType<typeof resolveFoxholeSceneV2WorldMatrices>,
    candidates?: (bounds: ReturnType<typeof foxholeLineBounds>) => NixieComponentEntitySnapshotV1[],
    projection?: ReturnType<typeof createFoxholeSpatialProjection>,
): string[] {
    if (data.foxholeKey !== 'powerline') {
        return [];
    }
    const matrices = worldMatrices ?? resolveFoxholeSceneV2WorldMatrices(context);
    const connectorMatrix = matrices.get(entity.entityId);
    if (!connectorMatrix) {
        return [];
    }
    const frame = projection ?? createFoxholeSpatialProjection(context.entities);
    const a = frame.toWorld(entity, [data.startX, data.startY, data.startZ ?? 0]);
    const b = frame.toWorld(entity, [data.endX, data.endY, data.endZ ?? 0]);
    const start = { x: a[0], y: a[1] }, end = { x: b[0], y: b[1] };
    let points: FoxholeSpatialPoint[] | undefined;
    const connectorScale = Math.max(Math.hypot(connectorMatrix.a, connectorMatrix.b), Math.hypot(connectorMatrix.c, connectorMatrix.d));
    const clearance = (Number.isFinite(data.maxBuffer) && data.maxBuffer >= 0 ? data.maxBuffer : DEFAULT_POWERLINE_CLEARANCE) * connectorScale;
    const attachedHosts = new Set([data.startAttachmentNodeId, data.endAttachmentNodeId].filter((id): id is string => Boolean(id)));
    const nearby = candidates?.(foxholeLineBounds(start, end, clearance)) ?? context.entities;
    return nearby.flatMap(candidate => {
        if (candidate.entityId === entity.entityId || attachedHosts.has(candidate.entityId)
            || componentData(candidate, 'nixie.foxhole-planner', 'spline-connector')
            || componentData(candidate, 'nixie.foxhole-planner', 'connector')) {
            return [];
        }
        const assetId = componentData(candidate, 'nixie.foxhole-planner', 'asset')?.assetId;
        const asset = typeof assetId === 'string' ? metadata[assetId] : undefined;
        const world = matrices.get(candidate.entityId);
        if (!asset || asset.isVehicle || asset.isItem || !world) {
            return [];
        }
        const obstructed = foxholeFootprintPolygons(asset, world).some(polygon => {
            if (!foxholeLineTouchesPolygon(start, end, polygon, clearance)) return false;
            const model = asset.model;
            if (!model || !(model.height > 0) || !Number.isFinite(model.height + model.offsetZ)) return true;
            // Estimate vertical extent from the generated model bounds, including parent transforms.
            let low = Infinity, high = -Infinity;
            for (const x of [model.offsetX - model.width / 2, model.offsetX + model.width / 2]) {
                for (const y of [model.offsetY - model.depth / 2, model.offsetY + model.depth / 2]) {
                    for (const z of [model.offsetZ - model.height / 2, model.offsetZ + model.height / 2]) {
                        const height = frame.toWorld(candidate, [x, y, z])[2];
                        low = Math.min(low, height);
                        high = Math.max(high, height);
                    }
                }
            }
            if (!Number.isFinite(low + high)) return true;
            if (!points) {
                const path = powerlinePath(a, b);
                points = Array.from({ length: POWERLINE_SEGMENTS + 1 }, (_, i) => path.at(i / POWERLINE_SEGMENTS));
            }
            return crossesHeightBand(points, polygon, low - clearance, high + clearance, clearance);
        });
        return obstructed ? [candidate.entityId] : [];
    });
}
