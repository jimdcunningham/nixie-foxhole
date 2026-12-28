<script setup lang="ts">
import FoxholeIconMods from './FoxholeIconMods.vue';
import { resolveFoxholeAssetUrl } from '#foxhole/plugins/foxhole/nixie/asset-locations.ts';
import { plannerRoadTourActions, plannerRoadTourOptions, plannerRoadTourStatus } from '#foxhole/plugins/foxhole/nixie/map/road-tour-state.ts';
import { foxholeWorldAssetDelivery, hasSelectedFoxholeSpatialRegion } from '#foxhole/utils/asset-delivery.ts';
import { regionBakeAction } from '#foxhole/plugins/foxhole/nixie/map/region-bake.ts';
import { downloadNxBlob } from '#nixie/utils/nx-download.ts';
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import NixieSidebarFormSection from '#nixie/components/nixie/NixieSidebarFormSection.vue';
import NxButton from '#nixie/components/NxButton.vue';
import NxIcon from '#nixie/components/NxIcon.vue';
import NxIconButton from '#nixie/components/NxIconButton.vue';
import NxMenu from '#nixie/components/NxMenu.vue';
import NxProgress from '#nixie/components/NxProgress.vue';
import NxSelect from '#nixie/components/NxSelect.vue';
import NxToggleGrid from '#nixie/components/NxToggleGrid.vue';
import NxTooltip from '#nixie/components/NxTooltip.vue';
import type { NxToggleGridOption, NxToggleGridOptionClick } from '#nixie/components/NxToggleGrid.vue';
import { requestNxConfirmDialog } from '#nixie/composables/useNxConfirmDialog.ts';
import { useNixieInspectorFormSectionCollapse } from '#nixie/composables/useNixieInspectorFormSectionCollapse.ts';
import { showNxToast } from '#nixie/composables/useNxToast.ts';
import { useNixieEditorDocumentSessionOptional } from '#nixie/composables/useNixieEditorDocumentSession.ts';
import { useNixieRuntime } from '#nixie/composables/useNixieRuntime.ts';
import { useNixieSettingsStore } from '#nixie/stores/settings.ts';
import { actionMenuItem, separatorMenuItem } from '#nixie/utils/nx-resolved-menu-builders.ts';
import {
    FOXHOLE_MAP_ICON_CATEGORY_KEYS,
    FOXHOLE_MAP_LAYER_DEFINITIONS,
    FOXHOLE_MAP_LAYER_GROUPS,
    FOXHOLE_MAP_SETTING_KEYS,
    isFoxholeMapUserSettingKey,
    readFoxholeMapSettings,
    serializeFoxholeMapStringList,
} from '#foxhole/plugins/foxhole/nixie/map-settings.ts';
import type { FoxholeMapIconCategoryKey, FoxholeMapLayerKey } from '#foxhole/plugins/foxhole/nixie/map-settings.ts';
import { FOXHOLE_WORLD_LAYER_GROUPS, activeWorldLayerGroups, unavailableWorldLayer, worldLayerGroupPatch } from '#foxhole/plugins/foxhole/nixie/map/world-layer-groups.ts';
import { FOXHOLE_MAP_REGIONS } from '#foxhole/plugins/foxhole/nixie/map/constants.ts';
import { rawFoxholePublishedMapIcons } from '#foxhole/plugins/foxhole/nixie/map/data.ts';
import { createFoxholeAssetsBaseUrl } from '#foxhole/plugins/foxhole/nixie/catalog.ts';
import {
    importFoxholeMapModPak,
    importFoxholeMapModPngFiles,
} from '#foxhole/plugins/foxhole/nixie/map/mod-importer.ts';
import {
    getFoxholeMapModStore,
} from '#foxhole/plugins/foxhole/nixie/map/mod-store.ts';
import type { FoxholeMapModImportProgress } from '#foxhole/plugins/foxhole/nixie/map/mod-store.ts';

interface RawFoxholeMapIcon {
    name?: string;
    icon?: string;
    category?: string;
}

interface FoxholeMapIconEntry {
    key: string;
    name: string;
    iconUrl: string | null;
    category: FoxholeMapIconCategoryKey;
}

const IMM_BASE_LAYER_KEYS = ['colors', 'base_map', 'base_map_full'] as const satisfies readonly FoxholeMapLayerKey[];

const runtime = useNixieRuntime();
const documentSession = useNixieEditorDocumentSessionOptional();
const isSceneV2Active = computed(() => documentSession?.isSceneV2Active.value === true);
const isSpatialView = computed(() => {
    const controls = documentSession?.isSceneV2Active.value
        ? documentSession.sceneV2Editor.value?.controller.canvas.getViewControls()
        : null;
    return Boolean(controls && controls.mode !== 'flat');
});
const settingsStore = useNixieSettingsStore();
const standalonePreview = computed(() => FOXHOLE_MAP_REGIONS.some(region => region.standalone && !hasSelectedFoxholeSpatialRegion(region.key) && mapSettings.value.regionKeys.includes(region.key)));
const runtimeConfig = useRuntimeConfig();
const assetsBaseUrl = createFoxholeAssetsBaseUrl(runtimeConfig.app.baseURL);
const mapModStore = getFoxholeMapModStore();
const mapModFileInput = ref<HTMLInputElement | null>(null);
const mapModSectionKey = 'foxhole-war-nx.map.custom-map-mod';
const mapModSectionOpen = useNixieInspectorFormSectionCollapse(mapModSectionKey, true);
const mapModMenuOpen = ref(false);
const mapModMenuTrigger = ref<HTMLElement | null>(null);
let mapTabDisposed = false;
const mapModMenuPosition = computed(() => {
    const bounds = mapModMenuTrigger.value?.getBoundingClientRect();
    return bounds ? { x: bounds.right, y: bounds.bottom, anchorTop: bounds.top } : null;
});
const mapModEpoch = ref(0);
const pakImportStatus = shallowRef<FoxholeMapModImportProgress>({ ...mapModStore.pakImportStatus });

let unsubscribeMapMod: (() => void) | null = null;

onMounted(() => {
    void mapModStore.ensureLoaded();
    unsubscribeMapMod = mapModStore.subscribe(() => {
        mapModEpoch.value += 1;
        pakImportStatus.value = { ...mapModStore.pakImportStatus };
    });
});

onBeforeUnmount(() => {
    mapTabDisposed = true;
    fullMapController?.abort();
    unsubscribeMapMod?.();
    unsubscribeMapMod = null;
});

const mapSettings = computed(() => readFoxholeMapSettings(
    runtime.projectStore.sceneProperties,
    settingId => settingsStore.getValueOr(settingId, ''),
    { includeHiddenLayers: true },
));

const worldMapVisibilityLabel = computed(() => mapSettings.value.worldMapVisible ? 'Hide 3D Map' : 'Show 3D Map');

const hasImportedMapMod = computed(() => {
    void mapModEpoch.value;
    return mapModStore.hasImportedMapMod();
});

