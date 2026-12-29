import type { BoardNodeSnapshot } from '#nixie/plugins/nixie/board/types/node.ts';
import { convertNixieSceneV1ToV2 } from '#nixie/utils/nixie-scene-v2-conversion.ts';
import {
    NIXIE_SCENE_V2_CORE_OWNER_ID,
    NIXIE_SCENE_V2_LEGACY_SOURCE_COMPONENT_ID,
    NIXIE_SCENE_V2_LEGACY_SOURCE_IMAGE_COMPONENT_ID,
} from '#nixie-internal/desktop-extensions/scene-v2-core-components.ts';
import {
    NIXIE_SCENE_V2_COMPRESSED_LEGACY_COMPONENT_ID,
    NIXIE_SCENE_V2_LARGE_LEGACY_COMPONENT_ID,
    NIXIE_SCENE_V2_LEGACY_PART_PREFIX,
} from '#nixie-internal/desktop-extensions/scene-v2-large-text.ts';
import { applyFoxholePlanElevations } from '../nixie/plan-elevations.ts';
import { convertFoxholePlanNodeToV2 } from '../nixie/scene-v2-conversion.ts';

/** Convert the importer's in-memory layer tree before creating any editable file. */
export function convertLegacyPlanScene(roots: readonly BoardNodeSnapshot[]) {
    const converted = convertNixieSceneV1ToV2(roots, {
        transformVersion: 2,
        nodeConverters: [convertFoxholePlanNodeToV2],
    });
    // Resolving deck support needs the original layer and placement. Once resolved,
    // a new plan owns only native components. Existing project upgrades are separate.
    const content = applyFoxholePlanElevations(converted.content);
    for (const entity of content.entities) {
        entity.components = entity.components.filter(({ ownerId, componentId }) =>
            ownerId !== NIXIE_SCENE_V2_CORE_OWNER_ID || (
                componentId !== NIXIE_SCENE_V2_LEGACY_SOURCE_COMPONENT_ID
                && componentId !== NIXIE_SCENE_V2_LEGACY_SOURCE_IMAGE_COMPONENT_ID
                && componentId !== NIXIE_SCENE_V2_LARGE_LEGACY_COMPONENT_ID
                && componentId !== NIXIE_SCENE_V2_COMPRESSED_LEGACY_COMPONENT_ID
                && !componentId.startsWith(NIXIE_SCENE_V2_LEGACY_PART_PREFIX)
            ));
    }
    return { content, issues: converted.report.issues };
}
