import type { RetainedInternalExtensionUi } from '#nixie-internal/desktop-extensions/ui-routing.ts';
import { FOXHOLE_NIXIE_CONTRIBUTION_SOURCE_IDS, FOXHOLE_TOGGLE_BLUEPRINT_COMMAND_ID } from './contribution-source-ids.ts';
import { foxholeMapSettings } from './map-settings.ts';
import { foxholeSceneMapRendererSetting } from './scene-map-renderer-setting.ts';

/** Bundled controls and shortcuts without an SDK declaration. */
export function createFoxholeRetainedSceneV2Ui(development: boolean): RetainedInternalExtensionUi[] {
    return [{
        sourceId: FOXHOLE_NIXIE_CONTRIBUTION_SOURCE_IDS.map,
        settings: [...foxholeMapSettings, ...(development ? [foxholeSceneMapRendererSetting] : [])].map(setting => setting.id),
        commands: ['foxhole.map.toggle'],
        menus: ['foxhole.map.menu.separator', 'foxhole.map.menu.toggle'],
        leftSidebar: ['foxhole-war-shell'],
    }, {
        sourceId: FOXHOLE_NIXIE_CONTRIBUTION_SOURCE_IDS.blueprint,
        commands: [FOXHOLE_TOGGLE_BLUEPRINT_COMMAND_ID],
    }, {
        sourceId: FOXHOLE_NIXIE_CONTRIBUTION_SOURCE_IDS.sceneFaction,
        menus: ['foxhole.scene.showFlags', 'foxhole.scene.animateFlags'],
    }];
}
