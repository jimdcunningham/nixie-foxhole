import { recoverLegacyElevations, repairLegacyAttachments } from '../plugins/foxhole/nixie/legacy-attachment-repair.ts';
import { foxholeLegacyEditingCapabilities } from './legacy-scene-editing.ts';
import { foxholeRailPresentation } from './spatial-foxhole-rail-bed.ts';
import { splineJunctionAnchors } from '../../../../../extensions/foxhole-planner/src/scene-v2-attachment-sockets.ts';
import { readFoxholeModelLightHints } from '../../../../../extensions/foxhole-planner/src/model-light-hints.ts';
import { foxholePlanarBrightness } from '../../../../../extensions/foxhole-planner/src/scene-v2-brightness.ts';
import { type FoxholePlacementPreview, bunkerSplineDependencyKey, createFoxholePlacementSnapshotCache, collectFoxholeRoadCrossings, createFoxholeCrossingReaders, collectFoxholeInvalidPlacements, FOXHOLE_FOUNDATION_SUPPORT_SETTING_ID, FOXHOLE_PLACEMENT_WARNING_SETTING_ID,
    foxholeFoundationSupportPoseRole, foxholeTerrainSubject, prepareFoxholeFoundationSupportNeighbors } from '../../../../../extensions/foxhole-planner/src/structure-placement.ts';
import { readFoxholePreviewAssetsVersion, readPreviewRailEndpoint } from './scene-v2-preview-assets.ts';
import { canReuseFoxholeGroupTranslation, foxholePlacementCandidateFilter } from '../../../../../extensions/foxhole-planner/src/placement-preview-filter.ts';
import { registerNixieInternalSceneV2Adapter } from '#nixie-internal/desktop-extensions/internal-scene-v2-adapters.ts';
import { isRetainedNixieSceneV2Entity } from '#nixie-internal/desktop-extensions/scene-v2-component-host.ts';
import type { NixieInternalSceneV2Adapter } from '#nixie-internal/desktop-extensions/internal-scene-v2-adapters.ts';
import { regionIdForKey } from '../../../../foxhole-world/runtime/region-id.mjs';

import { FOXHOLE_SCENE_FACTION_SETTING_ID, normalizeFoxholeSceneFaction } from './scene-faction.ts';

