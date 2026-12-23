import type { NixieComponentEntitySnapshotV1 as Entity, NixieEntityRendererContextV1 as Context } from '@nixiejs/extension-sdk/scene-v2';
import type { FoxholeSceneV2AssetMetadata } from './scene-v2-asset-metadata.ts';
import type { FoxholeSceneV2SplineConnectorData } from './scene-v2-spline-connectors.ts';
import { readFixedRailEndpoint } from './fixed-region-rails.ts';
import { resolveSpatialAttachments } from './scene-v2-spatial-sockets.ts';
import type { createFoxholeSpatialProjection } from './scene-v2-spatial-transforms.ts';

export function resolveFoxholeSpatialSplineAttachments(entity: Entity, spline: FoxholeSceneV2SplineConnectorData,
    context: Context, metadata: Record<string, FoxholeSceneV2AssetMetadata>,
    projection?: ReturnType<typeof createFoxholeSpatialProjection>, visited?: ReadonlySet<string>) {
    return resolveSpatialAttachments(entity, spline, context, metadata, projection, readFixedRailEndpoint, visited);
}