const mapModSourceLabel = computed(() => {
    void mapModEpoch.value;
    const meta = mapModStore.getManifestMeta();
    if (!meta) {
        return '';
    }
    if (meta.sourceType === 'png') {
        return 'Loose PNG files';
    }
    const pakName = String(meta.sourcePakName ?? '').trim();
    return pakName || 'Imported map mod';
});

const isPakImportActive = computed(() => pakImportStatus.value.active === true);
const pakImportPercent = computed(() => Math.max(0, Math.min(100, Math.round(Number(pakImportStatus.value.percent ?? 0)))));
const pakImportDisplayFile = computed(() => pakImportStatus.value.fileName || 'mod.pak');
const pakImportCurrentFile = computed(() => pakImportStatus.value.currentFile || 'Preparing files…');

const layerGroups = FOXHOLE_MAP_LAYER_GROUPS;
const showRoadTour = import.meta.dev;
const roadTourRegions = computed(() => [{ value: '', label: 'Nearest Loaded Region' }, ...plannerRoadTourStatus.value.regions.map(region => ({ value: region.id, label: region.label }))]);
const roadTourViews = [{ value: 'variety', label: 'Variety' }, { value: 'close', label: 'Close' }, { value: 'scenic', label: 'Scenic' }, { value: 'high', label: 'High' }];
const roadTourSpeeds = [{ value: '6', label: '6 m/s' }, { value: '12', label: '12 m/s' }, { value: '24', label: '24 m/s' }, { value: '48', label: '48 m/s' }];
function setRoadTourOption(key: 'region' | 'speed' | 'view', value: unknown): void {
    plannerRoadTourOptions.value = { ...plannerRoadTourOptions.value, [key]: key === 'speed' ? Number(value) : String(value) };
}
const worldLayerOptions = computed<NxToggleGridOption[]>(() => FOXHOLE_WORLD_LAYER_GROUPS.map(group => ({
    id: group.id,
    label: group.label,
    disabled: unavailableWorldLayer(group.id, mapSettings.value),
})));
const canShowTerrainContours = computed(() => isSpatialView.value && mapSettings.value.worldMapVisible);
const terrainOverlayOptions = computed<NxToggleGridOption[]>(() => [
    { id: 'rdz', label: 'RDZ' },
    { id: 'topo', label: 'Topo', disabled: !canShowTerrainContours.value },
]);
const activeTerrainOverlays = computed(() => [mapSettings.value.terrainRdz ? 'rdz' : '', canShowTerrainContours.value && mapSettings.value.terrainTopo ? 'topo' : ''].filter(Boolean));
function onTerrainOverlaysChange(ids: string[]): void {
    patchSettings({ [FOXHOLE_MAP_SETTING_KEYS.terrainRdz]: ids.includes('rdz'), ...(canShowTerrainContours.value ? { [FOXHOLE_MAP_SETTING_KEYS.terrainTopo]: ids.includes('topo') } : {}) }, 'foxhole-war-nx-map:terrain-overlays');
}
const activeWorldLayers = computed(() => activeWorldLayerGroups(mapSettings.value.worldLayers, mapSettings.value));
function onWorldLayerClick({ id, nextIds }: NxToggleGridOptionClick): void {
    if (unavailableWorldLayer(id, mapSettings.value)) return;
    patchSettings(worldLayerGroupPatch(id, nextIds.includes(id)), 'foxhole-war-nx-map:world-layers');
}
const layerDefinitions = FOXHOLE_MAP_LAYER_DEFINITIONS;
const rawMapIcons = rawFoxholePublishedMapIcons as Record<string, RawFoxholeMapIcon>;

function resolveMapIconUrl(iconName: string | null | undefined): string | null {
    const source = String(iconName ?? '').trim();
    if (!source) {
        return null;
    }

    if (source.startsWith('http://') || source.startsWith('https://') || source.startsWith('/')) {
        return resolveFoxholeAssetUrl(source, assetsBaseUrl);
    }

    return resolveFoxholeAssetUrl(`${assetsBaseUrl}maps/MapIcons/${source}.webp`, assetsBaseUrl);
}

const mapIconCategories = computed<Record<FoxholeMapIconCategoryKey, FoxholeMapIconEntry[]>>(() => {
    const categories: Record<FoxholeMapIconCategoryKey, FoxholeMapIconEntry[]> = {
        bases: [],
        resources: [],
        structures: [],
    };

    for (const [key, icon] of Object.entries(rawMapIcons)) {
        const category = FOXHOLE_MAP_ICON_CATEGORY_KEYS.includes(icon.category as FoxholeMapIconCategoryKey)
            ? icon.category as FoxholeMapIconCategoryKey
            : 'structures';
        categories[category].push({
            key,
            name: String(icon?.name ?? key).trim() || key,
            iconUrl: resolveMapIconUrl(icon?.icon),
            category,
        });
    }

    for (const categoryKey of FOXHOLE_MAP_ICON_CATEGORY_KEYS) {
        categories[categoryKey].sort((left, right) => {
            const leftId = Number(left.key);
            const rightId = Number(right.key);
            const leftIsCustom = leftId < 0;
            const rightIsCustom = rightId < 0;

            if (leftIsCustom !== rightIsCustom) {
                return leftIsCustom ? 1 : -1;
            }

            return leftId - rightId;
        });
    }

    return categories;
});

function patchSettings(patch: Record<string, boolean | number | string>, reason: string): void {
    const projectPatch: Record<string, boolean | number | string> = {};

    for (const [settingId, value] of Object.entries(patch)) {
        if (isFoxholeMapUserSettingKey(settingId)) {
            settingsStore.setValue(settingId, value, { reason });
            continue;
        }

        projectPatch[settingId] = value;
    }

    if (Object.keys(projectPatch).length > 0) {
        runtime.projectStore.patchSceneProperties(projectPatch, reason);
    }
}

function setBoolean(key: string, value: boolean): void {
    patchSettings({ [key]: value }, `foxhole-war-nx-map:${key}`);
}

function layerKeyToSettingKey(layerKey: FoxholeMapLayerKey): string {
    switch (layerKey) {
        case 'base_map':
            return FOXHOLE_MAP_SETTING_KEYS.baseMap;
        case 'base_map_full':
            return FOXHOLE_MAP_SETTING_KEYS.baseMapFull;
        case 'roads_tiers':
            return FOXHOLE_MAP_SETTING_KEYS.roadsTiers;
        case 'dark_rdz':
            return FOXHOLE_MAP_SETTING_KEYS.darkRdz;
        case 'rail_bridge':
            return FOXHOLE_MAP_SETTING_KEYS.railBridge;
        case 'underwater_rocks_stripes':
            return FOXHOLE_MAP_SETTING_KEYS.underwaterRocksStripes;
        default:
            return `foxhole.map.${layerKey}`;
    }
}

function isLayerEnabled(layerKey: FoxholeMapLayerKey): boolean {
    const settings = mapSettings.value;
    switch (layerKey) {
        case 'base_map':
            return settings.baseMap;
        case 'base_map_full':
            return settings.baseMapFull;
        case 'roads_tiers':
            return settings.roadsTiers;
        case 'dark_rdz':
            return settings.darkRdz;
        case 'rail_bridge':
            return settings.railBridge;
        case 'underwater_rocks_stripes':
            return settings.underwaterRocksStripes;
        default:
            return Boolean(settings[layerKey]);
    }
}

