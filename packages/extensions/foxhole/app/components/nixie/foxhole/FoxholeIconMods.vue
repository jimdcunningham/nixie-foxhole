<script setup lang="ts">
import { ref } from 'vue';
import NxButton from '#nixie/components/NxButton.vue';
import NxIconButton from '#nixie/components/NxIconButton.vue';
import NixieSidebarFormSection from '#nixie/components/nixie/NixieSidebarFormSection.vue';
import { requestNxConfirmDialog } from '#nixie/composables/useNxConfirmDialog.ts';
import { showNxToast } from '#nixie/composables/useNxToast.ts';
import {
    cancelIconImport, iconLoadError, iconMods, iconTargetsActive, importIconMod, importingIcons, savingIcons, updateIconMods,
} from '#foxhole/plugins/foxhole/nixie/icon-mods/store.ts';
import type { IconMod } from '#foxhole/plugins/foxhole/nixie/icon-mods/mapping.ts';

const input = ref<HTMLInputElement>();

function reportError(error: unknown) {
    if (error instanceof DOMException && error.name === 'AbortError') return;
    showNxToast({ kind: 'error', title: 'Icon Mods', message: error instanceof Error ? error.message : 'Could not update icon packs.' });
}

async function importPack() {
    const file = input.value?.files?.[0];
    if (!file) return;
    input.value!.value = '';
    try {
        const message = await importIconMod(file);
        showNxToast({ kind: 'success', title: 'Icon Pack Imported', message });
    } catch (error) {
        reportError(error);
    }
}

function update(mod: IconMod, action: 'toggle' | 'up' | 'down' | 'remove') {
    const next = [...iconMods.value];
    const index = next.indexOf(mod);
    if (index < 0) return;
    if (action === 'toggle') next[index] = { ...mod, enabled: !mod.enabled };
    else {
        next.splice(index, 1);
        if (action !== 'remove') next.splice(index + (action === 'up' ? -1 : 1), 0, mod);
    }
    void updateIconMods(next).catch(reportError);
}

async function remove(mod: IconMod) {
    if (await requestNxConfirmDialog({
        title: 'Remove Icon Pack?', message: 'Remove “' + mod.name + '” from this device?',
        confirmLabel: 'Remove', cancelLabel: 'Cancel', destructive: true,
    })) update(mod, 'remove');
}
</script>

<template>
    <NixieSidebarFormSection title="Icon Mods" sectionKey="foxhole-war-nx.icon-mods" collapsible :defaultOpen="true" treeLayout>
        <div class="nixie-sidebar-form-dense icon-mods">
            <input ref="input" type="file" accept=".pak" hidden @change="importPack">
            <NxButton v-if="importingIcons" label="Cancel Import" size="sm" @click="cancelIconImport" />
            <NxButton v-else label="Import Icon Pack" size="sm" :disabled="savingIcons || iconLoadError || !iconTargetsActive.length"
                @click="input?.click()" />
            <span v-if="iconLoadError" role="alert">Could not load icon packs on this device.</span>
            <span v-else-if="!iconTargetsActive.length">This catalog has no supported icons.</span>
            <span v-else>Changes the Default icon set on this device.{{ iconMods.length > 1 ? ' Higher packs take priority.' : '' }}</span>
            <div v-for="(mod, index) in iconMods" :key="mod.id" class="pack">
                <div class="details">
                    <span :title="mod.name">{{ mod.name }}</span>
                    {{ mod.textures.size }} textures
                </div>
                <NxIconButton v-if="iconMods.length > 1" icon="ph:arrow-up" label="Move Up" tooltip="Move Up" size="sm" variant="bare"
                    :disabled="savingIcons || index === 0" @click="update(mod, 'up')" />
                <NxIconButton v-if="iconMods.length > 1" icon="ph:arrow-down" label="Move Down" tooltip="Move Down" size="sm" variant="bare"
                    :disabled="savingIcons || index === iconMods.length - 1" @click="update(mod, 'down')" />
                <NxIconButton :icon="mod.enabled ? 'ph:eye' : 'ph:eye-slash'" :label="mod.enabled ? 'Disable Icon Pack' : 'Enable Icon Pack'"
                    :tooltip="mod.enabled ? 'Disable Icon Pack' : 'Enable Icon Pack'" :active="mod.enabled" size="sm" variant="bare"
                    :disabled="savingIcons" @click="update(mod, 'toggle')" />
                <NxIconButton icon="ph:trash" label="Remove Icon Pack" tooltip="Remove Icon Pack" size="sm" variant="bare"
                    :disabled="savingIcons" @click="remove(mod)" />
            </div>
        </div>
    </NixieSidebarFormSection>
</template>

<style scoped>
.icon-mods { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--nx-space-1); font-size: var(--nx-text-xs); color: var(--nx-text-muted); }
.pack { display: flex; align-items: center; gap: var(--nx-space-1); }
.details { flex: 1; min-width: 0; }
.details span { display: block; color: var(--nx-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
