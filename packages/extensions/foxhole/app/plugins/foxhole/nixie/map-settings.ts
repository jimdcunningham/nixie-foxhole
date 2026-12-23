import { NIXIE_SCENE_MATERIAL_STYLE, readSceneMaterialStyle } from '#nixie/utils/nixie-scene-material-style.ts';
import type {
    NixieSettingDefinition,
    ProjectSettingDefinition,
    UserSettingDefinition,
} from '#nixie/plugins/nixie/registry/types.ts';
import type { NixieProjectSettings } from '#nixie/plugins/nixie/project.ts';
import {
    FOXHOLE_MAP_SETTINGS_PAGE_SECTION,
    FOXHOLE_MAP_VIEW_SETTINGS_PAGE_SECTION,
    withSettingsPageSection,
} from './settings-page-sections.ts';
import { FOXHOLE_STRUCTURE_DEBUG_SETTING_IDS } from './structure-debug-settings.ts';

export const FOXHOLE_MAP_LAYER_DEFINITIONS = {
    colors: {
        name: 'Improved Map Mod',
        alias: 'IMM Topo',
        description: 'A variant of the default map for Foxhole with more contrast colors and better detail.',
        disables: ['base_map', 'base_map_full'],
    },
    base_map: {
        name: 'Base Map',
        alias: 'IMM Base',
        description: 'The base Improved Map Mod layer.',
        disables: ['colors', 'base_map_full'],
    },
    base_map_full: {
        name: 'Base Map Full',
        alias: 'IMM Full',
        description: 'The full-detail Improved Map Mod base layer.',
        disables: ['colors', 'base_map'],
    },
    background: {
        name: 'World',
        alias: 'World',
        description: 'A high-definition background of the world map.',
    },
    grid: {
        name: 'Grid',
        alias: 'Grid',
        description: 'A grid overlay for the map.',
    },
    names: {
        name: 'Names',
        alias: 'Regions',
        description: 'A labels overlay of region names for the map.',
    },
    majorLabels: {
        name: 'Bases',
        alias: 'Towns',
        description: 'A labels overlay of captureable divisions for the map.',
    },
    minorLabels: {
        name: 'Sub-div',
        alias: 'Districts',
        description: 'A labels overlay of sub-divisions for the map.',
    },
    victoryTownBadges: {
        name: 'Victory Towns',
        alias: 'V-Towns',
        description: 'Show faction-tiered victory town badges for each region when zoomed out.',
    },
    hourlyCasualties: {
        name: 'Hourly Casualties',
        alias: 'KIA / H',
        description: 'Show Colonial and Warden hourly casualties for each region when zoomed out.',
        disables: ['totalCasualties'],
    },
    totalCasualties: {
        name: 'Total Casualties',
        alias: 'KIA Total',
        description: 'Show Colonial and Warden total casualties for each region when zoomed out.',
        disables: ['hourlyCasualties'],
    },
    borders: {
        name: 'Borders',
        alias: 'Borders',
        description: 'A borders overlay for the map.',
    },
    voronoi: {
        name: 'Voronoi',
        alias: 'Divisions',
        description: 'A sub-region voronoi overlay for the map.',
    },
    faction: {
        name: 'Faction',
        alias: 'Faction',
        description: 'A shaded faction overlay for the map.',
    },
    frontline: {
        name: 'Frontline',
        alias: 'Front',
        description: 'Highlight the inferred frontline on the map.',
        disables: ['frontAlt'],
    },
    frontAlt: {
        name: 'Front Alt',
        alias: 'Front Alt',
        description: 'Highlight the alternative inferred frontline overlay on the map.',
        disables: ['frontline'],
    },
    hotspots: {
        name: 'Hotspots',
        alias: 'Hotspots',
        description: 'Highlight active combat hotspots on the map.',
    },
    icons: {
        name: 'Icons',
        alias: 'Icons',
        description: 'An icon overlay for the map.',
    },
    roads: {
        name: 'Roads',
        alias: 'Road',
        description: 'A roads overlay for the map.',
        disables: ['roads_tiers'],
    },
    roads_tiers: {
        name: 'Road Tiers',
        alias: 'Road Tiers',
        description: 'A roads overlay for the map with colored tiers.',
        disables: ['roads'],
    },
    rdz: {
        name: 'Rapid Decay Zone',
        alias: 'RDZ (Red)',
        description: 'A rapid decay zone overlay for the map.',
        disables: ['dark_rdz'],
    },
    dark_rdz: {
        name: 'Dark Rapid Decay Zone',
        alias: 'RDZ (Dark)',
        description: 'A dark variant of the rapid decay zone overlay for the map.',
        disables: ['rdz'],
    },
    glaciers: {
        name: 'Glaciers',
        alias: 'Glaciers',
        description: 'A glaciers overlay for the map.',
    },
    bulwark: {
        name: 'Bulwark',
        alias: 'Bulwark',
        description: 'A bulwark overlay for the map.',
    },
    rail_bridge: {
        name: 'Rail Bridge',
        alias: 'Rail',
        description: 'A rail bridge overlay for the map.',
    },
    rocks: {
        name: 'Rocks',
        alias: 'Rocks',
        description: 'A rocks overlay for the map.',
    },
    underwater_rocks_stripes: {
        name: 'Underwater Rocks Stripes',
        alias: 'UW Rocks',
        description: 'An underwater rocks stripes overlay for the map.',
    },
} as const;

