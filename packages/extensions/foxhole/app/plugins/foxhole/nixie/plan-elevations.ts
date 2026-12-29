import { readNixieCoreTransformV2 } from '@nixiejs/extension-sdk/scene-v2';
import type { NixieSceneV2DocumentV1 } from '@nixiejs/extension-sdk/scene-v2';
import manifest from '../../../../public/foxhole/assets/manifest.v1.json' with { type: 'json' };
import { createFoxholeSceneV2AssetMetadata } from '../../../../../../../extensions/foxhole-planner/src/scene-v2-asset-metadata.ts';
import type { PublishedFoxholeManifestForSceneV2 } from '../../../../../../../extensions/foxhole-planner/src/scene-v2-asset-metadata.ts';
import { foxholeFoundationBuildSurfaces } from '../../../../../../../extensions/foxhole-planner/src/foundation-build-surfaces.ts';
import type { BoardNodeSnapshot } from '#nixie/plugins/nixie/board/types/node.ts';
import { resolveFoxholePlanElevations } from './legacy-attachment-repair.ts';

/** Use the original input for the ordinary deck support check without a recovery snapshot. */
export function applyFoxholePlanElevations(
    content: NixieSceneV2DocumentV1,
    input: ReadonlyMap<string, BoardNodeSnapshot>,
): NixieSceneV2DocumentV1 {
    const ids = new Set<string>();
    for (const entity of content.entities) {
        for (const component of entity.components) {
            if (component.ownerId === 'nixie.foxhole-planner' && component.componentId === 'asset'
                && typeof component.data.assetId === 'string') ids.add(component.data.assetId);
        }
    }
    if (!ids.size) return content;

    // A file can be imported before the editor selects a catalog. Use the same
    // FoxWatch metadata derivation on just the products present in this file.
    const source = manifest as unknown as PublishedFoxholeManifestForSceneV2;
    const { assets } = createFoxholeSceneV2AssetMetadata({ ...source, assets: source.assets?.filter(asset => ids.has(asset.id)) });
    if (!Object.values(assets).some(asset => foxholeFoundationBuildSurfaces(asset).length)) return content;
    const snapshots = content.entities.map(entity => ({
        ...entity,
        components: entity.components.map(component => ({ ...component,
            definitionAvailable: component.ownerId === 'nixie.core' || component.ownerId === 'nixie.foxhole-planner',
        })),
    }));
    const repairs = resolveFoxholePlanElevations(snapshots, new Map(Object.entries(assets)), input);
    if (!repairs.length) return content;
    const byId = new Map(repairs.map(repair => [repair.entityId, repair]));
    return { ...content, entities: content.entities.map((entity, index) => {
        const repair = byId.get(entity.entityId);
        if (!repair || repair.expectedRevision !== entity.revision) return entity;
        const pose = readNixieCoreTransformV2(snapshots[index]!);
        if (!pose || pose.position.z !== 0) return entity;
        return { ...entity, components: entity.components.map(component =>
            component.ownerId === 'nixie.core' && component.componentId === 'transform'
                ? { ...component, data: { ...component.data, position: { ...pose.position, z: repair.elevation } } }
                : component) };
    }) };
}
