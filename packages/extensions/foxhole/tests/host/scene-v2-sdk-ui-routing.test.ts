import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { shallowRef } from 'vue';
import { parseNixieExtensionManifestV1 } from '@nixiejs/extension-sdk';
import { NixieRegistry } from '#nixie/plugins/nixie/registry/index.ts';
import type { NixiePrimaryToolbarContext } from '#nixie/plugins/nixie/registry/types.ts';

import { registerNixieEditorDocumentSessionBridge } from '#nixie/utils/nixie-editor-document-session-bridge.ts';
import { createExternalDeclarativeContribution } from '#nixie-internal/desktop-extensions/contribution-adapter.ts';
import { createNixieSurfaceRoutedSdkUi } from '#nixie-internal/desktop-extensions/ui-routing.ts';
import { createFoxholeRetainedSceneV2Ui } from '#foxhole/plugins/foxhole/nixie/scene-v2-retained-ui.ts';
import { FOXHOLE_NIXIE_CONTRIBUTION_SOURCE_IDS as sources, FOXHOLE_TOGGLE_BLUEPRINT_COMMAND_ID } from '#foxhole/plugins/foxhole/nixie/contribution-source-ids.ts';
import blueprintContribution from '#foxhole/plugins/nixie/contributions/foxhole/blueprint.contrib.ts';
import sceneFactionContribution from '#foxhole/plugins/nixie/contributions/foxhole/scene-faction.contrib.ts';
import { foxholeMapSettings } from '#foxhole/plugins/foxhole/nixie/map-settings.ts';
import { foxholeStatsUserSettings } from '#foxhole/plugins/foxhole/nixie/stats-settings.ts';
import { foxholeSceneMapRendererSetting } from '#foxhole/plugins/foxhole/nixie/scene-map-renderer-setting.ts';