export type FoxholeMapLayerKey = keyof typeof FOXHOLE_MAP_LAYER_DEFINITIONS;

export const FOXHOLE_MAP_LAYER_GROUPS = [
    {
        heading: 'Labels',
        layers: ['names', 'majorLabels', 'minorLabels', 'victoryTownBadges', 'hourlyCasualties', 'totalCasualties'],
    },
    {
        heading: 'Layers',
        layers: ['background', 'grid', 'borders', 'voronoi', 'faction', 'frontline', 'frontAlt', 'hotspots', 'icons'],
    },
    {
        heading: 'Improved Map Mod',
        subheading: 'by Rust',
        layers: ['base_map', 'colors', 'base_map_full', 'roads', 'roads_tiers', 'rdz', 'dark_rdz', 'glaciers', 'bulwark', 'rail_bridge', 'rocks', 'underwater_rocks_stripes'],
    },
] as const satisfies ReadonlyArray<{
    heading: string;
    subheading?: string;
    layers: readonly FoxholeMapLayerKey[];
}>;

export const FOXHOLE_MAP_ICON_CATEGORY_KEYS = ['bases', 'resources', 'structures'] as const;

export type FoxholeMapIconCategoryKey = typeof FOXHOLE_MAP_ICON_CATEGORY_KEYS[number];

export const FOXHOLE_WORLD_LAYER_DEFINITIONS = [
    {
        "id": "terrain",
        "label": "Terrain",
        "settingId": "foxhole.map.world.terrain"
    },
    {
        "id": "building",
        "label": "Buildings",
        "settingId": "foxhole.map.world.building"
    },
    {
        "id": "structures",
        "label": "Props and Structures",
        "settingId": "foxhole.map.world.structures"
    },
    {
        "id": "rocks",
        "label": "Rocks",
        "settingId": "foxhole.map.world.rocks"
    },
    {
        "id": "trees",
        "label": "Trees",
        "settingId": "foxhole.map.world.trees"
    },
    {
        "id": "vegetation",
        "label": "Nature",
        "settingId": "foxhole.map.world.vegetation"
    },
    {
        "id": "infrastructure",
        "label": "Infrastructure",
        "settingId": "foxhole.map.world.infrastructure"
    },
    {
        "id": "roads",
        "label": "Roads and Tracks",
        "settingId": "foxhole.map.world.roads"
    },
    {
        "id": "decals",
        "label": "Surface Decals",
        "settingId": "foxhole.map.world.decals"
    },
    {
        "id": "puddles",
        "label": "Puddles",
        "settingId": "foxhole.map.world.puddles"
    },
    {
        "id": "water",
        "label": "Water",
        "settingId": "foxhole.map.world.water"
    },
    {
        "id": "effects",
        "label": "Smoke and Effects",
        "settingId": "foxhole.map.world.effects"
    },
    {
        "id": "shell",
        "label": "Border Walls and Floor",
        "settingId": "foxhole.map.world.shell"
    }
] as const;
export type FoxholeWorldLayerKey = typeof FOXHOLE_WORLD_LAYER_DEFINITIONS[number]['id'];

export interface FoxholeMapSettings {
    worldMapVisible: boolean;
    worldLayers: Record<FoxholeWorldLayerKey, boolean>;
    compactModelTextures: boolean;
    modelLod: boolean;
    terrainLod: boolean;
    adaptiveTextures: boolean;
    ambientOcclusion: boolean;
    modelLights: boolean;
    waterReflections: boolean;
    vegetationShadows: boolean;
    vegetationWind: boolean;
    softShadows: boolean;
    shadowStrength: 'light' | 'medium' | 'strong';
    vegetationDensity: 'full' | 'reduced' | 'minimal';
    frustumCulling: boolean;
    terrainRdz: boolean;
    terrainTopo: boolean;
    terrainTopoLabels: boolean;
    solidMap: boolean;
    wireframe: boolean;
    waterOverlaySettingId: string;
    waterOverlays: boolean;
    devMultiRegion3d: boolean;
    terrainSurface: 'native' | 'map';
    enabled: boolean;
    shardId: string;
    regionKeys: string[];
    background: boolean;
    grid: boolean;
    mapLabelsVisible: boolean;
    mapOverlaysVisible: boolean;
    names: boolean;
    majorLabels: boolean;
    minorLabels: boolean;
    victoryTownBadges: boolean;
    hourlyCasualties: boolean;
    totalCasualties: boolean;
    borders: boolean;
    voronoi: boolean;
    faction: boolean;
    frontline: boolean;
    frontAlt: boolean;
    hotspots: boolean;
    icons: boolean;
    garrisonCoverage?: boolean;
    supplyCoverage?: boolean;
    colors: boolean;
    baseMap: boolean;
    baseMapFull: boolean;
    roads: boolean;
    roadsTiers: boolean;
    rdz: boolean;
    darkRdz: boolean;
    glaciers: boolean;
    bulwark: boolean;
    railBridge: boolean;
    rocks: boolean;
    underwaterRocksStripes: boolean;
    modded: boolean;
    darkBackground: boolean;
    coloredIcons: boolean;
    lockCameraToMap: boolean;
    eventFeedToasts: boolean;
    iconBlacklist: string[];
    iconCategories: Record<FoxholeMapIconCategoryKey, boolean>;
    cropEnabled: boolean;
    cropX: number;
    cropY: number;
    cropWidth: number;
    cropHeight: number;
}