function getLayerDefinitionDisables(layerKey: FoxholeMapLayerKey): readonly FoxholeMapLayerKey[] {
    return layerDefinitions[layerKey]?.disables ?? [];
}

function getLayerLabel(layerKey: FoxholeMapLayerKey): string {
    const definition = layerDefinitions[layerKey];
    return definition.alias ?? definition.name;
}

function getLayerGroupTitle(group: typeof FOXHOLE_MAP_LAYER_GROUPS[number]): string {
    switch (group.heading) {
        case 'Labels':
            return 'Map Labels';
        case 'Layers':
            return 'Map Overlays';
    }

    const subheading = 'subheading' in group && typeof group.subheading === 'string'
        ? group.subheading.trim()
        : '';

    return subheading ? `${group.heading} ${subheading}` : group.heading;
}

function getLayerGroupSectionKey(group: typeof FOXHOLE_MAP_LAYER_GROUPS[number]): string {
    return `foxhole-war-nx.map.${group.heading.toLowerCase().replace(/\s+/g, '-')}`;
}

function getLayerGroupDefaultOpen(group: typeof FOXHOLE_MAP_LAYER_GROUPS[number]): boolean {
    return group.heading === 'Labels' || group.heading === 'Layers';
}

function isLayerGroupVisible(group: typeof FOXHOLE_MAP_LAYER_GROUPS[number]): boolean {
    return group.heading === 'Labels' ? mapSettings.value.mapLabelsVisible
        : group.heading !== 'Layers' || mapSettings.value.mapOverlaysVisible;
}

function layerGroupVisibilityKey(group: typeof FOXHOLE_MAP_LAYER_GROUPS[number]): string | undefined {
    if (group.heading === 'Labels') return FOXHOLE_MAP_SETTING_KEYS.mapLabelsVisible;
    if (group.heading === 'Layers') return FOXHOLE_MAP_SETTING_KEYS.mapOverlaysVisible;
    return undefined;
}

function toggleLayerGroupVisibility(group: typeof FOXHOLE_MAP_LAYER_GROUPS[number]): void {
    const key = layerGroupVisibilityKey(group);
    if (key) setBoolean(key, !isLayerGroupVisible(group));
}

function getLayerGroupVisibilityLabel(group: typeof FOXHOLE_MAP_LAYER_GROUPS[number]): string {
    return `${isLayerGroupVisible(group) ? 'Hide' : 'Show'} ${group.heading === 'Labels' ? 'Labels' : 'Overlays'}`;
}

function formatCategoryLabel(categoryKey: FoxholeMapIconCategoryKey): string {
    switch (categoryKey) {
        case 'bases':
            return 'Bases';
        case 'resources':
            return 'Resources';
        case 'structures':
            return 'Structures';
    }
}

function getLayerGroupOptions(group: typeof FOXHOLE_MAP_LAYER_GROUPS[number]): NxToggleGridOption[] {
    return group.layers.map(layerKey => ({
        id: layerKey,
        label: getLayerLabel(layerKey),
        disabled: layerKey === 'background' && isSpatialView.value,
    }));
}

function getLayerGroupActiveIds(group: typeof FOXHOLE_MAP_LAYER_GROUPS[number]): string[] {
    if (!isLayerGroupVisible(group)) return [];
    return group.layers.filter(layerKey => !(layerKey === 'background' && isSpatialView.value) && isLayerEnabled(layerKey));
}

function onLayerGroupOptionClick(
    group: typeof FOXHOLE_MAP_LAYER_GROUPS[number],
    { id, nextIds }: NxToggleGridOptionClick,
): void {
    const layer = group.layers.find(key => key === id);
    if (!layer) return;
    const showGroup = isLayerGroupVisible(group) ? undefined : layerGroupVisibilityKey(group);
    toggleLayer(layer, nextIds.includes(id), showGroup);
}

function enableLocalMapMod(): void {
    const patch: Record<string, boolean> = {
        [FOXHOLE_MAP_SETTING_KEYS.modded]: true,
        [FOXHOLE_MAP_SETTING_KEYS.colors]: false,
        [FOXHOLE_MAP_SETTING_KEYS.baseMap]: false,
        [FOXHOLE_MAP_SETTING_KEYS.baseMapFull]: false,
    };
    patchSettings(patch, 'foxhole-war-nx-map:modded:enable');
}

function toggleModdedLayer(): void {
    if (mapSettings.value.modded) {
        setBoolean(FOXHOLE_MAP_SETTING_KEYS.modded, false);
        return;
    }
    if (!hasImportedMapMod.value) {
        showNxToast({
            kind: 'warning',
            title: 'No Map Mod',
            message: 'Import a .pak or PNG map mod before showing it.',
        });
        return;
    }
    enableLocalMapMod();
}

function toggleLayer(layerKey: FoxholeMapLayerKey, enabled: boolean, showGroup?: string): void {
    if (layerKey === 'background' && isSpatialView.value) {
        return;
    }
    const patch: Record<string, boolean> = {
        [layerKeyToSettingKey(layerKey)]: enabled,
    };

    if (enabled) {
        for (const disabledKey of getLayerDefinitionDisables(layerKey)) {
            patch[layerKeyToSettingKey(disabledKey)] = false;
        }
    }

    if (enabled && (IMM_BASE_LAYER_KEYS as readonly string[]).includes(layerKey)) {
        patch[FOXHOLE_MAP_SETTING_KEYS.modded] = false;
    }

    if (showGroup) patch[showGroup] = true;
    patchSettings(patch, `foxhole-war-nx-map:layer:${layerKey}`);
}

function openMapModFilePicker(): void {
    mapModFileInput.value?.click();
}

async function onMapModFilesSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement | null;
    const fileList = input?.files ? Array.from(input.files) : [];
    if (input) {
        input.value = '';
    }
    if (!fileList.length) {
        return;
    }

    const pakFile = fileList.find(file => file.name.toLowerCase().endsWith('.pak'));
    const pngFiles = pakFile
        ? []
        : fileList.filter(file => (
            file.type === 'image/png' || file.name.toLowerCase().endsWith('.png')
        ));

    if (!pakFile && !pngFiles.length) {
        showNxToast({
            kind: 'warning',
            title: 'Unsupported Files',
            message: 'Select a .pak map mod or one or more .png hex textures.',
        });
        return;
    }

    if (!(await confirmReplaceMapMod())) {
        return;
    }

    mapModSectionOpen.value = true;
    if (pakFile) {
        await importMapModPakFile(pakFile);
        return;
    }

    await importMapModPngFileList(pngFiles);
}

async function confirmReplaceMapMod(): Promise<boolean> {
    if (!hasImportedMapMod.value) {
        return true;
    }

    const cachedLabel = mapModSourceLabel.value || 'the current map mod';
    return await requestNxConfirmDialog({
        eyebrow: 'Replace Map Mod',
        title: 'Replace the current map mod?',
        message: `This replaces “${cachedLabel}” on this device. The cached textures will be removed.`,
        confirmLabel: 'Replace Mod',
        cancelLabel: 'Cancel',
        destructive: true,
    });
}

