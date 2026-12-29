import type { BoardNodeSnapshot } from '#nixie/plugins/nixie/board/types/node.ts';
import { convertNixieSceneV1ToV2 } from '#nixie/utils/nixie-scene-v2-conversion.ts';
import { applyFoxholePlanElevations } from '../nixie/plan-elevations.ts';
import { convertFoxholePlanNodeToV2 } from '../nixie/scene-v2-conversion.ts';

/** Convert the importer's in-memory layer tree before creating any editable file. */
export function convertLegacyPlanScene(roots: readonly BoardNodeSnapshot[]) {
    const nodesByEntityId = new Map<string, BoardNodeSnapshot>();
    const converted = convertNixieSceneV1ToV2(roots, {
        transformVersion: 2,
        legacySource: { mode: 'external', nodesByEntityId },
        nodeConverters: [convertFoxholePlanNodeToV2],
    });
    const content = applyFoxholePlanElevations(converted.content, nodesByEntityId);
    return { content, issues: converted.report.issues };
}