export const FOXHOLE_MAP_SETTING_KEYS = {
    compactModelTextures: 'foxhole.map.compactModelTextures',
    modelLod: 'foxhole.map.modelLod',
    terrainLod: 'foxhole.map.terrainLod',
    adaptiveTextures: 'foxhole.map.adaptiveTextures',
    ambientOcclusion: 'foxhole.map.ambientOcclusion',
    waterReflections: 'foxhole.map.waterReflections',
    vegetationShadows: 'foxhole.map.vegetationShadows',
    vegetationWind: 'foxhole.map.vegetationWind',
    shadowStrength: 'foxhole.map.shadowStrength',
    vegetationDensity: 'foxhole.map.vegetationDensity',
    frustumCulling: 'foxhole.map.frustumCulling',
    terrainRdz: 'foxhole.map.terrainRdz',
    terrainTopo: 'foxhole.map.terrainTopo',
    terrainTopoLabels: 'foxhole.map.terrainTopoLabels',
    solidWaterOverlays: 'foxhole.map.solidWaterOverlays',
    texturedWaterOverlays: 'foxhole.map.texturedWaterOverlays',
    wireframeWaterOverlays: 'foxhole.map.wireframeWaterOverlays',
    devMultiRegion3d: 'foxhole.map.devMultiRegion3d',
    terrainSurface: 'foxhole.map.terrainSurface',
    enabled: 'foxhole.map.enabled',
    shardId: 'foxhole.map.shardId',
    regionKeys: 'foxhole.map.regionKeys',
    background: 'foxhole.map.background',
    grid: 'foxhole.map.grid',
    mapLabelsVisible: 'foxhole.map.labelsVisible',
    mapOverlaysVisible: 'foxhole.map.overlaysVisible',
    worldMapVisible: 'foxhole.map.worldVisible',
    names: 'foxhole.map.names',
    majorLabels: 'foxhole.map.majorLabels',
    minorLabels: 'foxhole.map.minorLabels',
    victoryTownBadges: 'foxhole.map.victoryTownBadges',
    hourlyCasualties: 'foxhole.map.hourlyCasualties',
    totalCasualties: 'foxhole.map.totalCasualties',
    borders: 'foxhole.map.borders',
    voronoi: 'foxhole.map.voronoi',
    faction: 'foxhole.map.faction',
    frontline: 'foxhole.map.frontline',
    frontAlt: 'foxhole.map.frontAlt',
    hotspots: 'foxhole.map.hotspots',
    icons: 'foxhole.map.icons',
    colors: 'foxhole.map.colors',
    baseMap: 'foxhole.map.base_map',
    baseMapFull: 'foxhole.map.base_map_full',
    roads: 'foxhole.map.roads',
    roadsTiers: 'foxhole.map.roads_tiers',
    rdz: 'foxhole.map.rdz',
    darkRdz: 'foxhole.map.dark_rdz',
    glaciers: 'foxhole.map.glaciers',
    bulwark: 'foxhole.map.bulwark',
    railBridge: 'foxhole.map.rail_bridge',
    rocks: 'foxhole.map.rocks',
    underwaterRocksStripes: 'foxhole.map.underwater_rocks_stripes',
    modded: 'foxhole.map.modded',
    darkBackground: 'foxhole.map.darkBackground',
    coloredIcons: 'foxhole.map.coloredIcons',
    lockCameraToMap: 'foxhole.map.lockCameraToMap',
    eventFeedToasts: 'foxhole.map.eventFeedToasts',
    iconBlacklist: 'foxhole.map.iconBlacklist',
    iconCategoryBases: 'foxhole.map.iconCategories.bases',
    iconCategoryResources: 'foxhole.map.iconCategories.resources',
    iconCategoryStructures: 'foxhole.map.iconCategories.structures',
    cropEnabled: 'foxhole.map.crop.enabled',
    cropX: 'foxhole.map.crop.x',
    cropY: 'foxhole.map.crop.y',
    cropWidth: 'foxhole.map.crop.width',
    cropHeight: 'foxhole.map.crop.height',
} as const;

function createBooleanProjectSetting(
    projectKey: string,
    name: string,
    description: string,
    icon: string,
    order: number,
    defaultValue: boolean,
): ProjectSettingDefinition {
    return {
        id: projectKey,
        scope: 'project',
        type: 'boolean',
        name,
        description,
        icon,
        group: 'project',
        order,
        defaultValue,
        projectKey,
    };
}

function createStringProjectSetting(
    projectKey: string,
    name: string,
    description: string,
    icon: string,
    order: number,
    defaultValue = '',
): ProjectSettingDefinition {
    return {
        id: projectKey,
        scope: 'project',
        type: 'string',
        name,
        description,
        icon,
        group: 'project',
        order,
        defaultValue,
        projectKey,
    };
}