const regionBakePending = ref(false);
const clearingBakeCache = ref(false);
const hasCachedMapBakes = ref(false);
const fullMapProgress = ref<{ message: string; processed: number; total: number; region?: string } | null>(null);
const modProgress = computed(() => {
    if (isPakImportActive.value) {
        return {
            title: `Importing ${pakImportDisplayFile.value}`,
            detail: pakImportCurrentFile.value,
            processed: pakImportStatus.value.processed,
            total: pakImportStatus.value.total,
            percent: pakImportPercent.value,
        };
    }
    const progress = fullMapProgress.value;
    if (!progress) return null;
    return {
        title: progress.region ? `Exporting ${progress.region}` : 'Exporting Full Map Mod',
        detail: progress.message,
        processed: progress.processed,
        total: progress.total,
        percent: progress.total ? Math.round(100 * progress.processed / progress.total) : 0,
    };
});
const fullMapResult = shallowRef<{ pak: Blob; archive: Blob; elapsedMs: number } | null>(null);
let fullMapController: AbortController | null = null;

async function refreshBakeCacheAvailability(): Promise<void> {
    try {
        const { hasFoxholeFullMapBakeCache } = await import('#foxhole/plugins/foxhole/nixie/map/full-map-export.ts');
        hasCachedMapBakes.value = await hasFoxholeFullMapBakeCache();
    } catch {
        hasCachedMapBakes.value = false;
    }
}

onMounted(() => {
    void refreshBakeCacheAvailability();
});

async function clearBakeCache(): Promise<void> {
    if (!hasCachedMapBakes.value || clearingBakeCache.value || regionBakePending.value) return;
    clearingBakeCache.value = true;
    try {
        const confirmed = await requestNxConfirmDialog({
            title: 'Clear cached map bakes?',
            message: 'The next full map export will bake every region again.',
            confirmLabel: 'Clear Cached Map Bakes',
            cancelLabel: 'Cancel',
            destructive: true,
        });
        if (!confirmed) return;

        const { clearFoxholeFullMapBakeCache } = await import('#foxhole/plugins/foxhole/nixie/map/full-map-export.ts');
        await clearFoxholeFullMapBakeCache();
        hasCachedMapBakes.value = false;
        showNxToast({ kind: 'success', title: 'Bake Cache Cleared' });
    } catch (error) {
        showNxToast({
            kind: 'error',
            title: 'Could Not Clear Bake Cache',
            message: error instanceof Error ? error.message : String(error),
        });
    } finally {
        clearingBakeCache.value = false;
    }
}

async function exportFullMap(): Promise<void> {
    const bake = regionBakeAction.value;
    if (!bake || !canExportFullMap.value) return;
    const confirmed = await requestNxConfirmDialog({
        title: 'Export the full map mod?',
        message: 'This bakes every region and creates a Foxhole .pak and a PNG archive. It can take several minutes. Keep Studio open until the export finishes.',
        confirmLabel: 'Export Full Map Mod',
        cancelLabel: 'Cancel',
    });
    if (!confirmed || mapTabDisposed || !canExportFullMap.value || regionBakeAction.value !== bake) return;

    mapModSectionOpen.value = true;
    const controller = new AbortController();
    fullMapController = controller;
    regionBakePending.value = true;
    fullMapResult.value = null;
    fullMapProgress.value = { message: 'Checking region textures…', processed: 0, total: 0 };
    try {
        const delivery = foxholeWorldAssetDelivery();
        if (!delivery) throw new Error('No world assets are available.');
        const { regionIdForKey } = await import('#foxhole/plugins/foxhole/nixie/map/region-scene-controller.mjs');
        const index = await delivery.loadIndex(controller.signal);
        const regions = [...FOXHOLE_MAP_REGIONS];
        const unavailable = regions.filter(region => {
            const entry = index.regions[regionIdForKey(region.key)];
            return !entry || (region.standalone && entry.profile !== 'home-native-v1');
        });
        if (unavailable.length) throw new Error('Full map materials are unavailable for: ' + unavailable.map(region => region.name).join(', '));
        const { exportFoxholeFullMap } = await import('#foxhole/plugins/foxhole/nixie/map/full-map-export.ts');
        fullMapResult.value = await exportFoxholeFullMap(regions,
            (key, onStage) => bake(1, true, key, controller.signal, onStage), controller.signal,
            (message, processed, total, region) => { fullMapProgress.value = { message, processed, total, region }; },
            key => foxholeWorldAssetDelivery()?.revision === delivery.revision ? bake.cacheInputs?.(key) : undefined,
            JSON.stringify([delivery.baseUrl, delivery.catalogHash, index]));
    } catch (error) {
        if (!controller.signal.aborted) showNxToast({
            title: 'Full Map Export Failed',
            message: error instanceof Error ? error.message : 'Could not export the full map.',
            kind: 'error',
        });
    } finally {
        await refreshBakeCacheAvailability();
        fullMapController = null;
        fullMapProgress.value = null;
        regionBakePending.value = false;
    }
}
async function downloadRegionBake(scale: 1 | 2) {
    const bake = regionBakeAction.value;
    if (!bake || !canBakeRegion.value) return;
    mapModSectionOpen.value = true;
    regionBakePending.value = true;
    try {
        const { png, filename } = await bake(scale);
        downloadNxBlob(png, filename);
    } catch (error) {
        if (!(error instanceof DOMException && error.name === 'AbortError')) {
            showNxToast({
                kind: 'error',
                title: 'Region Bake Failed',
                message: error instanceof Error ? error.message : 'Could not bake the region.',
            });
        }
    } finally {
        regionBakePending.value = false;
    }
}

async function importMapModPakFile(file: File): Promise<void> {
    const importFileName = file.name || 'mod.pak';
    mapModStore.setPakImportStatus({
        active: true,
        fileName: importFileName,
        currentFile: '',
        processed: 0,
        total: 0,
        percent: 0,
        error: null,
    });

    try {
        const results = await importFoxholeMapModPak({
            contents: file,
            fileName: importFileName,
            onProgress: progress => {
                mapModStore.setPakImportStatus({
                    active: progress.active === true,
                    fileName: String(progress.fileName || importFileName),
                    currentFile: String(progress.currentFile || ''),
                    processed: Number(progress.processed ?? 0),
                    total: Number(progress.total ?? 0),
                    percent: Number(progress.percent ?? 0),
                    error: null,
                });
            },
        });

        if (results.cancelled) {
            showNxToast({
                kind: 'warning',
                title: 'Import Cancelled',
                message: 'Stopped importing the map mod. The previous cached mod was kept.',
            });
            return;
        }

        if ((results.pngCount ?? 0) > 0) {
            enableLocalMapMod();
        }

        showNxToast({
            kind: results.pngCount < results.processedCount ? 'warning' : 'success',
            title: results.pngCount < results.processedCount ? 'Map Mod Partially Imported' : 'Map Mod Imported',
            message: `Imported ${results.pngCount}/${results.processedCount} map textures from ${results.pakName || importFileName}.`,
        });
    } catch (error) {
        console.warn('[foxhole:map-mod] pak import failed:', error);
        mapModStore.setPakImportStatus({
            active: false,
            error: error instanceof Error ? error.message : String(error),
        });
        showNxToast({
            kind: 'error',
            title: 'Import Failed',
            message: error instanceof Error ? error.message : 'Failed to import the .pak map mod.',
        });
    } finally {
        mapModStore.setPakImportStatus({ active: false });
    }
}

