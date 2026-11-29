import { getFoxholeLegacyStructureCatalog } from '#foxhole/plugins/foxhole/nixie/legacy-asset-catalog.ts';
import { isPowerlineConnector } from '#foxhole/plugins/foxhole/nixie/spline-connector.ts';
import { FOXHOLE_TOGGLE_BLUEPRINT_COMMAND_ID } from '#foxhole/plugins/foxhole/nixie/contribution-source-ids.ts';
import { defineContribution } from '#nixie/plugins/nixie/registry/index.ts';
import type { NixieCommandDefinition } from '#nixie/plugins/nixie/registry/types.ts';
import { getNixieEditorDocumentSessionBridge } from '#nixie/utils/nixie-editor-document-session-bridge.ts';
import { useNixieRegistry } from '#nixie/composables/useNixieRegistry.ts';
import type { NixieSceneV2EditorRuntimeController } from '#nixie/utils/nixie-scene-v2-editor-runtime.ts';
import { isNixieSceneV2EntityEffectivelyLocked } from '#nixie-internal/desktop-extensions/scene-v2-entity-access.ts';

const blueprintOwnerId = 'nixie.foxhole-planner';

function blueprintTargets(controller: NixieSceneV2EditorRuntimeController) {
    if (!controller.selection.ids.length) return [];
    const catalog = getFoxholeLegacyStructureCatalog();
    const entities = controller.entities;
    const byId = new Map(entities.map(entity => [entity.entityId, entity]));
    return controller.selection.ids.flatMap(entityId => {
        const entity = byId.get(entityId);
        if (!entity || isNixieSceneV2EntityEffectivelyLocked(entities, entityId, byId)) return [];
        const components = entity.components.filter(component => component.ownerId === blueprintOwnerId && component.definitionAvailable);
        const spline = components.find(component => component.componentId === 'spline-connector');
        const assetRef = components.find(component => component.componentId === 'asset' && component.data.catalogId === 'foxhole.structures');
        const key = spline?.data.foxholeKey ?? assetRef?.data.assetId;
        if (typeof key !== 'string') return [];
        const asset = catalog.assetByKey[key];
        if (!asset?.canBlueprint || asset.isDestroyed || (spline && isPowerlineConnector(key, catalog.structureByKey[key]?.connector))) return [];
        const appearance = components.find(component => component.componentId === 'appearance');
        if (appearance?.data.destroyed === true || appearance?.data.packaged === true) return [];
        return [{ entityId, componentId: spline ? 'spline-connector' : 'appearance',
            blueprint: (spline ?? appearance)?.data.blueprint === true }];
    });
}

function getBlueprintController() {
    const session = getNixieEditorDocumentSessionBridge();
    const controller = session?.isSceneV2Active.value ? session.sceneV2Editor.value?.controller : undefined;
    return controller && !useNixieRegistry().getCommand('nixie.foxhole-planner.selection.toggle-blueprint') ? controller : undefined;
}

const toggleBlueprintCommand: NixieCommandDefinition = {
    id: FOXHOLE_TOGGLE_BLUEPRINT_COMMAND_ID,
    type: 'editor',
    name: 'Toggle Blueprint',
    description: 'Toggle Blueprint on eligible selected Foxhole assets.',
    icon: 'ph:blueprint',
    availableWhen: { surfaces: ['scene-v2'] },
    defaultKeybinding: { primary: { key: 'b', shift: true } },
    ignoreKeyRepeat: true,
    enabled: context => {
        const controller = getBlueprintController();
        return context.capabilities.canEdit && !!controller && blueprintTargets(controller).length > 0;
    },
    run: async context => {
        const controller = getBlueprintController();
        if (!context.capabilities.canEdit || !controller) return;
        const targets = blueprintTargets(controller);
        if (!targets.length) return;
        const blueprint = targets.some(target => !target.blueprint);
        const updates = targets.filter(target => target.blueprint !== blueprint)
            .map(({ entityId, componentId }) => ({ entityId, ownerId: blueprintOwnerId, componentId,
                createIfMissing: componentId === 'appearance', set: { blueprint } }));
        const generation = controller.documentGeneration;
        await controller.updateEntityComponentsFinalized(updates, {
            isCurrent: () => getBlueprintController() === controller && controller.documentGeneration === generation,
        });
    },
};

export default defineContribution({ commands: [toggleBlueprintCommand] });