function createBooleanUserSetting(
    settingId: string,
    name: string,
    description: string,
    icon: string,
    order: number,
    defaultValue: boolean,
    options: {
        persist?: 'account' | 'local';
    } = {},
): UserSettingDefinition {
    return {
        id: settingId,
        scope: 'user',
        type: 'boolean',
        ...(options.persist ? { persist: options.persist } : {}),
        name,
        description,
        icon,
        group: 'general',
        order,
        defaultValue,
    };
}

function createStringUserSetting(
    settingId: string,
    name: string,
    description: string,
    icon: string,
    order: number,
    defaultValue = '',
): Extract<UserSettingDefinition, { type: 'string' }> {
    return {
        id: settingId,
        scope: 'user',
        type: 'string',
        name,
        description,
        icon,
        group: 'general',
        order,
        defaultValue,
    };
}

function createNumberProjectSetting(
    projectKey: string,
    name: string,
    description: string,
    icon: string,
    order: number,
    defaultValue: number,
    options?: {
        disabled?: ProjectSettingDefinition['disabled'];
    },
): ProjectSettingDefinition {
    return {
        id: projectKey,
        scope: 'project',
        type: 'number',
        name,
        description,
        icon,
        group: 'project',
        order,
        defaultValue,
        min: 0,
        step: 1,
        disabled: options?.disabled,
        projectKey,
    };
}

export const foxholeMapProjectSettings: readonly ProjectSettingDefinition[] = withSettingsPageSection([
    createBooleanProjectSetting(
        FOXHOLE_MAP_SETTING_KEYS.enabled,
        'Foxhole Map Enabled',
        'Render the Foxhole world map behind board content in the active project.',
        'ph:map-trifold',
        200,
        false,
    ),
    createStringProjectSetting(
        FOXHOLE_MAP_SETTING_KEYS.shardId,
        'Foxhole Map Shard',
        'Foxhole shard identifier used for live map data.',
        'ph:share-network',
        201,
    ),
    createStringProjectSetting(
        FOXHOLE_MAP_SETTING_KEYS.regionKeys,
        'Foxhole Map Regions',
        'Comma-separated list of selected Foxhole region keys. Leave empty to show all regions.',
        'ph:hexagon',
        202,
    ),
    createBooleanProjectSetting(
        FOXHOLE_MAP_SETTING_KEYS.cropEnabled,
        'Foxhole Map Crop',
        'Apply a crop mask to the Foxhole world map using the stored crop bounds.',
        'ph:crop',
        232,
        false,
    ),
    createNumberProjectSetting(
        FOXHOLE_MAP_SETTING_KEYS.cropX,
        'Foxhole Map Crop X',
        'Crop mask left position in world units.',
        'ph:arrows-left-right',
        233,
        0,
        {
            disabled: ({ getValue }) => getValue(FOXHOLE_MAP_SETTING_KEYS.cropEnabled) === false,
        },
    ),
    createNumberProjectSetting(
        FOXHOLE_MAP_SETTING_KEYS.cropY,
        'Foxhole Map Crop Y',
        'Crop mask top position in world units.',
        'ph:arrows-down-up',
        234,
        0,
        {
            disabled: ({ getValue }) => getValue(FOXHOLE_MAP_SETTING_KEYS.cropEnabled) === false,
        },
    ),
    createNumberProjectSetting(
        FOXHOLE_MAP_SETTING_KEYS.cropWidth,
        'Foxhole Map Crop Width',
        'Crop mask width in world units.',
        'ph:arrows-horizontal',
        235,
        0,
        {
            disabled: ({ getValue }) => getValue(FOXHOLE_MAP_SETTING_KEYS.cropEnabled) === false,
        },
    ),
    createNumberProjectSetting(
        FOXHOLE_MAP_SETTING_KEYS.cropHeight,
        'Foxhole Map Crop Height',
        'Crop mask height in world units.',
        'ph:arrows-vertical',
        236,
        0,
        {
            disabled: ({ getValue }) => getValue(FOXHOLE_MAP_SETTING_KEYS.cropEnabled) === false,
        },
    ),
], FOXHOLE_MAP_SETTINGS_PAGE_SECTION);