async function importMapModPngFileList(files: File[]): Promise<void> {
    const importFileName = 'PNG Files';
    mapModStore.setPakImportStatus({
        active: true,
        fileName: importFileName,
        currentFile: '',
        processed: 0,
        total: files.length,
        percent: files.length ? 0 : 100,
        error: null,
    });

    try {
        const pngEntries = files.map(file => ({
            file,
            data: file,
        }));
        const results = await importFoxholeMapModPngFiles({
            files: pngEntries,
            onProgress: progress => {
                mapModStore.setPakImportStatus({
                    active: progress.active === true,
                    fileName: String(progress.fileName || importFileName),
                    currentFile: String(progress.currentFile || ''),
                    processed: Number(progress.processed ?? 0),
                    total: Number(progress.total ?? files.length),
                    percent: Number(progress.percent ?? 0),
                    error: progress.error ? String(progress.error) : null,
                });
            },
        });

        if (results.cancelled) {
            showNxToast({
                kind: 'warning',
                title: 'Import Cancelled',
                message: 'Stopped importing the map mod. The previous cached mod was kept.',
            });
            return;
        }

        if ((results.pngCount ?? 0) > 0) {
            enableLocalMapMod();
        }

        showNxToast({
            kind: 'success',
            title: 'Map Mod Imported',
            message: `Imported ${results.pngCount}/${results.total ?? files.length} map textures from loose PNG files.`,
        });
    } catch (error) {
        console.warn('[foxhole:map-mod] PNG import failed:', error);
        mapModStore.setPakImportStatus({
            active: false,
            error: error instanceof Error ? error.message : String(error),
        });
        showNxToast({
            kind: 'error',
            title: 'Import Failed',
            message: 'Failed to import PNG map textures.',
        });
    } finally {
        mapModStore.setPakImportStatus({ active: false });
    }
}

async function deleteMapMod(): Promise<void> {
    const cachedLabel = mapModSourceLabel.value || 'the current map mod';
    const confirmed = await requestNxConfirmDialog({
        eyebrow: 'Delete Map Mod',
        title: 'Delete this map mod?',
        message: `Removes “${cachedLabel}” from this device. This cannot be undone.`,
        confirmLabel: 'Delete Mod',
        cancelLabel: 'Cancel',
        destructive: true,
    });
    if (!confirmed) {
        return;
    }

    try {
        await mapModStore.clearMapModCache();
        setBoolean(FOXHOLE_MAP_SETTING_KEYS.modded, false);
        showNxToast({
            kind: 'success',
            title: 'Map Mod Removed',
            message: 'Deleted the locally cached map mod textures.',
        });
    } catch (error) {
        console.warn('[foxhole:map-mod] delete failed:', error);
        showNxToast({
            kind: 'error',
            title: 'Delete Failed',
            message: 'Could not delete the local map mod cache.',
        });
    }
}

function isIconCategoryEnabled(categoryKey: FoxholeMapIconCategoryKey): boolean {
    return mapSettings.value.iconCategories[categoryKey];
}

function isIconHidden(iconKey: string): boolean {
    return mapSettings.value.iconBlacklist.includes(iconKey);
}

function iconCategorySettingKey(categoryKey: FoxholeMapIconCategoryKey): string {
    switch (categoryKey) {
        case 'bases':
            return FOXHOLE_MAP_SETTING_KEYS.iconCategoryBases;
        case 'resources':
            return FOXHOLE_MAP_SETTING_KEYS.iconCategoryResources;
        case 'structures':
            return FOXHOLE_MAP_SETTING_KEYS.iconCategoryStructures;
    }
}

function toggleIconCategory(categoryKey: FoxholeMapIconCategoryKey, enabled: boolean): void {
    const settingKey = iconCategorySettingKey(categoryKey);

    if (!enabled) {
        setBoolean(settingKey, false);
        return;
    }

    const blacklist = new Set(mapSettings.value.iconBlacklist);
    for (const icon of mapIconCategories.value[categoryKey]) {
        blacklist.delete(icon.key);
    }

    patchSettings({
        [settingKey]: true,
        [FOXHOLE_MAP_SETTING_KEYS.iconBlacklist]: serializeFoxholeMapStringList(Array.from(blacklist)),
    }, `foxhole-war-nx-map:${settingKey}`);
}

/** Turn a disabled category back on with only the chosen icon active. */
function enableCategoryWithOnlyIcon(
    categoryKey: FoxholeMapIconCategoryKey,
    iconKey: string,
): void {
    const blacklist = new Set(mapSettings.value.iconBlacklist);
    for (const icon of mapIconCategories.value[categoryKey]) {
        if (icon.key === iconKey) {
            blacklist.delete(icon.key);
        } else {
            blacklist.add(icon.key);
        }
    }

    patchSettings({
        [iconCategorySettingKey(categoryKey)]: true,
        [FOXHOLE_MAP_SETTING_KEYS.iconBlacklist]: serializeFoxholeMapStringList(Array.from(blacklist)),
    }, `foxhole-war-nx-map:icon:${iconKey}:solo`);
}

/**
 * Restore legacy map-icon shift-click: solo this icon across all categories,
 * or clear the blacklist if it was already soloed.
 */
function toggleIconBlacklist(iconKey: string, event: MouseEvent): void {
    const blacklist = new Set(mapSettings.value.iconBlacklist);

    if (blacklist.has(iconKey)) {
        blacklist.delete(iconKey);
    } else if (event.shiftKey) {
        const allIcons = FOXHOLE_MAP_ICON_CATEGORY_KEYS.flatMap(categoryKey => (
            mapIconCategories.value[categoryKey]
        ));
        let changed = false;
        for (const candidate of allIcons) {
            if (candidate.key === iconKey) {
                continue;
            }
            if (!blacklist.has(candidate.key)) {
                blacklist.add(candidate.key);
                changed = true;
            }
        }
        if (!changed) {
            blacklist.clear();
        }
    } else {
        blacklist.add(iconKey);
    }

    patchSettings({
        [FOXHOLE_MAP_SETTING_KEYS.iconBlacklist]: serializeFoxholeMapStringList(Array.from(blacklist)),
    }, `foxhole-war-nx-map:icon:${iconKey}`);
}

function getCategoryIconOptions(categoryKey: FoxholeMapIconCategoryKey): NxToggleGridOption[] {
    return mapIconCategories.value[categoryKey].map(icon => ({
        id: icon.key,
        label: icon.name,
        imageUrl: icon.iconUrl ?? undefined,
        icon: icon.iconUrl ? undefined : 'ph:map-pin',
    }));
}