const OWNER_ID = 'nixie.foxhole-planner';
const warningAssets = new WeakMap<ReadonlySet<string>, ReturnType<typeof readFoxholePreviewAssetsVersion>>();
const preparePlacementSnapshot = createFoxholePlacementSnapshotCache(readPreviewRailEndpoint);
const foundationCandidateProjection = { stationaryComponentIds: ['asset', 'appearance'], retainReferencedComponentId: 'spline-connector' };
export const foxholeSceneV2HostPolicy: NixieInternalSceneV2Adapter = {
    compactInspectorNumbers: tabId => tabId === 'supply',
    compactInspectorReadout(tabId, title) {
        return tabId === 'coverage' && title === 'Ranges';
    },
    ownerId: OWNER_ID,
    planarDrawingComponentIds: ['tactical-line', 'range', 'binocular-line', 'triangulation'],
    straightDragComponentIds: ['binocular-line'],
    legacyCapabilities: foxholeLegacyEditingCapabilities,
    recoverLegacyElevations: entities => recoverLegacyElevations(entities, readFoxholePreviewAssetsVersion()),
    repairLegacyAttachments: entities => repairLegacyAttachments(entities, readFoxholePreviewAssetsVersion()),
    rail: foxholeRailPresentation,
    cableMotion: 'scene-wind',
    sceneIssuesSettingId: FOXHOLE_PLACEMENT_WARNING_SETTING_ID,
    sceneIssues({ entity, settings, placementDiagnostic }) {
        if (settings[FOXHOLE_PLACEMENT_WARNING_SETTING_ID] !== true) return [];
        const failure = placementDiagnostic();
        if (!failure) return [];
        return [failure, ...(failure.additional ?? [])].map(({ key, icon, message, detail, compactDetail }) => ({
            key, icon, message, detail, compactDetail, entityIds: [entity.entityId],
        }));
    },
    placementWarnings: {
        settingId: FOXHOLE_PLACEMENT_WARNING_SETTING_ID,
        terrainSubject: entity => foxholeTerrainSubject(entity, readFoxholePreviewAssetsVersion()),
        ...createFoxholeCrossingReaders(isRetainedNixieSceneV2Entity),
        roadCrossings: (entities, intersects) => collectFoxholeRoadCrossings(entities, readFoxholePreviewAssetsVersion(), intersects, preparePlacementSnapshot),
        invalidEntities(entities, blocksPlacement, preview?: FoxholePlacementPreview, previous?: Omit<FoxholePlacementPreview, 'entityId'>) {
            const assets = readFoxholePreviewAssetsVersion();
            if (!assets.size) {
                return;
            }
            const saved = previous && warningAssets.get(previous.invalid) === assets ? previous : undefined;
            const invalid = collectFoxholeInvalidPlacements(entities, assets, blocksPlacement, blocksPlacement?.sites,
                preparePlacementSnapshot, preview, saved);
            warningAssets.set(invalid, assets);
            return invalid;
        },
    },
    rendererNeighbors: {
        required: splineJunctionAnchors,
        settingIds: [FOXHOLE_FOUNDATION_SUPPORT_SETTING_ID, FOXHOLE_PLACEMENT_WARNING_SETTING_ID],
        prepare: entities => prepareFoxholeFoundationSupportNeighbors(entities, readFoxholePreviewAssetsVersion(), preparePlacementSnapshot),
        dependencyKey: (subject, neighbor) => bunkerSplineDependencyKey(subject, neighbor, readFoxholePreviewAssetsVersion()),
        poseRole: entity => foxholeFoundationSupportPoseRole(entity, readFoxholePreviewAssetsVersion()),
    },
    placementCandidateFilter(systemId, entityId, transform, context, options) {
        return foxholePlacementCandidateFilter(systemId, entityId, transform, context, readFoxholePreviewAssetsVersion(), options);
    },
    groupPlacementCandidateFilter(systemId, entityId, transform, context, moving, snappingDisabled) {
        return foxholePlacementCandidateFilter(systemId, entityId, transform, context, readFoxholePreviewAssetsVersion(),
            { endpoint: false, snappingDisabled, moving });
    },
    groupTranslationInvariant: context => canReuseFoxholeGroupTranslation(context, readFoxholePreviewAssetsVersion()),
    inspectorSpatialCandidateProjection(finalizerId, systemId) {
        if (finalizerId === 'align-to-foundation' && systemId === 'transforms.align-to-foundation') return foundationCandidateProjection;
    },
    transformSettings(readSetting) {
        if (readSetting('foxhole.map.enabled') !== true) return {};
        const regions = String(readSetting('foxhole.map.regionKeys') ?? '').split(',').map(key => key.trim());
        return Object.fromEntries([...new Set(regions.map(regionIdForKey))].filter(id => /^[a-z0-9]+$/u.test(id))
            .slice(0, 64).map(id => [`foxhole.map.fixedRails.${id}`, true])); // SDK context setting limit.
    },
    modelLightHints: readFoxholeModelLightHints,
    legacyIconCatalogReference(entity) {
        const asset = entity.components.find(component => component.ownerId === OWNER_ID && component.componentId === 'asset'
            && component.version === 1 && component.definitionAvailable && component.data.catalogId === 'foxhole.icons');
        const assetId = asset?.data.assetId;
        if (typeof assetId !== 'string' || !assetId) return;
        return { catalogSourceId: `sdk.${OWNER_ID}__assets`, catalogAssetId: `asset.${assetId}` };
    },
    catalogIconAppearance(entity) {
        const asset = entity.components.find(component => component.ownerId === OWNER_ID && component.componentId === 'asset'
            && component.definitionAvailable && component.data.catalogId === 'foxhole.icons');
        if (!asset) return;
        const appearance = entity.components.find(component => component.ownerId === OWNER_ID
            && component.componentId === 'appearance' && component.definitionAvailable)?.data;
        const blueprint = appearance?.blueprint === true && appearance.destroyed !== true && appearance.packaged !== true;
        const brightness = foxholePlanarBrightness(appearance?.brightness, blueprint);
        if (blueprint || brightness.brightness !== undefined) {
            return { ...(blueprint ? { tint: 0x335cff } : {}), ...brightness };
        }
    },
    spatialPresentation(readSetting) {
        const faction = normalizeFoxholeSceneFaction(readSetting(FOXHOLE_SCENE_FACTION_SETTING_ID));
        return {
            modelLights: readSetting('foxhole.structure.modelLights') === true,
            poweredSpotlights: readSetting('foxhole.ranges.nighttime') === true
                && readSetting('foxhole.ranges.poweredSpotlights') === true
                && readSetting('foxhole.structure.hideRoofs') !== true,
            flagAtlasRow: faction === 'asset-default' ? undefined : faction === 'warden' ? 1 : 0,
        };
    },
    catalog: {
        providerId: 'assets', legacySourceIds: ['foxhole.structures'],
        lookup: async (sourceId, assetId) => (await import('./sdk-catalog-compatibility.ts')).lookupFoxholeSdkCatalogReference(sourceId, assetId),
        createSnapshot: async (product, label, position) => (await import('./sdk-catalog-compatibility.ts')).createFoxholeSdkCatalogSnapshot(product, label, position),
    },
    productCapabilities(product) {
        const hasProductComponent = (value: typeof product, ownerId: string, componentId: string) => value.components.some(component => component.ownerId === ownerId && component.componentId === componentId);
    const recognizedFoxholeOwner = true;
    const foxholeGeometryComponent = recognizedFoxholeOwner
        ? product.components.find(component => (
            component.ownerId === OWNER_ID
            && ['tactical-line', 'connector', 'spline-connector', 'range', 'binocular-line', 'triangulation']
                .includes(component.componentId)
        ))?.componentId
        : undefined;
    if (foxholeGeometryComponent) {
        return [
            'move',
            'rotate',
            ...(['tactical-line', 'connector'].includes(foxholeGeometryComponent)
                ? ['geometry-resize' as const]
                : []),
            'geometry-reshape',
        ];
    }
    if (recognizedFoxholeOwner && hasProductComponent(product, OWNER_ID, 'asset')) {
        return ['move', 'rotate'];
    }
        return [];
    },
    spline: {
        componentId: 'spline-connector', version: 1,
        hasLocalPlacementPreview(data) {
            return typeof data.foxholeKey === 'string' && data.foxholeKey !== 'powerline'
                && !data.startAttachmentNodeId && !data.endAttachmentNodeId
                && !data.startFixedRailEnd && !data.endFixedRailEnd;
        },
        readHandlePolicy(data) {
            if (typeof data.foxholeKey !== 'string') return null;
            for (const field of ['maxRadius', 'maxBuffer', 'curveT', 'maxTargetAngleDeg', 'maxArcAngleDeg']) {
                if (data[field] !== undefined && (typeof data[field] !== 'number' || !Number.isFinite(data[field]))) return null;
            }
            return { maximumLength: data.maxBuffer as number | undefined, preferredChordRatio: 0.4, interpolation: data.curveT as number | undefined };
        },
    },
};
export function registerFoxholeSceneV2HostPolicy() {
    return registerNixieInternalSceneV2Adapter(foxholeSceneV2HostPolicy);
}