export const foxholeMapUserSettings: readonly UserSettingDefinition[] = withSettingsPageSection([
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.background,
        'Foxhole Map Background',
        'Show the Foxhole world background behind the region tiles.',
        'ph:image',
        202,
        true,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.grid,
        'Foxhole Map Grid',
        'Show the Foxhole world grid layer.',
        'ph:grid-four',
        203,
        false,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.names,
        'Foxhole Map Names',
        'Show region labels on the Foxhole world map.',
        'ph:text-t',
        204,
        true,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.majorLabels,
        'Foxhole Map Major Labels',
        'Show major location labels on the Foxhole world map.',
        'ph:map-pin-area',
        205,
        true,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.minorLabels,
        'Foxhole Map Minor Labels',
        'Show minor location labels on the Foxhole world map.',
        'ph:map-pin',
        206,
        true,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.victoryTownBadges,
        'Foxhole Map Victory Town Badges',
        'Show faction-tiered victory town badges for each region when zoomed out.',
        'ph:castle-turret',
        206.125,
        true,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.hourlyCasualties,
        'Foxhole Map Hourly Casualties',
        'Show Colonial and Warden hourly casualties for each region when zoomed out.',
        'ph:chart-line',
        206.25,
        true,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.totalCasualties,
        'Foxhole Map Total Casualties',
        'Show Colonial and Warden total casualties for each region when zoomed out.',
        'ph:hash',
        206.5,
        false,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.borders,
        'Foxhole Map Borders',
        'Draw region borders on the Foxhole world map.',
        'ph:square',
        207,
        true,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.voronoi,
        'Foxhole Map Voronoi',
        'Show the Voronoi overlay on the Foxhole world map.',
        'ph:polygon',
        208,
        true,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.faction,
        'Foxhole Map Faction',
        'Show faction ownership shading on the Foxhole world map.',
        'ph:flag',
        209,
        true,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.frontline,
        'Foxhole Map Frontline',
        'Show the inferred frontline overlay on the Foxhole world map.',
        'ph:sword',
        209.25,
        false,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.frontAlt,
        'Foxhole Map Front Alt',
        'Show the alternative inferred frontline overlay on the Foxhole world map.',
        'ph:path',
        209.375,
        false,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.hotspots,
        'Foxhole Map Hotspots',
        'Show active combat hotspot highlights on the Foxhole world map.',
        'ph:fire',
        209.5,
        false,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.icons,
        'Foxhole Map Icons',
        'Show strategic icons on the Foxhole world map.',
        'ph:star',
        210,
        true,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.colors,
        'Foxhole Map Improved Colors',
        'Enable the Improved Map Mod color layer.',
        'ph:palette',
        211,
        false,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.baseMap,
        'Foxhole Map Base Map',
        'Enable the Improved Map Mod base layer.',
        'ph:crosshair',
        212,
        false,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.baseMapFull,
        'Foxhole Map Base Map Full',
        'Enable the full-detail Improved Map Mod base layer.',
        'ph:resize',
        213,
        false,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.roads,
        'Foxhole Map Roads',
        'Enable the roads overlay.',
        'ph:road-horizon',
        214,
        false,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.roadsTiers,
        'Foxhole Map Road Tiers',
        'Enable the color-tiered roads overlay.',
        'ph:roads',
        215,
        false,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.rdz,
        'Foxhole Map RDZ',
        'Enable the red rapid decay zone overlay.',
        'ph:warning-circle',
        216,
        false,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.darkRdz,
        'Foxhole Map Dark RDZ',
        'Enable the dark rapid decay zone overlay.',
        'ph:moon-stars',
        217,
        false,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.glaciers,
        'Foxhole Map Glaciers',
        'Enable the glaciers overlay.',
        'ph:snowflake',
        218,
        false,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.bulwark,
        'Foxhole Map Bulwark',
        'Enable the Bulwark overlay.',
        'ph:wall',
        219,
        false,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.railBridge,
        'Foxhole Map Rail Bridge',
        'Enable the rail bridge overlay.',
        'ph:train',
        220,
        false,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.rocks,
        'Foxhole Map Rocks',
        'Enable the rocks overlay.',
        'ph:mountains',
        221,
        false,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.underwaterRocksStripes,
        'Foxhole Map Underwater Rocks',
        'Enable the underwater rocks stripes overlay.',
        'ph:waves',
        222,
        false,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.modded,
        'Foxhole Map Modded Layer',
        'Show your locally imported custom map mod underlay when available. Stored on this device only and not shared with collaborators.',
        'ph:puzzle-piece',
        223,
        false,
        { persist: 'local' },
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.darkBackground,
        'Foxhole Map Dark Background',
        'Use the dark Foxhole world background.',
        'ph:moon-stars',
        224,
        true,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.coloredIcons,
        'Foxhole Colored Resource Icons',
        'Color resource fields, mines, and wells by resource type.',
        'ph:drop',
        225,
        false,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.lockCameraToMap,
        'Foxhole Map Camera Lock',
        'Clamp camera movement to Foxhole map bounds only for your editor view.',
        'ph:lock-key',
        226,
        true,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.eventFeedToasts,
        'Foxhole Map Event Toasts',
        'Show live toast notifications for Foxhole war history events on the active shard only for you.',
        'ph:bell',
        227,
        true,
    ),
    createStringUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.iconBlacklist,
        'Foxhole Map Icon Blacklist',
        'Comma-separated list of hidden Foxhole map icon keys for your local map view.',
        'ph:eye-slash',
        228,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.iconCategoryBases,
        'Foxhole Map Base Icons',
        'Show base icons on the Foxhole world map in your local map view.',
        'ph:castle-turret',
        229,
        true,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.iconCategoryResources,
        'Foxhole Map Resource Icons',
        'Show resource icons on the Foxhole world map in your local map view.',
        'ph:pickaxe',
        230,
        true,
    ),
    createBooleanUserSetting(
        FOXHOLE_MAP_SETTING_KEYS.iconCategoryStructures,
        'Foxhole Map Structure Icons',
        'Show structure icons on the Foxhole world map in your local map view.',
        'ph:factory',
        231,
        true,
    ),
    createBooleanUserSetting(FOXHOLE_MAP_SETTING_KEYS.frustumCulling, 'Map Culling', 'Skip drawing map assets outside each camera view without unloading assets or changing model detail.', 'ph:bounding-box', 238, true, { persist: 'local' }),
    createBooleanUserSetting(FOXHOLE_MAP_SETTING_KEYS.compactModelTextures, 'Compact Scenery Textures', 'Limit textures on map models to 256 pixels to save memory. Placed objects and terrain keep their own detail settings. Changing this reloads selected regions.', 'ph:images', 245, true, { persist: 'local' }),
    createBooleanUserSetting(FOXHOLE_MAP_SETTING_KEYS.modelLod, 'Map Model LOD', 'Reduce detail on distant map models, including buildings. Distant trees and vegetation already use lighter meshes. Changing this reloads selected regions.', 'ph:cube', 240, true, { persist: 'local' }),
    createBooleanUserSetting(FOXHOLE_MAP_SETTING_KEYS.terrainLod, 'Terrain LOD', 'Simplify distant terrain geometry and refine it near the camera. Off keeps source geometry. Changing this reloads selected regions.', 'ph:mountains', 241, true, { persist: 'local' }),
    createBooleanUserSetting(FOXHOLE_MAP_SETTING_KEYS.adaptiveTextures, 'Adaptive Terrain Textures', 'Resize detailed terrain textures with camera distance. Off keeps source resolution. Plain and map surfaces are unaffected. Changing this reloads selected regions.', 'ph:image', 242, false, { persist: 'local' }),
    createBooleanUserSetting(FOXHOLE_MAP_SETTING_KEYS.ambientOcclusion, 'Ambient Occlusion', 'Shade contacts and crevices. Colour correction stays active when this is off. Changes apply without reloading regions.', 'ph:circle-half-tilt', 243, true, { persist: 'local' }),
    createBooleanUserSetting(FOXHOLE_MAP_SETTING_KEYS.waterReflections, 'Water Reflections', 'Reflect visible objects in water. Changes apply without reloading regions.', 'ph:drop', 246, true, { persist: 'local' }),
    createBooleanUserSetting(FOXHOLE_MAP_SETTING_KEYS.vegetationWind, 'Vegetation Wind', 'Let plants and trees sway with the scene wind. Changes apply without reloading regions.', 'ph:wind', 248, true, { persist: 'local' }),
    createBooleanUserSetting(FOXHOLE_MAP_SETTING_KEYS.vegetationShadows, 'Vegetation Shadows', 'Allow vegetation to cast shadows. Changes apply without reloading regions.', 'ph:tree', 247, true, { persist: 'local' }),
    { ...createStringUserSetting(FOXHOLE_MAP_SETTING_KEYS.shadowStrength, 'Map Shadow Strength', 'Choose how strongly cast shadows darken surfaces. Changes apply without reloading regions.', 'ph:circle-half-tilt', 249, 'light'), type: 'select', control: 'select', persist: 'local', options: [{ value: 'light', label: 'Light' }, { value: 'medium', label: 'Medium' }, { value: 'strong', label: 'Strong' }] },
    { ...createStringUserSetting(FOXHOLE_MAP_SETTING_KEYS.vegetationDensity, 'Vegetation Density', 'Keep all small foliage, about half, or about 15 percent. Trees, rocks and climbing vines remain. Changing this reloads selected regions.', 'ph:plant', 244, 'full'), type: 'select', control: 'select', persist: 'local', options: [{ value: 'full', label: 'Full' }, { value: 'reduced', label: 'Reduced' }, { value: 'minimal', label: 'Minimal' }] },
    ...(import.meta.dev ? [createBooleanUserSetting(FOXHOLE_MAP_SETTING_KEYS.devMultiRegion3d, 'Multi-Region 3D', 'Load explicitly selected 3D regions together for performance testing.', 'ph:map-trifold', 240, false, { persist: 'local' })] : []),
    createBooleanUserSetting(FOXHOLE_MAP_SETTING_KEYS.solidWaterOverlays, 'Water Overlays (Solid)', 'Continue map overlays across water in Solid view.', 'ph:drop', 239, false, { persist: 'local' }),
    createBooleanUserSetting(FOXHOLE_MAP_SETTING_KEYS.texturedWaterOverlays, 'Water Overlays (Textured)', 'Continue map overlays across water in Textured view.', 'ph:drop', 261, true, { persist: 'local' }),
    createBooleanUserSetting(FOXHOLE_MAP_SETTING_KEYS.wireframeWaterOverlays, 'Water Overlays (Wireframe)', 'Continue map overlays across water in Wireframe view.', 'ph:drop', 262, false, { persist: 'local' }),
    { ...createStringUserSetting(FOXHOLE_MAP_SETTING_KEYS.terrainSurface, 'Terrain Surface', 'Choose map-image or detailed terrain. Map images follow the enabled custom map mod, with processed maps for missing regions. Changing the surface mode reloads selected regions.', 'ph:mountains', 238, 'native'), persist: 'local' },
    createBooleanUserSetting(FOXHOLE_MAP_SETTING_KEYS.terrainRdz, 'Terrain RDZ', 'Shade the 150 m rapid decay zone on terrain, with known 50 m resource and world-base exemptions. Conditional border-base protection is not included.', 'ph:warning-circle', 256, false, { persist: 'local' }),
    createBooleanUserSetting(FOXHOLE_MAP_SETTING_KEYS.terrainTopoLabels, 'Topo Labels', 'Show elevation in metres along visible terrain contours.', 'ph:text-t', 263, false, { persist: 'local' }),
    createBooleanUserSetting(FOXHOLE_MAP_SETTING_KEYS.terrainTopo, 'Terrain Contours', 'Show 1 m and 5 m contours with stronger 10 m and 50 m lines. Crowded lines fade. In Solid view, water reveals the seabed.', 'ph:mountains', 257, false, { persist: 'local' }),
    createBooleanUserSetting(FOXHOLE_MAP_SETTING_KEYS.mapLabelsVisible, 'Map Labels', 'Show the selected map labels.', 'ph:eye', 258, true, { persist: 'local' }),
    createBooleanUserSetting(FOXHOLE_MAP_SETTING_KEYS.mapOverlaysVisible, 'Map Overlays', 'Show the selected map overlays.', 'ph:eye', 259, true, { persist: 'local' }),
    createBooleanUserSetting(FOXHOLE_MAP_SETTING_KEYS.worldMapVisible, '3D Map', 'Show the 3D map in 2.5D and 3D views. Turn off to use the flat map.', 'ph:eye', 260, true, { persist: 'local' }),
    ...FOXHOLE_WORLD_LAYER_DEFINITIONS.map((layer, index) => createBooleanUserSetting(
        layer.settingId,
        'Foxhole World ' + layer.label,
        'Show ' + layer.label.toLowerCase() + ' in every region in 2.5D and 3D.',
        'ph:cube',
        240 + index,
        true,
    )),
], FOXHOLE_MAP_VIEW_SETTINGS_PAGE_SECTION);