function getCategoryActiveIconIds(categoryKey: FoxholeMapIconCategoryKey): string[] {
    if (!isIconCategoryEnabled(categoryKey)) {
        return [];
    }

    return mapIconCategories.value[categoryKey]
        .filter(icon => !isIconHidden(icon.key))
        .map(icon => icon.key);
}

function onCategoryIconClick(
    categoryKey: FoxholeMapIconCategoryKey,
    payload: { id: string; event: MouseEvent; },
): void {
    if (!isIconCategoryEnabled(categoryKey)) {
        enableCategoryWithOnlyIcon(categoryKey, payload.id);
        return;
    }

    toggleIconBlacklist(payload.id, payload.event);
}

const mapControlsDisabled = computed(() => !mapSettings.value.enabled);
const mapIconsDisabled = computed(() => mapControlsDisabled.value || !mapSettings.value.icons);
const mapModControlsDisabled = computed(() => mapControlsDisabled.value || isPakImportActive.value);
const mapModImportLabel = computed(() => (
    hasImportedMapMod.value ? 'Replace Mod' : 'Import Mod'
));
const mapModVisibilityDisabled = computed(() => (
    mapModControlsDisabled.value || !hasImportedMapMod.value
));
const mapModBusy = computed(() => isPakImportActive.value || regionBakePending.value || clearingBakeCache.value);
const canExportFullMap = computed(() => Boolean(regionBakeAction.value) && mapSettings.value.enabled && !mapModBusy.value);
const canBakeRegion = computed(() => canExportFullMap.value && mapSettings.value.regionKeys.length === 1 && !standalonePreview.value);
const mapModMenuItems = computed(() => [
    actionMenuItem('Bake Region PNG (2048 × 1776)', () => downloadRegionBake(1), { icon: 'ph:image', disabled: !canBakeRegion.value }),
    actionMenuItem('Bake Region PNG (4096 × 3552)', () => downloadRegionBake(2), { icon: 'ph:image', disabled: !canBakeRegion.value }),
    separatorMenuItem(),
    actionMenuItem('Export Full Map Mod', exportFullMap, { icon: 'ph:export', disabled: !canExportFullMap.value }),
]);
</script>

