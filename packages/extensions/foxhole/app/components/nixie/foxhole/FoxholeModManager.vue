<script setup lang="ts">
import { computed, ref } from 'vue';
import NxButton from '#nixie/components/NxButton.vue';
import NxIcon from '#nixie/components/NxIcon.vue';
import NxMenu from '#nixie/components/NxMenu.vue';
import NxTooltip from '#nixie/components/NxTooltip.vue';
import NxTree from '#nixie/components/NxTree.vue';
import type { NxTreeContextMenuEvent, NxTreeDropEvent, NxTreeItem, NxTreeRenameEvent } from '#nixie/components/nx-tree.model.ts';
import { useNixieExplorerRowMenu } from '#nixie/composables/useNixieExplorerRowMenu.ts';
import { useNixieRuntime } from '#nixie/composables/useNixieRuntime.ts';
import { requestNxConfirmDialog } from '#nixie/composables/useNxConfirmDialog.ts';
import { showNxToast } from '#nixie/composables/useNxToast.ts';
import { actionMenuItem, separatorMenuItem } from '#nixie/utils/nx-resolved-menu-builders.ts';
import { getFoxholeMapModStore } from '#foxhole/plugins/foxhole/nixie/map/mod-store.ts';
import { importPlannerMods } from '#foxhole/plugins/foxhole/nixie/map/mod-importer.ts';
import { modLabel, moveMods, type PlannerMod } from '#foxhole/plugins/foxhole/nixie/map/mod-stack.ts';

const props = defineProps<{ busy: boolean; importing: boolean; mapVisible: boolean }>();
const emit = defineEmits<{ map: [enabled: boolean] }>();
const store = getFoxholeMapModStore();
const { packs, loadError } = store;
const disabled = computed(() => props.busy || store.saving.value || loadError.value);
const input = ref<HTMLInputElement>();
defineExpose({ openImport: () => input.value?.click() });
const selected = ref<string[]>([]);
const renaming = ref<string | null>(null);
const tree = ref<{ startRename(id: string): void }>();
const { menuOpen, menuPosition, menuHorizontalAlign, menuEntryId, openEntryMenu, closeMenu }
    = useNixieExplorerRowMenu(selected, renaming, useNixieRuntime().pageRoot);
const hasMaps = (mod: PlannerMod) => Object.keys(mod.maps).length > 0;
const activeMaps = computed(() => packs.value.some(mod => mod.enabled && hasMaps(mod)));
const details = computed(() => new Map(packs.value.map(mod => [mod.id, mod])));
const emptyItems: NxTreeItem[] = [{
    id: 'mods:empty',
    label: 'No mods installed yet.',
    disabled: true, selectable: false, draggable: false, droppable: false, renamable: false,
}];
const items = computed<NxTreeItem[]>(() => packs.value.map(mod => ({
    id: mod.id, label: mod.alias ?? modLabel(mod.name), draggable: !disabled.value, renamable: !disabled.value, droppable: false,
    icon: 'ph:dots-six-vertical',
})));

function description(mod: PlannerMod) {
    const count = Object.keys(mod.maps).length;
    return [mod.name, count && count + (count === 1 ? ' region' : ' regions'),
        mod.textures.size && mod.textures.size + (mod.textures.size === 1 ? ' icon' : ' icons')].filter(Boolean).join(' · ');
}

function reportError(error: unknown) {
    if (error instanceof DOMException && error.name === 'AbortError') return;
    showNxToast({ kind: 'error', title: 'Mod Manager', message: error instanceof Error ? error.message : 'Could not update mods.' });
}

async function importFiles() {
    const files = Array.from(input.value?.files ?? []);
    if (input.value) input.value.value = '';
    if (!files.length || disabled.value) return;
    try {
        const { packs: added, skipped, skippedPngs } = await importPlannerMods(files);
        if (skippedPngs.length) {
            showNxToast({
                kind: 'warning',
                title: skippedPngs.length === 1 ? 'Skipped PNG' : 'Skipped PNGs',
                message: 'No matching region for ' + skippedPngs.join(', '),
                durationMs: 8000,
            });
        }
        if (!added.length) return;
        if (added.some(hasMaps)) emit('map', true);
        showNxToast({ kind: skipped ? 'warning' : 'success', title: added.length === 1 ? 'Mod Imported' : 'Mods Imported',
            message: (added.length === 1 ? description(added[0]!) : added.length + ' mods imported.')
                + (skipped ? ' Skipped ' + skipped + ' unsupported textures.' : '') });
    } catch (error) {
        reportError(error);
    }
}

async function update(change: (current: readonly PlannerMod[]) => readonly PlannerMod[], activateMap = false) {
    if (disabled.value) return;
    const hadMaps = activeMaps.value;
    try {
        await store.update(change);
        if (activateMap || (hadMaps && !activeMaps.value)) emit('map', activeMaps.value);
    } catch (error) {
        reportError(error);
    }
}

function toggle(mod: PlannerMod) {
    void update(list => list.map(m => m === mod ? { ...m, enabled: !m.enabled } : m), !mod.enabled && hasMaps(mod));
}

function rename({ id, label }: NxTreeRenameEvent) {
    renaming.value = null;
    if (label.trim()) void update(list => list.map(m => m.id === id ? { ...m, alias: label.trim() } : m));
}

function canDrop({ sourceIds, targetId, position }: NxTreeDropEvent) {
    return !disabled.value && position !== 'inside' && !sourceIds.includes(targetId)
        && sourceIds.every(id => details.value.has(id));
}

function drop(event: NxTreeDropEvent) {
    if (!canDrop(event)) return;
    void update(list => moveMods(list, event.sourceIds, event.targetId, event.position === 'before' ? 'before' : 'after'));
}