export const foxholeMapSettings: readonly NixieSettingDefinition[] = [
    ...foxholeMapProjectSettings,
    ...foxholeMapUserSettings,
].map(setting => ({ ...setting, viewpoint: true }));

const FOXHOLE_MAP_USER_SETTING_KEYS = new Set<string>(foxholeMapUserSettings.map(definition => definition.id));

export function isFoxholeMapUserSettingKey(settingId: string): boolean {
    return FOXHOLE_MAP_USER_SETTING_KEYS.has(String(settingId ?? '').trim());
}

function readBoolean(value: unknown, fallback: boolean): boolean {
    return typeof value === 'boolean' ? value : fallback;
}

function readNumber(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function readStringList(value: unknown): string[] {
    if (typeof value !== 'string') {
        return [];
    }

    return value
        .split(',')
        .map(entry => entry.trim())
        .filter(Boolean);
}

export function serializeFoxholeMapStringList(values: readonly string[]): string {
    return Array.from(new Set(values.map(entry => String(entry ?? '').trim()).filter(Boolean))).join(',');
}

function readSettingValue(
    settings: Partial<NixieProjectSettings>,
    settingId: string,
    getUserSetting?: ((settingId: string) => unknown) | null,
): unknown {
    if (!getUserSetting || !isFoxholeMapUserSettingKey(settingId)) {
        return settings[settingId];
    }

    const userValue = getUserSetting(settingId);
    return typeof userValue === 'undefined' ? settings[settingId] : userValue;
}

export function readFoxholeMapSettings(
    settings: Partial<NixieProjectSettings> | null | undefined,
    getUserSetting?: ((settingId: string) => unknown) | null,
    { includeHiddenLayers = false } = {},
): FoxholeMapSettings {
    const source = settings ?? {};
    const readBooleanSetting = (settingId: string, fallback: boolean): boolean => {
        return readBoolean(readSettingValue(source, settingId, getUserSetting), fallback);
    };
    const readNumberSetting = (settingId: string, fallback: number): number => {
        return readNumber(readSettingValue(source, settingId, getUserSetting), fallback);
    };
    const readStringSetting = (settingId: string): string => {
        return String(readSettingValue(source, settingId, getUserSetting) ?? '').trim();
    };
    const readStringListSetting = (settingId: string): string[] => {
        return readStringList(readSettingValue(source, settingId, getUserSetting));
    };

    const hourlyCasualties = readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.hourlyCasualties, true);
    const totalCasualties = !hourlyCasualties && readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.totalCasualties, false);
    const frontAlt = readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.frontAlt, false);
    const frontline = !frontAlt && readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.frontline, false);

    const savedTerrainSurface = readStringSetting(FOXHOLE_MAP_SETTING_KEYS.terrainSurface);
    const materialStyle = readSceneMaterialStyle(getUserSetting?.(NIXIE_SCENE_MATERIAL_STYLE));

    const waterOverlaySettingId = materialStyle === 'textured' ? FOXHOLE_MAP_SETTING_KEYS.texturedWaterOverlays
        : materialStyle === 'wireframe' ? FOXHOLE_MAP_SETTING_KEYS.wireframeWaterOverlays : FOXHOLE_MAP_SETTING_KEYS.solidWaterOverlays;
    const resolved: FoxholeMapSettings = {
        terrainRdz: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.terrainRdz, false),
        terrainTopo: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.terrainTopo, false),
        terrainTopoLabels: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.terrainTopoLabels, false),
        solidMap: materialStyle !== 'textured',
        wireframe: materialStyle === 'wireframe',
        waterOverlaySettingId,
        waterOverlays: readBooleanSetting(waterOverlaySettingId, materialStyle === 'textured'),
        devMultiRegion3d: import.meta.dev && readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.devMultiRegion3d, false),
        terrainSurface: savedTerrainSurface === 'map' ? 'map' : 'native',
        compactModelTextures: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.compactModelTextures, true),
        modelLod: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.modelLod, true),
        terrainLod: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.terrainLod, true),
        adaptiveTextures: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.adaptiveTextures, false),
        ambientOcclusion: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.ambientOcclusion, true),
        modelLights: getUserSetting?.(FOXHOLE_STRUCTURE_DEBUG_SETTING_IDS.modelLights) === true,
        waterReflections: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.waterReflections, true),
        vegetationShadows: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.vegetationShadows, true),
        vegetationWind: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.vegetationWind, true),
        softShadows: getUserSetting?.('nixie.graphics.softShadows') !== false,
        shadowStrength: (['medium', 'strong'].includes(readStringSetting(FOXHOLE_MAP_SETTING_KEYS.shadowStrength)) ? readStringSetting(FOXHOLE_MAP_SETTING_KEYS.shadowStrength) : 'light') as FoxholeMapSettings['shadowStrength'],
        vegetationDensity: (['reduced', 'minimal'].includes(readStringSetting(FOXHOLE_MAP_SETTING_KEYS.vegetationDensity)) ? readStringSetting(FOXHOLE_MAP_SETTING_KEYS.vegetationDensity) : 'full') as FoxholeMapSettings['vegetationDensity'],
        frustumCulling: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.frustumCulling, true),
        worldMapVisible: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.worldMapVisible, true),
        worldLayers: Object.fromEntries(FOXHOLE_WORLD_LAYER_DEFINITIONS.map(layer => [
            layer.id, readBooleanSetting(layer.settingId, true),
        ])) as Record<FoxholeWorldLayerKey, boolean>,
        enabled: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.enabled, false),
        shardId: readStringSetting(FOXHOLE_MAP_SETTING_KEYS.shardId),
        regionKeys: readStringListSetting(FOXHOLE_MAP_SETTING_KEYS.regionKeys),
        background: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.background, true),
        grid: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.grid, false),
        mapLabelsVisible: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.mapLabelsVisible, true),
        mapOverlaysVisible: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.mapOverlaysVisible, true),
        names: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.names, true),
        majorLabels: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.majorLabels, true),
        minorLabels: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.minorLabels, true),
        victoryTownBadges: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.victoryTownBadges, true),
        hourlyCasualties,
        totalCasualties,
        borders: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.borders, true),
        voronoi: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.voronoi, true),
        faction: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.faction, true),
        frontline,
        frontAlt,
        hotspots: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.hotspots, false),
        garrisonCoverage: getUserSetting?.('foxhole.ranges.garrison') === true,
        supplyCoverage: getUserSetting?.('foxhole.ranges.supply') === true,
        icons: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.icons, true),
        colors: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.colors, false),
        baseMap: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.baseMap, false),
        baseMapFull: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.baseMapFull, false),
        roads: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.roads, false),
        roadsTiers: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.roadsTiers, false),
        rdz: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.rdz, false),
        darkRdz: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.darkRdz, false),
        glaciers: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.glaciers, false),
        bulwark: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.bulwark, false),
        railBridge: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.railBridge, false),
        rocks: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.rocks, false),
        underwaterRocksStripes: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.underwaterRocksStripes, false),
        modded: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.modded, false),
        darkBackground: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.darkBackground, true),
        coloredIcons: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.coloredIcons, false),
        lockCameraToMap: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.lockCameraToMap, true),
        eventFeedToasts: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.eventFeedToasts, true),
        iconBlacklist: readStringListSetting(FOXHOLE_MAP_SETTING_KEYS.iconBlacklist),
        iconCategories: {
            bases: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.iconCategoryBases, true),
            resources: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.iconCategoryResources, true),
            structures: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.iconCategoryStructures, true),
        },
        cropEnabled: readBooleanSetting(FOXHOLE_MAP_SETTING_KEYS.cropEnabled, false),
        cropX: readNumberSetting(FOXHOLE_MAP_SETTING_KEYS.cropX, 0),
        cropY: readNumberSetting(FOXHOLE_MAP_SETTING_KEYS.cropY, 0),
        cropWidth: readNumberSetting(FOXHOLE_MAP_SETTING_KEYS.cropWidth, 0),
        cropHeight: readNumberSetting(FOXHOLE_MAP_SETTING_KEYS.cropHeight, 0),
    };
    if (!includeHiddenLayers && !resolved.mapLabelsVisible) {
        for (const layer of FOXHOLE_MAP_LAYER_GROUPS[0].layers) resolved[layer] = false;
    }
    if (!includeHiddenLayers && !resolved.mapOverlaysVisible) {
        for (const layer of FOXHOLE_MAP_LAYER_GROUPS[1].layers) {
            if (layer !== 'background') resolved[layer] = false;
        }
    }
    return resolved;
}