<template>
    <div class="foxhole-war-nx-map-form nixie-sidebar-form nixie-sidebar-form--tree nixie-sidebar-form--sticky-sections">
        <template v-for="group in layerGroups" :key="group.heading">
            <NixieSidebarFormSection
                v-if="isSceneV2Active && group.heading === 'Improved Map Mod'"
                title="2.5D / 3D Layers"
                sectionKey="foxhole-war-nx.map.world-layers"
                collapsible
                treeLayout
                :defaultOpen="true"
            >
                <template #actions>
                    <NxIconButton
                        class="nixie-sidebar-row__action"
                        icon="ph:drop"
                        label="Water Overlays"
                        tooltip="Water Overlays"
                        tooltipPosition="bottom"
                        variant="bare"
                        size="sm"
                        :active="mapSettings.waterOverlays"
                        :aria-pressed="mapSettings.waterOverlays"
                        @click="setBoolean(mapSettings.waterOverlaySettingId, !mapSettings.waterOverlays)"
                    />
                    <NxIconButton
                        class="nixie-sidebar-row__action"
                        :icon="mapSettings.worldMapVisible ? 'ph:eye' : 'ph:eye-slash'"
                        :label="worldMapVisibilityLabel"
                        :tooltip="worldMapVisibilityLabel"
                        tooltipPosition="bottom"
                        variant="bare"
                        size="sm"
                        :disabled="mapControlsDisabled"
                        :active="mapSettings.worldMapVisible"
                        @click="setBoolean(FOXHOLE_MAP_SETTING_KEYS.worldMapVisible, !mapSettings.worldMapVisible)"
                    />
                </template>
                <p
                    v-if="!isSpatialView"
                    class="foxhole-war-nx-map-tab__region-hint foxhole-war-nx-map-tab__view-hint text-muted text-sm"
                >
                    Switch to 2.5D or 3D.
                </p>
                <p v-else-if="mapSettings.worldMapVisible && standalonePreview" class="text-muted text-sm">Home regions are available as map previews.</p>
                <p
                    v-else-if="mapSettings.worldMapVisible && (!mapSettings.regionKeys.length || (!mapSettings.devMultiRegion3d && mapSettings.regionKeys.length !== 1))"
                    class="foxhole-war-nx-map-tab__region-hint text-muted text-sm"
                >
                    {{ mapSettings.devMultiRegion3d ? 'Select regions to show the 3D map.' : 'Select one region to show the 3D map.' }}
                </p>
                <div class="foxhole-war-nx-map-tab__layer-controls">
                    <NxToggleGrid
                        class="foxhole-war-nx-map-tab__world-layers"
                        :modelValue="activeWorldLayers"
                        :options="worldLayerOptions"
                        :disabled="mapControlsDisabled || !mapSettings.worldMapVisible"
                        aria-label="2.5D / 3D Layers"
                        @option-click="onWorldLayerClick"
                    />

                    <NxToggleGrid
                        :modelValue="activeTerrainOverlays"
                        :options="terrainOverlayOptions"
                        :disabled="mapControlsDisabled"
                        aria-label="Terrain Overlays"
                        title="RDZ shows the 150 m border zone and known 50 m resource/world-base exemptions. Conditional border-base protection is not included. Topo shows elevation contours, including the seabed in solid view."
                        @update:model-value="onTerrainOverlaysChange"
                    />
                </div>

            </NixieSidebarFormSection>
            <NixieSidebarFormSection
                v-if="group.heading !== 'Improved Map Mod' || !isSceneV2Active"
                :title="getLayerGroupTitle(group)"
                :sectionKey="getLayerGroupSectionKey(group)"
                collapsible
                treeLayout
                :defaultOpen="getLayerGroupDefaultOpen(group)"
            >
                <template v-if="group.heading === 'Labels' || group.heading === 'Layers'" #actions>
                    <NxIconButton
                        class="nixie-sidebar-row__action"
                        :icon="isLayerGroupVisible(group) ? 'ph:eye' : 'ph:eye-slash'"
                        :label="getLayerGroupVisibilityLabel(group)"
                        :tooltip="getLayerGroupVisibilityLabel(group)"
                        tooltipPosition="bottom"
                        variant="bare"
                        size="sm"
                        :disabled="mapControlsDisabled"
                        :active="isLayerGroupVisible(group)"
                        @click="toggleLayerGroupVisibility(group)"
                    />
                </template>
                <NxToggleGrid
                    :modelValue="getLayerGroupActiveIds(group)"
                    :options="getLayerGroupOptions(group)"
                    :disabled="mapControlsDisabled"
                    :aria-label="getLayerGroupTitle(group)"
                    preserveLabelCase
                    @option-click="onLayerGroupOptionClick(group, $event)"
                />
            </NixieSidebarFormSection>

        </template>

        <FoxholeIconMods v-if="isSceneV2Active" />

        <NixieSidebarFormSection
            v-model="mapModSectionOpen"
            title="Custom Map Mod"
            :sectionKey="mapModSectionKey"
            collapsible
            treeLayout
            :defaultOpen="true"
        >
            <template #actions>
                <span ref="mapModMenuTrigger" @pointerdown.stop>
                    <NxTooltip text="Map Export Options" position="bottom">
                        <NxButton
                            class="nixie-sidebar-row__action"
                            :class="{ 'is-active': mapModMenuOpen }"
                            size="sm"
                            variant="bare"
                            iconOnly
                            aria-label="Map Export Options"
                            aria-haspopup="menu"
                            :aria-expanded="mapModMenuOpen"
                            @click.stop="mapModMenuOpen = !mapModMenuOpen"
                        >
                            <NxIcon name="ph:export" size="sm" aria-hidden="true" />
                        </NxButton>
                    </NxTooltip>
                </span>
                <NxMenu
                    v-if="mapModMenuOpen && mapModMenuPosition"
                    :position="mapModMenuPosition"
                    :triggerElement="mapModMenuTrigger"
                    horizontalAlign="end"
                    :items="mapModMenuItems"
                    anchorToTrigger
                    @close="mapModMenuOpen = false"
                />
                <NxIconButton
                    class="nixie-sidebar-row__action"
                    :icon="mapSettings.modded ? 'ph:eye' : 'ph:eye-slash'"
                    :label="mapSettings.modded ? 'Hide Mod' : 'Show Mod'"
                    :tooltip="mapSettings.modded ? 'Hide Mod' : 'Show Mod'"
                    tooltipPosition="bottom"
                    variant="bare"
                    size="sm"
                    :disabled="mapModVisibilityDisabled"
                    :active="mapSettings.modded"
                    @click="toggleModdedLayer"
                />
            </template>

            <div class="nixie-sidebar-form-dense foxhole-war-nx-map-tab__mod-panel">
                <div v-if="!modProgress" class="nx-toggle-grid foxhole-war-nx-map-tab__mod-actions" role="group" aria-label="Custom Map Mod Actions">
                    <NxButton size="sm" :label="mapModImportLabel" :disabled="mapModControlsDisabled || mapModBusy" @click="openMapModFilePicker" />
                    <NxButton size="sm" variant="danger" label="Delete Mod" :disabled="mapModVisibilityDisabled || mapModBusy" @click="deleteMapMod" />
                </div>
                <div
                    v-if="modProgress"
                    class="foxhole-war-nx-map-tab__mod-progress"
                    role="status"
                    aria-live="polite"
                >
                    <div
                        class="foxhole-war-nx-map-tab__mod-progress-title"
                        :title="modProgress.title"
                    >
                        {{ modProgress.title }}
                    </div>
                    <div
                        class="foxhole-war-nx-map-tab__mod-progress-file"
                        :title="modProgress.detail"
                    >
                        {{ modProgress.detail }}
                    </div>
                    <NxProgress
                        :value="modProgress.percent"
                        size="sm"
                        variant="accent"
                        :label="modProgress.title"
                    />
                    <div class="foxhole-war-nx-map-tab__mod-progress-footer">
                        <button
                            type="button"
                            class="foxhole-war-nx-map-tab__mod-progress-cancel"
                            :aria-label="isPakImportActive ? 'Cancel Map Mod Import' : 'Cancel Full Map Export'"
                            @click="isPakImportActive ? mapModStore.requestCancelImport() : fullMapController?.abort()"
                        >
                            <span class="foxhole-war-nx-map-tab__mod-progress-caption">Cancel</span>
                        </button>
                        <span v-if="modProgress.total" class="foxhole-war-nx-map-tab__mod-progress-caption foxhole-war-nx-map-tab__mod-progress-stats">
                            {{ modProgress.processed }}/{{ modProgress.total }} ({{ modProgress.percent }}%)
                        </span>
                    </div>
                </div>

                <p v-else-if="regionBakePending" role="status" class="foxhole-war-nx-map-tab__mod-result-status">Baking region…</p>
                <template v-else-if="fullMapResult">
                    <NxButton label="Download Map Pak" size="sm" @click="downloadNxBlob(fullMapResult.pak, 'War-WindowsNoEditor_NixieFullMap.pak')" />
                    <NxButton label="Download PNG Archive" size="sm" @click="downloadNxBlob(fullMapResult.archive, 'Nixie-Foxhole-Region-PNGs.zip')" />
                    <p role="status" class="foxhole-war-nx-map-tab__mod-result-status">Full map bake finished in {{ (fullMapResult.elapsedMs / 60000).toFixed(1) }} min.</p>
                </template>
                <NxButton
                    v-if="!modProgress && hasCachedMapBakes"
                    size="sm"
                    variant="danger"
                    :label="clearingBakeCache ? 'Clearing Cached Map Bakes…' : 'Clear Cached Map Bakes'"
                    :disabled="mapModBusy"
                    @click="clearBakeCache"
                />
            </div>
        </NixieSidebarFormSection>
        <input ref="mapModFileInput" type="file" accept=".pak,.png,image/png" multiple hidden @change="onMapModFilesSelected">

        <NixieSidebarFormSection
            v-for="categoryKey in FOXHOLE_MAP_ICON_CATEGORY_KEYS"
            :key="categoryKey"
            :title="formatCategoryLabel(categoryKey)"
            :sectionKey="`foxhole-war-nx.map.icons.${categoryKey}`"
            collapsible
            treeLayout
            :defaultOpen="true"
        >
            <template #actions>
                <NxIconButton
                    v-if="categoryKey === 'resources'"
                    class="nixie-sidebar-row__action"
                    icon="ph:palette"
                    label="Colored Resource Icons"
                    tooltip="Colored Resource Icons"
                    tooltipPosition="bottom"
                    variant="bare"
                    size="sm"
                    :active="mapSettings.coloredIcons"
                    :aria-pressed="mapSettings.coloredIcons"
                    @click="setBoolean(FOXHOLE_MAP_SETTING_KEYS.coloredIcons, !mapSettings.coloredIcons)"
                />
                <NxIconButton
                    class="nixie-sidebar-row__action"
                    :icon="isIconCategoryEnabled(categoryKey) ? 'ph:eye' : 'ph:eye-slash'"
                    :label="isIconCategoryEnabled(categoryKey) ? 'Hide Category' : 'Show Category'"
                    :tooltip="isIconCategoryEnabled(categoryKey) ? 'Hide Category' : 'Show Category'"
                    tooltipPosition="bottom"
                    variant="bare"
                    size="sm"
                    :disabled="mapIconsDisabled"
                    :active="isIconCategoryEnabled(categoryKey)"
                    @click="toggleIconCategory(categoryKey, !isIconCategoryEnabled(categoryKey))"
                />
            </template>

            <NxToggleGrid
                appearance="icon"
                class="foxhole-war-nx-map-tab__icon-grid"
                :class="{ 'is-category-muted': !isIconCategoryEnabled(categoryKey) }"
                :modelValue="getCategoryActiveIconIds(categoryKey)"
                :options="getCategoryIconOptions(categoryKey)"
                :disabled="mapIconsDisabled"
                :aria-label="formatCategoryLabel(categoryKey)"
                preserveLabelCase
                @option-click="onCategoryIconClick(categoryKey, $event)"
            />
        </NixieSidebarFormSection>

        <NixieSidebarFormSection
            v-if="showRoadTour && plannerRoadTourStatus.attached"
            title="Dev Region Tour"
            sectionKey="foxhole-war-nx.map.region-tour"
            collapsible
            treeLayout
            :defaultOpen="true"
        >
            <div class="foxhole-war-nx-map-tab__road-tour" role="group" aria-label="Dev Region Tour">
                <NxSelect label="Dev Tour Region" :modelValue="plannerRoadTourOptions.region" :options="roadTourRegions" :disabled="plannerRoadTourStatus.state !== 'idle'" @update:modelValue="setRoadTourOption('region', $event)" />
                <div class="foxhole-war-nx-map-tab__tour-options">
                    <NxSelect label="Speed" :modelValue="String(plannerRoadTourOptions.speed)" :options="roadTourSpeeds" @update:modelValue="setRoadTourOption('speed', $event)" />
                    <NxSelect label="View" :modelValue="plannerRoadTourOptions.view" :options="roadTourViews" @update:modelValue="setRoadTourOption('view', $event)" />
                </div>
                <div class="foxhole-war-nx-map-tab__tour-actions">
                    <NxButton size="sm" :label="plannerRoadTourStatus.state === 'running' ? 'Pause Tour' : plannerRoadTourStatus.state === 'paused' ? 'Resume Tour' : 'Start Tour'" :disabled="!plannerRoadTourStatus.canRun || plannerRoadTourStatus.state === 'loading'" @click="plannerRoadTourActions?.start()" />
                    <NxButton size="sm" variant="secondary" label="Next Road" :disabled="!plannerRoadTourStatus.canRun || plannerRoadTourStatus.state === 'loading'" @click="plannerRoadTourActions?.next()" />
                    <NxButton size="sm" variant="secondary" label="Stop Tour" :disabled="plannerRoadTourStatus.state === 'idle'" @click="plannerRoadTourActions?.stop()" />
                </div>
                <NxButton size="sm" variant="secondary" :label="plannerRoadTourStatus.shaking ? 'Stop Handheld Camera' : 'Handheld Camera'" :aria-pressed="plannerRoadTourStatus.shaking" :disabled="!plannerRoadTourStatus.canShake" @click="plannerRoadTourActions?.toggleCameraShake()" />
                <NxButton size="sm" variant="secondary" :label="plannerRoadTourStatus.walking ? 'Stop Walking' : 'Walking Camera'" :aria-pressed="plannerRoadTourStatus.walking" :disabled="!plannerRoadTourStatus.canWalk && !plannerRoadTourStatus.walking" @click="plannerRoadTourActions?.toggleWalkingCamera()" />
                <NxButton v-if="plannerRoadTourStatus.walking" size="sm" variant="secondary" :label="plannerRoadTourStatus.mouseCaptured ? 'Release Mouse' : 'Capture Mouse'" :aria-pressed="plannerRoadTourStatus.mouseCaptured" @click="plannerRoadTourActions?.toggleMouseLook()" />
                <NxSwitch label="Walking Bob" :modelValue="plannerRoadTourStatus.walkingBob" @update:modelValue="plannerRoadTourActions?.toggleWalkingBob()" />
                <p class="text-xs opacity-70">WASD to walk · Shift to move faster · hold right mouse to look · Capture Mouse for continuous look · Esc to release the cursor. Follows terrain and water; buildings do not block movement.</p>
                <p v-if="plannerRoadTourStatus.error" role="alert" class="text-xs opacity-70">{{ plannerRoadTourStatus.error }}</p>
            </div>
        </NixieSidebarFormSection>
    </div>