// Real Planner metadata and real registry dispatch; private UI callbacks are poisoned.
test('Planner SDK UI retains the bundled War map controls and Blueprint shortcut', async context => {
    const manifest = parseNixieExtensionManifestV1(JSON.parse(readFileSync(new URL('../../../../../extensions/foxhole-planner/nixie.extension.json', import.meta.url), 'utf8')));
    const registry = new NixieRegistry();
    registry.setEnabledExtensionIds([manifest.id]);
    const socketId = 'foxhole.viewport.socketSnapping';
    const socketItemId = 'foxhole.primary-toolbar.snapping.sockets';
    const statsId = 'nixie.foxhole-planner.stats.exportSections';
    const trap = () => {
        throw new Error('Private authoring UI executed');
    };
    const mapControls = [...foxholeMapSettings, foxholeSceneMapRendererSetting];
    registry.registerMany([
        { sourceId: sources.blueprint, contribution: blueprintContribution },
        { sourceId: sources.sceneFaction, contribution: sceneFactionContribution },
        { sourceId: sources.toolbar, contribution: {
            settings: [{ id: socketId, name: 'Private Socket Snapping', scope: 'user', type: 'boolean', group: 'general', defaultValue: true, validate: trap }],
            primaryToolbarItems: [{ id: socketItemId, group: 'nixie.primary-toolbar.snapping', label: 'Private Socket Snapping', run: trap }],
        } },
        { sourceId: sources.map, contribution: {
            settings: [...mapControls, ...foxholeStatsUserSettings],
            commands: [{ id: 'foxhole.map.toggle', name: 'Retained Map', type: 'editor', run: () => {
                mapCalls++;
            } }],
            menus: [{ menu: 'overlays.structures', item: { id: 'foxhole.map.menu.toggle', type: 'checkbox', label: 'Retained Map', checked: false, onClick: () => {
                mapCalls++;
            } } }],
            leftSidebar: [{ id: 'foxhole-war-shell', name: 'Foxhole War', icon: 'ph:map', sections: [{ id: 'war', name: 'War', component: {} }] }],
        } },
    ]);
    let mapCalls = 0;
    const values = new Map([[socketId, true]]);
    const sdkSource = `test.sdk.${manifest.id}`;
    const declaration = createExternalDeclarativeContribution(manifest, manifest.capabilities, {
        getSetting: id => values.get(id), toggleSetting: id => {
            values.set(id, !values.get(id));
        },
    });
    registry.register(sdkSource, createNixieSurfaceRoutedSdkUi(manifest.id, sdkSource, {
        ...declaration,
        rightSidebar: manifest.contributes.panels.map(panel => ({
            id: `external:${manifest.id}:${panel.id}`, name: panel.title, icon: panel.icon,
            sections: [{ id: panel.id, name: panel.title, component: {} }],
        })),
    },
        new Set((manifest.contributes.productTools ?? []).map(tool => `nixie.tool.activate.extension:${manifest.id}:${tool.id}`)), registry));
    context.after(() => {
        registerNixieEditorDocumentSessionBridge(null);
    });

    const isSceneV2Active = shallowRef(true);
    registerNixieEditorDocumentSessionBridge({ isSceneV2Active, sceneV2Editor: shallowRef(null) } as never);
    registry.refreshExtensionContributions();
    const blueprint = registry.getCommand(FOXHOLE_TOGGLE_BLUEPRINT_COMMAND_ID);
    assert.deepEqual(blueprint?.defaultKeybinding, { primary: { key: 'b', shift: true } });
    assert.equal(blueprint?.ignoreKeyRepeat, true);
    assert.equal(blueprint?.enabled?.({ capabilities: { canEdit: true } } as never), false);
    assert.equal(registry.getSettingDefinition(socketId)?.name, 'Socket Snapping');
    assert.equal(registry.normalizeSettingValue(registry.getSettingDefinition(socketId)!, false), false);
    for (const setting of foxholeStatsUserSettings) {
        assert.equal(registry.getSettingDefinition(setting.id), undefined);
    }
    assert.ok(registry.getSettingDefinition(statsId), 'Statistics settings come from the SDK');
    assert.deepEqual(registry.getAllRightSidebarContributions().map(panel => panel.id), [`external:${manifest.id}:statistics`]);
    for (const setting of mapControls) {
        assert.equal(registry.getSettingDefinition(setting.id), setting);
    }
    assert.deepEqual(registry.getAllLeftSidebarContributions().map(panel => panel.id), ['foxhole-war-shell']);
    const toolbar = registry.getAllPrimaryToolbarItems().find(item => item.id === socketItemId)!;
    assert.equal(toolbar.label, 'Socket Snapping');
    const toolbarContext = { canEdit: shallowRef(true), getSetting: id => values.get(id),
        toggleSetting: id => {
            values.set(id, !values.get(id));
            return values.get(id)!;
        } } as NixiePrimaryToolbarContext;
    const socketToggle = toolbar.menu?.(toolbarContext).find(item => item.type === 'checkbox' && item.label === 'Socket Snapping');
    assert.ok(socketToggle?.type === 'checkbox');
    await socketToggle.onClick({} as MouseEvent);
    assert.equal(values.get(socketId), false);
    const plannerMenu = registry.getMenuItems('overlays').find(item => item.type === 'submenu' && item.label === 'Foxhole Planner');
    assert.ok(plannerMenu?.type === 'submenu' && plannerMenu.menu);
    const plannerItems = registry.getMenuItems(plannerMenu.menu);
    const bunkers = plannerItems[0];
    assert.ok(bunkers?.type === 'submenu' && bunkers.label === 'Bunkers' && bunkers.menu);
    const flags = registry.getMenuItems(bunkers.menu).filter(item => item.id && ['foxhole.scene.showFlags', 'foxhole.scene.animateFlags'].includes(item.id));
    assert.deepEqual(flags.map(item => item.type === 'checkbox' && item.label), ['Show Flags', 'Animate Flags']);
    const experimental = registry.getMenuItems(plannerMenu.menu).find(item => item.type === 'submenu' && item.label === 'Experimental');
    assert.ok(experimental?.type === 'submenu' && experimental.menu);
    assert.equal(experimental.accessibleInDev, true);
    assert.ok(plannerItems.some(item => item.id === 'nixie.foxhole-planner.overlay.placement-warnings'));
    assert.ok(registry.getAllSettingsPageSections().some(section => section.id === 'foxhole'));
    await registry.getCommand('foxhole.map.toggle')!.run({} as never);
    assert.equal(mapCalls, 1);
    assert.deepEqual(registry.getDiagnostics(), []);
    assert.equal(createFoxholeRetainedSceneV2Ui(false)[0]!.settings!.includes(foxholeSceneMapRendererSetting.id), false);
    isSceneV2Active.value = false;

    registry.refreshExtensionContributions();
    assert.equal(registry.getSettingDefinition(socketId)?.name, 'Private Socket Snapping');
    assert.equal(registry.getAllPrimaryToolbarItems().find(item => item.id === socketItemId)?.label, 'Private Socket Snapping');
    await registry.getCommand('foxhole.map.toggle')!.run({} as never);
    assert.equal(mapCalls, 2);
});