async function deleteMods(ids: string[]) {
    if (disabled.value || !ids.length) return;
    const mod = details.value.get(ids[0]!);
    if (!mod) return;
    const label = ids.length === 1 ? '“' + (mod.alias ?? modLabel(mod.name)) + '”' : ids.length + ' mods';
    if (!await requestNxConfirmDialog({
        title: ids.length === 1 ? 'Delete Mod?' : 'Delete Mods?', message: 'Delete ' + label + ' from this device?',
        confirmLabel: 'Delete', cancelLabel: 'Cancel', destructive: true,
    })) return;
    await update(list => list.filter(m => !ids.includes(m.id)));
    selected.value = selected.value.filter(id => details.value.has(id));
}

function contextMenu({ id, event }: NxTreeContextMenuEvent) {
    if (id && !disabled.value) openEntryMenu(id, event, true);
}

const actions = computed(() => {
    const index = packs.value.findIndex(mod => mod.id === menuEntryId.value);
    const mod = packs.value[index];
    if (!mod) return [];
    const move = (offset: number) => {
        const target = packs.value[index + offset];
        if (target) void update(list => moveMods(list, [mod.id], target.id, offset < 0 ? 'before' : 'after'));
    };
    return [
        actionMenuItem('Rename Mod', () => {
            closeMenu({ restoreEditorFocus: false });
            tree.value?.startRename(mod.id);
        }, { icon: 'ph:pencil-simple', shortcut: 'F2', closeOnClick: false }),
        actionMenuItem(mod.enabled ? 'Disable Mod' : 'Enable Mod', () => toggle(mod), { icon: mod.enabled ? 'ph:eye-slash' : 'ph:eye' }),
        separatorMenuItem(),
        actionMenuItem('Move Up', () => move(-1), { icon: 'ph:arrow-up', disabled: index === 0 }),
        actionMenuItem('Move Down', () => move(1), { icon: 'ph:arrow-down', disabled: index === packs.value.length - 1 }),
        separatorMenuItem(),
        actionMenuItem('Delete Mod', () => deleteMods([mod.id]), { icon: 'ph:trash', color: 'red' }),
    ];
});
</script>

<template>
    <div v-if="!importing" class="mod-manager" @keydown.stop @drop.stop @dragover.stop>
        <input ref="input" type="file" accept=".pak,.png,image/png" multiple hidden @change="importFiles">
        <NxTree
            v-if="items.length" ref="tree" class="nixie-scene-explorer nixie-scene-explorer__tree" :fixedRowHeight="28" v-model:selectedIds="selected" v-model:renamingId="renaming"
            :items="items" :canDrop="canDrop" ariaLabel="Installed Mods"
            @drop="drop" @delete="deleteMods" @contextmenu="contextMenu" @rename="rename"
        >
            <template #label="{ item }">
                <span :class="{ muted: !details.get(item.id)?.enabled }" :title="description(details.get(item.id)!)">{{ item.label }}</span>
            </template>
            <template #actions="{ item }">
                <template v-for="mod in [details.get(item.id)!]" :key="mod.id">
                    <NxTooltip :text="mod.enabled ? 'Disable Mod' : 'Enable Mod'" position="top">
                        <NxButton class="nixie-scene-explorer__action" :class="{ 'is-persistent': !mod.enabled }"
                            variant="bare" size="sm" iconOnly :disabled="disabled"
                            :aria-label="mod.enabled ? 'Disable Mod' : 'Enable Mod'" @click.stop="toggle(mod)">
                            <NxIcon :name="mod.enabled ? 'ph:eye' : 'ph:eye-slash'" size="sm" />
                        </NxButton>
                    </NxTooltip>
                    <NxTooltip text="More Actions" position="top">
                        <NxButton class="nixie-scene-explorer__action" variant="bare" size="sm" iconOnly aria-label="More Actions" :disabled="disabled"
                            :class="{ 'is-active': menuOpen && menuEntryId === mod.id }" @click.stop="openEntryMenu(mod.id, $event)">
                            <NxIcon name="ph:dots-three" size="sm" />
                        </NxButton>
                    </NxTooltip>
                </template>
            </template>
        </NxTree>
        <NxTree v-else-if="!loadError" class="mod-manager__empty" :items="emptyItems" ariaLabel="Installed Mods" />
        <NxMenu v-if="menuOpen" :items="actions" :position="menuPosition ?? undefined"
            :horizontalAlign="menuHorizontalAlign" @close="closeMenu()" />
        <div v-if="loadError || (activeMaps && !mapVisible)" class="nixie-sidebar-form-dense mod-controls">
            <span v-if="loadError" role="alert">Could not load mods on this device.</span>
            <NxButton v-if="activeMaps && !mapVisible" size="sm" label="Show Modded Map" :disabled="disabled" @click="emit('map', true)" />
        </div>
    </div>
</template>

<style scoped src="#nixie/components/nixie/nixie-scene-row-actions.css"></style>
<style scoped>
.mod-manager { min-width: 0; }
.mod-manager__empty :deep(.nx-tree-row) { padding-inline-start: calc(var(--nx-tree-leading-rail) + 2px); }
.mod-manager :deep(.nx-tree-row__main[draggable="true"]::before) { cursor: grab; }
.mod-controls { padding: var(--nx-space-2) var(--nx-space-3) var(--nx-space-3); display: grid; gap: var(--nx-space-1); }
.mod-controls > span { font-size: var(--nx-text-xs); color: var(--nx-text-muted); }
.muted { color: var(--nx-text-muted); }
</style>