</template>

<style scoped>
.foxhole-war-nx-map-form :deep(.nx-tree-row.is-section-root .nx-tree-row__actions .nixie-sidebar-row__action.is-active:not(:hover, :focus-visible, [aria-expanded='true'])::after) {
    background-color: transparent;
}

.foxhole-war-nx-map-tab__layer-controls {
    display: grid;
    gap: var(--nx-space-1);
    min-width: 0;
}


.foxhole-war-nx-map-tab__road-tour {
    display: grid;
    gap: var(--nx-space-2);
    min-width: 0;
}

.foxhole-war-nx-map-tab__tour-options {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--nx-space-2);
}

.foxhole-war-nx-map-tab__tour-options > * {
    min-width: 0;
}

.foxhole-war-nx-map-tab__tour-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--nx-space-1);
}

.foxhole-war-nx-map-tab__icon-grid {
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 30px), 1fr));
}

.foxhole-war-nx-map-tab__icon-grid.is-category-muted {
    opacity: 0.45;
}

.foxhole-war-nx-map-tab__mod-panel {
    display: grid;
    --foxhole-map-mod-gap: calc(var(--nx-space-1) + 1px);
    gap: var(--foxhole-map-mod-gap);
    min-width: 0;
    max-width: 100%;
}

.foxhole-war-nx-map-tab__mod-panel > :deep(.nx-btn) {
    width: 100%;
    min-width: 0;
}

.foxhole-war-nx-map-tab__mod-actions {
    gap: var(--foxhole-map-mod-gap);
}

.foxhole-war-nx-map-tab__mod-actions :deep(.nx-btn) {
    width: 100%;
    min-width: 0;
}

.foxhole-war-nx-map-tab__mod-progress {
    display: grid;
    gap: var(--nx-space-1);
    min-width: 0;
    max-width: 100%;
}

.foxhole-war-nx-map-tab__mod-progress-title,
.foxhole-war-nx-map-tab__mod-progress-file,
.foxhole-war-nx-map-tab__mod-progress-caption {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--nx-text-xs);
}

.foxhole-war-nx-map-tab__mod-progress-title {
    color: var(--nx-text);
}

.foxhole-war-nx-map-tab__mod-progress-file,
.foxhole-war-nx-map-tab__mod-progress-caption {
    color: var(--nx-text-muted);
}

.foxhole-war-nx-map-tab__region-hint {
    text-align: center;
}

.foxhole-war-nx-map-tab__view-hint {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.foxhole-war-nx-map-tab__mod-result-status {
    color: var(--nx-text-muted);
    font-size: var(--nx-text-xs);
    text-align: center;
}

.foxhole-war-nx-map-tab__mod-progress-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--nx-space-2);
}

.foxhole-war-nx-map-tab__mod-progress-cancel {
    padding: 0;
    border: 0;
    background: transparent;
    font: inherit;
    cursor: pointer;
}

.foxhole-war-nx-map-tab__mod-progress-cancel:hover .foxhole-war-nx-map-tab__mod-progress-caption {
    color: var(--nx-danger-text);
    text-decoration: underline;
}

.foxhole-war-nx-map-tab__mod-progress-stats {
    margin-inline-start: auto;
    text-align: right;
}

.foxhole-war-nx-map-tab__mod-progress :deep(.nx-progress) {
    min-width: 0;
    max-width: 100%;
}

</style>
