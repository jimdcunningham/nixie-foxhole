import { readFixedRailEndpoint } from './fixed-region-rails.ts';
import { foxholeRailContactPorts, poseFoxholeRailBogies } from './rail-vehicle-snapping.ts';
import { foxholeRailCouplerHook } from './rail-coupler-hooks.ts';
import { parseNixieRenderPresentationV1 } from '@nixiejs/extension-sdk';
import { resolveFoxholeEntityStructureSockets } from './effective-structure-sockets.ts';
import { readFoxholeSceneV2CoreTransform } from './scene-v2-core-transforms.ts';
import { renderFoxholeContactShadows } from './scene-v2-contact-shadows.ts';
import { renderFoxholeHitboxOverlays } from './scene-v2-hitbox-overlays.ts';
import { renderFoxholeVehicleSeatOverlays } from './scene-v2-vehicle-seat-overlays.ts';
import { renderFoxholeSplineVolumeOverlays } from './scene-v2-spline-volume-overlays.ts';
import { renderFoxholeFoundationSupportOverlay } from './scene-v2-foundation-support-overlay.ts';
import { hasFoxholePlacedSplineFoundationSupport } from './surface-placement.ts';
import { renderFoxholeSpatialStructureVolumeOverlays, renderFoxholeStructureVolumeOverlays } from './scene-v2-structure-volume-overlays.ts';
import { renderFoxholeDebugSpotlightOverlays } from './scene-v2-spotlight-overlays.ts';
import { renderFoxholeModificationSlotOverlays } from './scene-v2-modification-overlays.ts';
import { foxholeConnectorGeometryHandles, foxholeConnectorGeometryWheel } from './connector-gesture-policy.ts';
import { normalizeFoxholeBuildSocketName } from './bunker-statistics-sockets.ts';
import { getFoxholeSceneV2ModelComponentData } from './scene-v2-models.ts';
import { foxholeModelWaterStencils } from './aquatic-placement.ts';
import { resolveFoxholeTrenchSelectionBounds } from './structure-selection-bounds.ts';
import { canFoxholeSocketConnectionOpenWalls } from './socket-wall-visibility.ts';
import trenchGeometry from './trench-geometry.json' with { type: 'json' };
import type { FoxholeModelLayerMetadata } from './model-layer-nodes.ts';
import { structuralModelClips, occupiedTrenchDirtNodes } from './scene-v2-structural-clips.ts';
import { structuralGroundCutouts } from './scene-v2-ground-cutouts.ts';
import { foxholeSceneV2ConnectorEndpoints, selectedFoxholeSplineTier, useFoxholeConnectorOverstretchPreview } from './scene-v2-connector-path.ts';
import { renderFoxholeSpatialConnector } from './scene-v2-spatial-connectors.ts';
import { renderPlanarTrench } from './scene-v2-planar-trench.ts';
import { isTrenchConnector, isTrenchConnectorViable } from './trench-connector.ts';
import { trenchEndRotationTarget } from './trench-end-rotation.ts';
import { readRailPathSocket } from './rail-path-sockets.ts';
import { resolveFoxholeSpatialSplineAttachments } from './scene-v2-spatial-attachments.ts';
import { createFoxholeSpatialProjection } from './scene-v2-spatial-transforms.ts';
import { connectorSlopeLimit, exceedsConnectorSlope } from './connector-slope.ts';
import { foxholeRailCouplerPlacementPorts } from './rail-coupler-placement.ts';
import { foxholeBlackBoltEffects, foxholeRailLinkages, foxholeRailRollingEffect, foxholeRailValveGear, foxholeRailVehicleBogies, foxholeRailWheelRoll } from './rail-vehicle-rigs.ts';
import { FOXHOLE_BOARD_UNITS_PER_METRE } from './scene-v2-footprints.ts';
import { findFoxholePowerlineObstructions } from './powerline-clearance.ts';
import {
    FOXHOLE_FOUNDATION_SUPPORT_SETTING_ID,
    FOXHOLE_PLACEMENT_WARNING_SETTING_ID,
    resolveFoxholeStructurePlacement,
} from './structure-placement.ts';
import { createFoxholeBarbedWireSplineGeometry, createFoxholeSandbagSplineGeometry } from './modification-spline.ts';
import { foxholeRailSelectionOutline, resolveFoxholeConnectorSelectionGeometry } from './connector-selection-geometry.ts';
import { renderFoxholeStructureRangeOverlays, renderFoxholeStructureFiringVolumes } from './scene-v2-structure-range-overlays.ts';
import { resolveFoxholeBunkerSpotlightLights, showFoxholeBunkerSpotlightGlow } from './bunker-spotlights.ts';
import { createFoxholeSpotlightBeamGraphics } from './spotlight-beam.ts';
import { renderFoxholeConnectorGuides } from './scene-v2-connector-guides.ts';
import { renderFoxholeConnectorSocketOverlays, renderFoxholeConnectorSpatialMarkers } from './scene-v2-connector-socket-overlays.ts';
import { renderFoxholeStructureSocketOverlays, renderFoxholeSpatialSocketMarkers, resolveFoxholeSocketDisplayKind, resolveOccupiedSockets } from './scene-v2-socket-overlays.ts';
import { parseNixieSpatialPlanV1, SPLINE_PATH_INVALID_TINT, type NixieSpatialPlanV1 } from '@nixiejs/extension-sdk/scene-v2';
import { FOXHOLE_SPATIAL_BLUEPRINT_COLOR, FOXHOLE_SPATIAL_BLUEPRINT_SPRITE_TINT, FOXHOLE_SPATIAL_INVALID_COLOR } from './scene-v2-tint.ts';
import { foxholePlanarBrightness, readFoxholeBrightness } from './scene-v2-brightness.ts';
import { foxholeBakedTint } from './scene-v2-tint.ts';
import type {
    NixieComponentEntitySnapshotV1,
    NixieComponentJsonObjectV1,
    NixieEntityRendererContextV1,
    NixieExtensionRenderNodeV1,
    NixieExtensionRenderPlanV1,
    NixieSpatialMarkerV1,
} from '@nixiejs/extension-sdk/scene-v2';
import { FOXHOLE_STRUCTURE_RENDER_LANES, FOXHOLE_MODIFICATION_TEXTURE_LAYER_LANES, foxholeRenderLane, resolveFoxholeStructureDirtRenderLane, resolveFoxholeStructurePrimaryRenderLane, resolveFoxholeAssetHeightLane, resolveFoxholeAssetComponentLane } from './render-lanes.ts';
import { compareFoxholeModificationRenderOrder, isFoxholeRoofModification, resolveFoxholeModificationTextureLayer } from './modification-render-order.ts';
import { filterFoxholeSameWallInfrastructureSelections } from './modification-wall-conflicts.ts';
import { createFoxholeStructureFloorMaskPoints, createFoxholeCornerWallMaskPoints,
    createFoxholeTrenchEmplacementMaskPolygons, isFoxholeTrenchEmplacementCodeName } from './structure-floor-mask.ts';
import { isFoxholeBunkerSocketUnbreachable, isFoxholeBreachIndicatorSocket } from './breach-indicators.ts';
import { isFoxholeEcsBunkerMember } from './bunker-statistics.ts';
import { buildFoxholeModelLightOverrides, shouldEnableFoxholePoweredModelLights } from './model-light-presentation.ts';
import {buildFoxholeModelTextureTransforms, FOXHOLE_SCENE_FACTION_SETTING_ID} from './model-texture-presentation.ts';
import foxholeSceneV2Assets, { productionOutputsByRecipeId, productionRecipesById, modelLightHintsByResourceId, flagAtlasesByResourceId } from '#foxhole-scene-v2-assets';
import { defaultFoxholeColor } from './default-color.ts';
import { resolveFoxholeRecipePowerDelta } from './production-statistics.ts';
import type {
    FoxholeSceneV2AssetMetadata,
    FoxholeSceneV2ModificationSlotMetadata,
    FoxholeSceneV2ModificationVariantMetadata,
    FoxholeSceneV2VisualMetadata,
} from './scene-v2-asset-metadata.ts';
import { isFoxholeDirtRenderLayer, isFoxholeFloorRenderLayer, orderFoxholeStructureRenderLayers, resolveFoxholeOccupiedSocketTags, resolveFoxholeStructureRenderLane,
    shouldCompositeFoxholeStructureBaseTexture, shouldShowFoxholeStructureRenderLayer } from './structure-render-layer-visibility.ts';
import {
    renderFoxholeSceneV2TacticalLine,
} from './scene-v2-tactical-lines.ts';
import {
    renderFoxholeSceneV2Connector,
} from './scene-v2-connectors.ts';
import {
    renderFoxholeSceneV2Range, resolveFoxholeRangeSelectionGeometry,
} from './scene-v2-ranges.ts';
import {
    renderFoxholeSceneV2BinocularLine,
} from './scene-v2-binocular-lines.ts';
import {
    renderFoxholeSceneV2Triangulation, resolveFoxholeTriangulationSelectionGeometry,
} from './scene-v2-triangulations.ts';
import {
    isFoxholeSplineConnectorInvalid,
    renderFoxholeConnectorOverstretch,
    renderFoxholeSceneV2SplineConnector,
} from './scene-v2-spline-connectors.ts';
import { FOXHOLE_POWER_POLE_LAMP, POWER_POLE_LAMP_STOPS, powerPoleLampFootprint, showFoxholePowerPoleLamp } from './power-pole-lamps.ts';
import { renderFoxholeSceneV2Cargo } from './scene-v2-cargo.ts';
import {
    resolveFoxholeSceneV2ConnectorAttachments,
    resolveFoxholeSceneV2SplineAttachments,
} from './scene-v2-attachments.ts';

type FoxholeSceneV2TacticalLineData = Parameters<typeof renderFoxholeSceneV2TacticalLine>[0];
type FoxholeSceneV2ConnectorData = Parameters<typeof renderFoxholeSceneV2Connector>[0];
type FoxholeSceneV2RangeData = Parameters<typeof renderFoxholeSceneV2Range>[0];
type FoxholeSceneV2BinocularLineData = Parameters<typeof renderFoxholeSceneV2BinocularLine>[0];
type FoxholeSceneV2TriangulationData = Parameters<typeof renderFoxholeSceneV2Triangulation>[0];
type FoxholeSceneV2SplineConnectorData = Parameters<typeof renderFoxholeSceneV2SplineConnector>[0];

export const FOXHOLE_SCENE_V2_ENTITY_RENDERER_SYSTEM_ID = 'render.entity';

const supportsModelTint = (() => {
    try {
        const plan = parseNixieSpatialPlanV1({
            contractVersion: 1, supplementModel: true, nodes: [], modelTint: 0,
        });
        return 'modelTint' in plan && plan.modelTint === 0;
    } catch {
        return false;
    }
})();

const supportsModelTintMode = (() => {
    try {
        const plan = parseNixieSpatialPlanV1({
            contractVersion: 1, nodes: [], modelTint: 0, modelTintMode: 'surface-color',
        });
        return 'modelTintMode' in plan && plan.modelTintMode === 'surface-color';
    } catch {
        return false;
    }
})();

const supportsModelBrightness = (() => {
    try {
        const plan = parseNixieSpatialPlanV1({ contractVersion: 1, nodes: [], modelBrightness: 0 });
        return 'modelBrightness' in plan && plan.modelBrightness === 0;
    } catch {
        return false;
    }
})();

// These upgrades place their defining geometry under the roof.
const interiorBunkerUpgrade = /^(?:engineroom|ammoroom|fortflame|fortfirepit|medicalroom|fortartilleryshelter)t[123]$/i;

const assetMetadataById = foxholeSceneV2Assets as Record<string, FoxholeSceneV2AssetMetadata>;
const previouslyPlanarReferences = new Set([
    'crate', 'excavation', 'flamebackpackammo', 'oilfield', 'prototypekit', 'reservepower', 'shippable',
]);
const itemAssetIdByCodeName = new Map(Object.entries(assetMetadataById).flatMap(([assetId, metadata]) => (
    metadata.codeName ? [[metadata.codeName.toLocaleLowerCase(), assetId] as const] : []
)));
const stockpileAssetIdsByCodeName = new Map(Object.entries(assetMetadataById).flatMap(([id, asset]) => asset.codeName
    ? [[`${asset.isItem ? 'Items' : asset.isVehicle ? 'Vehicles' : 'Structures'}:${asset.codeName.toLowerCase()}`, id] as const] : []));

interface ResolvedFoxholeSceneV2Modification {
    slotId: string;
    variantId: string;
    slot: FoxholeSceneV2ModificationSlotMetadata;
    variant: FoxholeSceneV2ModificationVariantMetadata;
}

interface FoxholeSceneV2Appearance {
    faction?: 'c' | 'w';
    colorHex?: string;
    destroyed: boolean;
    packaged: boolean;
    blueprint: boolean;
    tint?: number;
    brightness?: number;
    anchorX?: number;
    anchorY?: number;
}

function readFoxholeSceneV2Appearance(
    entity: NixieComponentEntitySnapshotV1,
): FoxholeSceneV2Appearance {
    const appearance = entity.components.find(component => (
        component.ownerId === 'nixie.foxhole-planner'
        && component.componentId === 'appearance'
        && component.definitionAvailable
    ))?.data;
    const faction = appearance?.faction === 'c' || appearance?.faction === 'w'
        ? appearance.faction
        : undefined;
    const colorHexValue = typeof appearance?.colorHex === 'string'
        ? appearance.colorHex.trim().replace(/^#/u, '').toLowerCase()
        : '';
    const colorHex = /^[a-f0-9]{6}$/u.test(colorHexValue) ? colorHexValue : undefined;
    const number = (value: unknown, minimum: number, maximum: number): number | undefined => (
        typeof value === 'number' && Number.isFinite(value) && value >= minimum && value <= maximum
            ? value
            : undefined
    );
    return {
        ...(faction ? { faction } : {}),
        ...(colorHex ? { colorHex } : {}),
        destroyed: appearance?.destroyed === true,
        packaged: appearance?.packaged === true,
        blueprint: appearance?.blueprint === true && appearance?.destroyed !== true && appearance?.packaged !== true,
        ...(number(appearance?.tint, 0, 0xFFFFFF) === undefined ? {} : { tint: number(appearance?.tint, 0, 0xFFFFFF) }),
        ...(number(appearance?.brightness, 0, 4) === undefined ? {} : { brightness: number(appearance?.brightness, 0, 4) }),
        ...(number(appearance?.anchorX, -10, 10) === undefined ? {} : { anchorX: number(appearance?.anchorX, -10, 10) }),
        ...(number(appearance?.anchorY, -10, 10) === undefined ? {} : { anchorY: number(appearance?.anchorY, -10, 10) }),
    };
}

function baseFoxholeSceneV2Visual(
    assetId: string,
    metadata: FoxholeSceneV2AssetMetadata,
): FoxholeSceneV2VisualMetadata {
    return {
        resourceId: `foxhole.asset.${assetId}`,
        width: metadata.width,
        height: metadata.height,
        anchorX: 0.5,
        anchorY: 0.5,
        offsetX: metadata.x,
        offsetY: metadata.y,
    };
}

function resolveFoxholeSceneV2Visual(
    assetId: string,
    metadata: FoxholeSceneV2AssetMetadata,
    appearance: FoxholeSceneV2Appearance,
): FoxholeSceneV2VisualMetadata {
    // The base images for these containers can be inventory icons.
    const base = metadata.colorVariants[defaultFoxholeColor(assetId, metadata) ?? ''] ?? baseFoxholeSceneV2Visual(assetId, metadata);
    if (appearance.packaged) {
        return metadata.packaged?.structure
            ?? (appearance.colorHex ? metadata.colorVariants[appearance.colorHex] : undefined)
            ?? (appearance.faction ? metadata.factionVariants[appearance.faction] : undefined)
            ?? base;
    }
    if (appearance.destroyed) {
        return metadata.destroyed ?? base;
    }
    return (appearance.colorHex ? metadata.colorVariants[appearance.colorHex] : undefined)
        ?? (appearance.faction ? metadata.factionVariants[appearance.faction] : undefined)
        ?? base;
}

function applyFoxholeSceneV2Appearance(
    nodes: NixieExtensionRenderNodeV1[],
    appearance: FoxholeSceneV2Appearance,
    invalidPlacement = false,
): NixieExtensionRenderNodeV1[] {
    const tint = invalidPlacement ? SPLINE_PATH_INVALID_TINT
        : appearance.blueprint ? 0x335CFF : foxholeBakedTint(appearance.tint);
    const brightness = foxholePlanarBrightness(appearance.brightness, appearance.blueprint);
    if (tint === undefined && brightness.brightness === undefined) return nodes;
    const style = (node: NixieExtensionRenderNodeV1): NixieExtensionRenderNodeV1 => {
        if (node.id.endsWith('-contact-shadow')) return node;
        if (node.kind === 'group') {
            return { ...node, children: node.children.map(style) };
        }
        if (node.kind !== 'sprite' && node.kind !== 'mesh') return node;
        return { ...node, ...(tint === undefined ? {} : { tint }), ...brightness };
    };
    return nodes.map(style);
}

function selectedFoxholeSceneV2Modifications(
    entity: NixieComponentEntitySnapshotV1,
    assetMetadata: FoxholeSceneV2AssetMetadata,
): ResolvedFoxholeSceneV2Modification[] {
    const modification = entity.components.find(component => (
        component.ownerId === 'nixie.foxhole-planner'
        && component.componentId === 'modification'
        && component.definitionAvailable
    ));
    const selections = modification?.data.selections;
    if (!Array.isArray(selections)) {
        return [];
    }
    const validSelections = selections.flatMap(selection => {
        if (!selection || typeof selection !== 'object' || Array.isArray(selection)) {
            return [];
        }
        const slotId = typeof selection.slotId === 'string' ? selection.slotId : '';
        const variantId = typeof selection.variantId === 'string' ? selection.variantId : '';
        const slot = assetMetadata.modifications[slotId];
        const variant = slot?.variants[variantId];
        return slot && variant ? [{ slotId, variantId, slot, variant }] : [];
    });
    return filterFoxholeSameWallInfrastructureSelections(assetMetadata.modifications, validSelections);
}

export function resolveFoxholeSceneV2HitboxFrame(entity: NixieComponentEntitySnapshotV1, assetId: string,
    asset: FoxholeSceneV2AssetMetadata) {
    const appearance = readFoxholeSceneV2Appearance(entity);
    const visual = resolveFoxholeSceneV2Visual(assetId, asset, appearance);
    const replacement = !appearance.destroyed && !appearance.packaged
        ? selectedFoxholeSceneV2Modifications(entity, asset).find(entry => entry.variant.isUpgrade)?.variant
        : undefined;
    return {
        width: Math.max(1, replacement?.width ?? visual.width ?? asset.width),
        height: Math.max(1, replacement?.height ?? visual.height ?? asset.height),
        anchorX: appearance.anchorX ?? 0.5,
        anchorY: appearance.anchorY ?? 0.5,
    };
}

function renderFoxholeSceneV2Asset(
    entity: NixieComponentEntitySnapshotV1,
    assetId: string,
    assetMetadata: FoxholeSceneV2AssetMetadata,
    settings: Record<string, boolean> = {},
    { occupiedTags, dirtTags }: ReturnType<typeof resolveStructureOccupiedTags>,
    railPose?: ReturnType<typeof poseFoxholeRailBogies>,
    spatial = false,
): NixieExtensionRenderNodeV1[] {
    const appearance = readFoxholeSceneV2Appearance(entity);
    const modifications = selectedFoxholeSceneV2Modifications(entity, assetMetadata);
    const operational = !appearance.destroyed && !appearance.packaged;
    const replacement = operational
        ? modifications.find(entry => entry.variant.isUpgrade)?.variant
        : undefined;
    const visual = resolveFoxholeSceneV2Visual(assetId, assetMetadata, appearance);
    const layers = orderFoxholeStructureRenderLayers(Object.entries(assetMetadata.renderLayers)
        .filter(([id]) => !planarRailPartIds.has(id)).map(([id, layer]) => ({ id, ...layer })), assetMetadata.codeName);
    const useLayers = operational && !replacement && layers.length > 0 && settings['foxhole.structure.useStaticRender'] !== true;
    const layerOptions = { profileType: assetMetadata.profileType, useStructureRenderLayers: useLayers };
    const orderSelection = (entry: ResolvedFoxholeSceneV2Modification) => ({ slot: { ...entry.slot, id: entry.slot.id ?? '', name: entry.slot.name ?? '' }, variant: { id: entry.variant.id ?? '' } });
    const base: NixieExtensionRenderNodeV1 = {
        id: 'building-texture',
        kind: 'sprite',
        ...foxholeRenderLane(resolveFoxholeAssetHeightLane(replacement?.id)
            ?? resolveFoxholeStructurePrimaryRenderLane(assetId, assetMetadata.isRailVehicle, assetMetadata.isVehicle)),
        resourceId: replacement?.resourceId ?? visual.resourceId,
        anchorX: appearance.anchorX ?? replacement?.anchorX ?? visual.anchorX,
        anchorY: appearance.anchorY ?? replacement?.anchorY ?? visual.anchorY,
        x: replacement?.offsetX ?? visual.offsetX,
        y: replacement?.offsetY ?? visual.offsetY,
        width: replacement?.width ?? visual.width,
        height: replacement?.height ?? visual.height,
    };
    const overlays = modifications
        .filter(entry => operational && !entry.variant.isUpgrade)
        .filter(entry => settings['foxhole.structure.hideRoofs'] !== true || !isFoxholeRoofModification(entry.variant))
        .sort((a, b) => compareFoxholeModificationRenderOrder(orderSelection(a), orderSelection(b), layerOptions))
        .map((entry, index): NixieExtensionRenderNodeV1 => {
            const cosine = Math.cos(entry.slot.rotation);
            const sine = Math.sin(entry.slot.rotation);
            if ((entry.variant.id === 'barbedwire' || entry.variant.id === 'sandbags') && entry.slot.splineEnd) {
                const panel = entry.variant;
                const geometry = entry.variant.id === 'sandbags'
                    ? createFoxholeSandbagSplineGeometry(entry.slot, entry.slot.splineEnd, panel)
                    : createFoxholeBarbedWireSplineGeometry(entry.slot, entry.slot.splineEnd, entry.slot.rotation, panel);
                return { id: `modification-${index + 1}`, kind: 'mesh', resourceId: panel.resourceId,
                    ...foxholeRenderLane(FOXHOLE_MODIFICATION_TEXTURE_LAYER_LANES[resolveFoxholeModificationTextureLayer(entry.slot, { id: entry.variant.id }, layerOptions)]),
                    ...geometry };
            }
            return {
                id: `modification-${index + 1}`,
                kind: 'sprite',
                ...foxholeRenderLane(FOXHOLE_MODIFICATION_TEXTURE_LAYER_LANES[resolveFoxholeModificationTextureLayer(entry.slot, { id: entry.variant.id ?? '' }, layerOptions)]),
                resourceId: entry.variant.resourceId,
                anchorX: entry.variant.anchorX,
                anchorY: entry.variant.anchorY,
                x: entry.slot.x + entry.variant.offsetX * cosine - entry.variant.offsetY * sine,
                y: entry.slot.y + entry.variant.offsetX * sine + entry.variant.offsetY * cosine,
                rotation: entry.slot.rotation,
                width: entry.variant.width,
                height: entry.variant.height,
            };
        });
    const pallet = appearance.packaged && assetMetadata.packaged?.pallet
        ? [{
            id: 'packaged-pallet',
            kind: 'sprite' as const,
            ...foxholeRenderLane(FOXHOLE_STRUCTURE_RENDER_LANES.floor),
            resourceId: assetMetadata.packaged.pallet.resourceId,
            anchorX: assetMetadata.packaged.pallet.anchorX,
            anchorY: assetMetadata.packaged.pallet.anchorY,
            x: assetMetadata.packaged.pallet.offsetX,
            y: assetMetadata.packaged.pallet.offsetY,
            rotation: assetMetadata.packaged.pallet.rotation,
            width: assetMetadata.packaged.pallet.width,
            height: assetMetadata.packaged.pallet.height,
        }]
        : [];
    const layerNodes = useLayers
        ? layers
            .filter(layer => shouldShowFoxholeStructureRenderLayer(layer, isFoxholeDirtRenderLayer(layer) ? dirtTags : occupiedTags, { spatial, structureCodeName: assetMetadata.codeName,
                hideRoofs: settings['foxhole.structure.hideRoofs'], hideFloors: settings['foxhole.structure.hideFloors'],
                hideWalls: settings['foxhole.structure.hideWalls'], hideDirt: settings['foxhole.structure.hideDirt'], hideCorners: settings['foxhole.structure.hideCorners'] }))
            .flatMap((layer): NixieExtensionRenderNodeV1[] => {
                const outline = isFoxholeFloorRenderLayer(layer, assetMetadata.codeName)
                    ? createFoxholeStructureFloorMaskPoints(assetMetadata.codeName, layer, 160, occupiedTags)
                    : createFoxholeCornerWallMaskPoints(assetMetadata.codeName, layer, 160, occupiedTags);
                const emplacement = isFoxholeTrenchEmplacementCodeName(assetMetadata.codeName);
                const polygons = emplacement
                    ? createFoxholeTrenchEmplacementMaskPolygons(assetMetadata.codeName, layer, 160,
                        isFoxholeFloorRenderLayer(layer, assetMetadata.codeName) ? 'floor' : 'walls', occupiedTags)
                    : outline.length ? [outline] : [];
                if (polygons.length > 0) {
                    const positions: number[] = [], uvs: number[] = [], indices: number[] = [];
                    for (const polygon of polygons) {
                        const center = { x: polygon.reduce((sum, point) => sum + point.x, 0) / polygon.length,
                            y: polygon.reduce((sum, point) => sum + point.y, 0) / polygon.length };
                        const points = [center, ...polygon];
                        const offset = positions.length / 2;
                        positions.push(...points.flatMap(point => [point.x, point.y]));
                        uvs.push(...points.flatMap(point => [(point.x - layer.offsetX) / layer.width + 0.5, (point.y - layer.offsetY) / layer.height + 0.5]));
                        indices.push(...Array.from({ length: polygon.length }, (_, index) => [offset, offset + index + 1,
                            offset + (index + 1) % polygon.length + 1]).flat());
                    }
                    const lane = resolveFoxholeStructureRenderLane(layer, assetMetadata.codeName);
                    return [{ id: `structure-layer-${layer.id}`, kind: 'mesh', ...foxholeRenderLane(lane === 'floor' ? FOXHOLE_STRUCTURE_RENDER_LANES.floor : lane === 'corners' ? FOXHOLE_STRUCTURE_RENDER_LANES.corners : FOXHOLE_STRUCTURE_RENDER_LANES.base), resourceId: layer.resourceId,
                        positions, uvs, indices }];
                }
                if (emplacement) {
                    return [];
                }
                return [{ id: `structure-layer-${layer.id}`, kind: 'sprite',
                    ...(resolveFoxholeStructureRenderLane(layer, assetMetadata.codeName) === 'dirt'
                        ? foxholeRenderLane(resolveFoxholeStructureDirtRenderLane(assetMetadata.codeName))
                        : foxholeRenderLane(FOXHOLE_STRUCTURE_RENDER_LANES[resolveFoxholeStructureRenderLane(layer, assetMetadata.codeName) === 'walls' ? 'base' : resolveFoxholeStructureRenderLane(layer, assetMetadata.codeName) as 'floor' | 'dirt' | 'roof' | 'corners' | 'spotlight'])), resourceId: layer.resourceId,
                    anchorX: 0.5, anchorY: 0.5, x: layer.offsetX, y: layer.offsetY, scaleX: 0.5, scaleY: 0.5 }];
            })
        : [];
    const lamp = assetMetadata.renderLayers.topmesh;
    const lights = !replacement && showFoxholeBunkerSpotlightGlow(assetMetadata.codeName, id => settings[id], appearance)
        ? resolveFoxholeBunkerSpotlightLights(assetMetadata.spotlights, lamp) : [];
    const glow: NixieExtensionRenderNodeV1[] = lights.length
        ? [{ id: 'bunker-spotlight-glow', kind: 'group', ...foxholeRenderLane(FOXHOLE_STRUCTURE_RENDER_LANES.spotlight),
            presentation: { contractVersion: 1, excludeFromBounds: true },
            children: lights.map((light, index) => ({ id: `bunker-light-${index}`, kind: 'group',
                x: light.x, y: light.y, rotation: light.rotation,
                children: createFoxholeSpotlightBeamGraphics(light.beam).map(node => ({ ...node, id: `${node.id}-${index}` })),
            })) }]
        : [];
    const poleLamp: NixieExtensionRenderNodeV1[] = showFoxholePowerPoleLamp(assetMetadata.codeName,
        modifications.map(entry => entry.variant.id ?? ''), id => settings[id], appearance)
        ? [{ id: 'power-pole-lamp-glow', kind: 'graphics', ...foxholeRenderLane(FOXHOLE_STRUCTURE_RENDER_LANES.floorDetail),
            x: FOXHOLE_POWER_POLE_LAMP.x, y: FOXHOLE_POWER_POLE_LAMP.y,
            presentation: { contractVersion: 1, excludeFromBounds: true },
            commands: [{ op: 'polygon', close: true, points: powerPoleLampFootprint() },
                { op: 'fill-radial-gradient', center: { x: 0, y: 0 }, outerRadius: FOXHOLE_POWER_POLE_LAMP.radius,
                    colorStops: POWER_POLE_LAMP_STOPS }],
        }] : [];
    const bodyLayers = layerNodes.map(node => {
        const componentLane = Object.values(FOXHOLE_STRUCTURE_RENDER_LANES).find(lane => lane.laneId === node.laneId)
            ?? { laneId: node.laneId ?? 'default', laneOrder: node.laneOrder ?? 0, label: '' };
        return { ...node, ...foxholeRenderLane(resolveFoxholeAssetComponentLane(assetId, componentLane, node.id, assetMetadata.isBunker)) };
    });
    const railParts = operational && !replacement && settings['foxhole.structure.useStaticRender'] !== true
        ? renderFoxholePlanarRailParts(assetId, assetMetadata, railPose, settings['nixie.scene.planarModelMotion'] === true) : null;
    if (railParts) {
        const shadows = renderFoxholeContactShadows([base], assetMetadata.contactShadows).filter(node => node !== base);
        return [...shadows, ...poleLamp, ...railParts, ...overlays, ...glow];
    }
    return renderFoxholeContactShadows([...poleLamp, ...(useLayers && !shouldCompositeFoxholeStructureBaseTexture(layers) ? [] : [base]), ...pallet, ...bodyLayers, ...overlays, ...glow], assetMetadata.contactShadows);
}

const planarRailPartIds = new Set(['rail-body', 'rail-bogie-front', 'rail-bogie-rear']);
const planarModelMotionSupported = (() => {
    try {
        // The SDK validates output inside the extension before it reaches Studio.
        parseNixieRenderPresentationV1({ contractVersion: 1,
            simulationModelNode: { nodeName: 'rail-bogie-front', unitsPerMetre: 32, restX: 0, restY: 0 } });
        return true;
    } catch {
        return false;
    }
})();

function renderFoxholePlanarRailParts(
    assetId: string,
    metadata: FoxholeSceneV2AssetMetadata,
    pose: ReturnType<typeof poseFoxholeRailBogies>,
    animateBogies: boolean,
): NixieExtensionRenderNodeV1[] | null {
    if (assetId !== 'trainlrartillery' && assetId !== 'trainhospital') {
        return null;
    }
    const parts = [...foxholeRailVehicleBogies[assetId]!, { nodeName: 'rail-body', pivot: 0 }];
    if (parts.some(part => !metadata.renderLayers[part.nodeName])) {
        return null;
    }
    const bodyLane = foxholeRenderLane(resolveFoxholeAssetHeightLane(assetId)
        ?? resolveFoxholeStructurePrimaryRenderLane(assetId, metadata.isRailVehicle, metadata.isVehicle));
    const bogieLane = foxholeRenderLane(FOXHOLE_STRUCTURE_RENDER_LANES.railBogie);
    const units = FOXHOLE_BOARD_UNITS_PER_METRE;
    return parts.map(({ nodeName, pivot }) => {
        const isBogie = nodeName !== 'rail-body';
        const lane = isBogie ? bogieLane : bodyLane;
        const layer = metadata.renderLayers[nodeName]!;
        const transform = pose?.find(node => node.nodeName === nodeName);
        const rotation = transform ? -transform.rotation[1] : 0;
        const pivotX = pivot * units;
        const x = layer.offsetX - pivotX;
        const y = layer.offsetY;
        const posedX = pivotX + (transform?.translation[0] ?? 0) * units;
        const posedY = (transform?.translation[2] ?? 0) * units;
        const sprite = { kind: 'sprite' as const, resourceId: layer.resourceId, anchorX: .5, anchorY: .5, width: layer.width, height: layer.height };
        if (animateBogies && planarModelMotionSupported && isBogie) {
            const presentation = { contractVersion: 1 as const,
                simulationModelNode: { nodeName, unitsPerMetre: units, restX: pivotX, restY: 0 } };
            return { ...lane, id: nodeName, kind: 'group', x: posedX, y: posedY, rotation, presentation,
                children: [{ ...sprite, id: nodeName + '-texture', x, y }] };
        }
        return { ...lane, ...sprite, id: nodeName, rotation,
            x: posedX + x * Math.cos(rotation) - y * Math.sin(rotation),
            y: posedY + x * Math.sin(rotation) + y * Math.cos(rotation) };
    });
}

function resolveBreachIndicators(entity: NixieComponentEntitySnapshotV1, metadata: FoxholeSceneV2AssetMetadata,
    context: NixieEntityRendererContextV1): NixieSpatialMarkerV1[] {
    const appearance = readFoxholeSceneV2Appearance(entity);
    if (context.settings?.['foxhole.structure.breachIndicators'] !== true || appearance.destroyed || appearance.packaged) {
        return [];
    }
    const attachments = entity.components.find(component => component.ownerId === 'nixie.foxhole-planner'
        && component.componentId === 'socket-attachments' && component.definitionAvailable)?.data.attachments;
    const socketKey = (name: unknown) => normalizeFoxholeBuildSocketName(name).toLowerCase();
    const rows = Array.isArray(attachments) ? attachments.filter((entry): entry is NixieComponentJsonObjectV1 => entry !== null && typeof entry === 'object' && !Array.isArray(entry)) : [];
    return metadata.buildSockets.filter(socket => isFoxholeBreachIndicatorSocket(metadata, socket)).map((socket, index) => {
        const attachment = rows.find(entry => (entry.localSocketName ?? entry.socketName) === socket.name)
            ?? rows.find(entry => socketKey(entry.localSocketName ?? entry.socketName) === socketKey(socket.name));
        const neighbor = attachment ? context.entities.find(candidate => candidate.entityId === attachment.targetEntityId) : undefined;
        const neighborAssetId = neighbor?.components.find(component => component.ownerId === 'nixie.foxhole-planner'
            && component.componentId === 'asset' && component.definitionAvailable)?.data.assetId;
        const neighborMetadata = typeof neighborAssetId === 'string' ? assetMetadataById[neighborAssetId] : undefined;
        const targetSocket = socketKey(attachment?.targetSocketName);
        // A bunker upgrade can seal an adjacent wall even when it has no breach faces of its own.
        const bunkerUpgradeSocket = neighborMetadata?.isUpgrade === true && neighborMetadata.isBunker === true
            && neighborMetadata.bunker && isFoxholeEcsBunkerMember(neighborMetadata.codeName, neighborMetadata.bunker)
            && neighborMetadata.buildSockets.some(candidate => socketKey(candidate.name) === targetSocket
                && candidate.integrityBonus !== false && candidate.socketTags?.some(tag => tag.category === 4 && (BigInt(tag.mask) & ~8n) !== 0n));
        const neighborAppearance = neighbor ? readFoxholeSceneV2Appearance(neighbor) : undefined;
        const sealed = Boolean(attachment) && isFoxholeBunkerSocketUnbreachable({
            selfBreachable: metadata.breachable === true, selfStructuralGarrison: metadata.structuralGarrison === true,
            selfExposed: metadata.codeName.toLowerCase() === 'fortbuildsite',
            neighborBreachable: neighborMetadata?.breachable === true || bunkerUpgradeSocket === true,
            neighborStructuralGarrison: neighborMetadata?.structuralGarrison === true,
            neighborExposed: neighborMetadata?.codeName.toLowerCase() === 'fortbuildsite' || neighborMetadata?.isDestroyed === true
                || neighborMetadata?.isBreached === true || neighborAppearance?.destroyed === true || neighborAppearance?.packaged === true,
            connectionCount: 1,
        });
        return {
            id: `breach-${index}`,
            point: [socket.x, socket.y, socket.z ?? 0],
            color: sealed ? 0x53D769 : 0xFF4D4D,
        };
    });
}

function renderPlanarBreachIndicator(marker: NixieSpatialMarkerV1): NixieExtensionRenderNodeV1 {
    return {
        id: marker.id, kind: 'graphics', laneId: 'nixie:scene:overlay', laneOrder: FOXHOLE_STRUCTURE_RENDER_LANES.hitboxDebug.laneOrder,
        presentation: { contractVersion: 1, excludeFromBounds: true },
        x: marker.point[0], y: marker.point[1],
        commands: [
            { op: 'rect', x: -6, y: -6, width: 12, height: 12 },
            { op: 'fill', color: marker.color, alpha: 0.95 },
            { op: 'stroke', color: 0x081018, alpha: 0.95, width: 2 },
        ],
    };
}

export function resolveFoxholeSceneV2StructureSelectionGeometry(entity: NixieComponentEntitySnapshotV1, assetMetadata: FoxholeSceneV2AssetMetadata) {
    const appearance = readFoxholeSceneV2Appearance(entity);
    const modifications = !appearance.destroyed && !appearance.packaged ? selectedFoxholeSceneV2Modifications(entity, assetMetadata) : [];
    const replacement = !appearance.destroyed && !appearance.packaged ? modifications.find(entry => entry.variant.isUpgrade)?.variant : undefined;
    const pallet = appearance.packaged ? assetMetadata.packaged?.pallet : undefined;
    const alternative = appearance.packaged ? assetMetadata.selectionPackaged : appearance.destroyed ? assetMetadata.selectionDestroyed : undefined;
    const visual = pallet ?? replacement ?? alternative ?? { width: assetMetadata.width, height: assetMetadata.height,
        offsetX: assetMetadata.x, offsetY: assetMetadata.y, anchorX: 0.5, anchorY: 0.5 };
    const polygons = pallet
        ? []
        : modifications.find(entry => entry.variant.selectionPolygons?.length)?.variant.selectionPolygons
            ?? (appearance.destroyed ? assetMetadata.selectionDestroyed?.selectionPolygons : undefined) ?? assetMetadata.selectionPolygons ?? [];
    const shapes = polygons.filter(polygon => polygon.shape.length >= 6 && polygon.shape.length % 2 === 0 && polygon.shape.every(Number.isFinite));
    const points = shapes.length
        ? shapes.flatMap(polygon => Array.from({ length: polygon.shape.length / 2 }, (_, index) => ({
            x: polygon.shape[index * 2]! * 32, y: polygon.shape[index * 2 + 1]! * 32,
        })))
        : (() => {
            const centerX = visual.offsetX + visual.width * (0.5 - (pallet ? pallet.anchorX : appearance.anchorX ?? 0.5));
            const centerY = visual.offsetY + visual.height * (0.5 - (pallet ? pallet.anchorY : appearance.anchorY ?? 0.5));
            const x = -visual.width / 2;
            const y = -visual.height / 2;
            const angle = pallet?.rotation ?? 0;
            const cos = Math.cos(angle);
            const sin = Math.sin(angle);
            return [[x, y], [x + visual.width, y], [x + visual.width, y + visual.height], [x, y + visual.height]].map(([px, py]) => ({
                x: centerX + px! * cos - py! * sin, y: centerY + px! * sin + py! * cos,
            }));
        })();
    const spriteBounds = { minX: Math.min(...points.map(point => point.x)), minY: Math.min(...points.map(point => point.y)),
        maxX: Math.max(...points.map(point => point.x)), maxY: Math.max(...points.map(point => point.y)) };
    const trenchBounds = !shapes.length && !appearance.destroyed && !appearance.packaged && !replacement && /^trencht[12]$/i.test(assetMetadata.codeName)
        ? resolveFoxholeTrenchSelectionBounds(spriteBounds, Object.values(assetMetadata.renderLayers)) : null;
    const powerPorts = new Map<string, { id: string; local: { x: number; y: number; z?: number; }; }>();
    if (!appearance.destroyed && !appearance.packaged && !assetMetadata.isDestroyed) {
        const attachments = entity.components.find(component => component.ownerId === 'nixie.foxhole-planner'
            && component.componentId === 'socket-attachments' && component.definitionAvailable)?.data.attachments;
        const occupied = resolveOccupiedSockets(assetMetadata, modifications.map(entry => entry.variant), attachments);
        for (const socket of resolveFoxholeEntityStructureSockets(entity, assetMetadata)) {
            const id = socket.name.toLowerCase();
            if (!occupied.has(socket.name) && /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/.test(id) && id.length <= 128
                && resolveFoxholeSocketDisplayKind({ ...socket, socketTags: socket.socketTags ?? [] }) === 'power') {
                powerPorts.set(id, { id, local: { x: socket.x, y: socket.y, ...(socket.z === undefined ? {} : { z: socket.z }) } });
            }
        }
    }
    return { contractVersion: 1 as const, localBounds: trenchBounds ?? spriteBounds, transformOrigin: { x: 0, y: 0 }, showTransformGizmo: true,
        ...(powerPorts.size ? { connectionPorts: { toolId: 'powerline', quickStart: true, points: [...powerPorts.values()].slice(0, 32) } } : {}) };
}

const solidAssetColors = new Map<string, number>([
    ['facility', 0xc79a70],
    ['power', 0xd7ae65],
    ['mining', 0xb68a71],
    ['liquids', 0x719da8],
    ['trains', 0x99849f],
    ['utility', 0x839997],
    ['defense', 0xa99c82],
    ['fortifications', 0x9b826a],
    ['garrisons', 0x9ba68e],
    ['bunker', 0x9ba68e],
    ['foundation', 0xa99372],
]);

function foxholeSolidColor(asset: FoxholeSceneV2AssetMetadata): number {
    if (asset.foundationBuildSurfaces?.length) return 0xa99372;
    if (asset.isBunker) return 0x9ba68e;
    if (asset.isRailVehicle) return 0x99849f;
    if (/rail(?:way)?track/i.test(asset.codeName)) return 0x525c64;
    if (asset.isVehicle) return asset.faction === 'w' ? 0x8299b4 : asset.faction === 'c' ? 0x859d74 : 0x9da7ae;
    return solidAssetColors.get(asset.category) ?? (asset.isFacility ? 0xc79a70 : 0xb9a996);
}

export function renderFoxholeSceneV2Entity(
    entity: NixieComponentEntitySnapshotV1,
    context: NixieEntityRendererContextV1 = { contractVersion: 1, entities: [entity] },
): NixieExtensionRenderPlanV1 {
    const asset = entity.components.find(component => component.ownerId === 'nixie.foxhole-planner'
        && component.componentId === 'asset' && component.definitionAvailable);
    const spline = entity.components.find(component => component.ownerId === 'nixie.foxhole-planner'
        && component.componentId === 'spline-connector' && component.definitionAvailable);
    const metadata = assetMetadataById[String(asset?.data.assetId ?? spline?.data.foxholeKey ?? '')];
    const previewInterior = context.settings?.['nixie.scene.inspectorPreview'] === true && metadata
        && (interiorBunkerUpgrade.test(metadata.codeName)
            || selectedFoxholeSceneV2Modifications(entity, metadata).some(({ slot, variant }) =>
                !variant.isUpgrade && (variant.id === 'interiorfiringport'
                    || resolveFoxholeModificationTextureLayer(slot, { id: variant.id ?? '' },
                        { profileType: metadata.profileType }) === 'base')));
    const hoverEnabled = !previewInterior && context.settings?.['foxhole.structure.hideRoofsOnHover'] === true
        && context.settings?.['foxhole.structure.hideRoofs'] !== true;
    const effectiveContext = hoverEnabled || previewInterior ? { ...context, settings: { ...context.settings,
        'foxhole.structure.useStaticRender': false, ...(previewInterior ? { 'foxhole.structure.hideRoofs': true } : {}) } } : context;
    const plan = renderFoxholeSceneV2EntityPlan(entity, effectiveContext);
    if (asset?.data.catalogId === 'foxhole.icons') return plan;
    const appearance = readFoxholeSceneV2Appearance(entity);
    if (hoverEnabled && metadata && !metadata.isDestroyed && !metadata.isBreached && !appearance.destroyed && !appearance.packaged) {
        const roofless = renderFoxholeSceneV2EntityPlan(entity, { ...effectiveContext,
            settings: { ...effectiveContext.settings, 'foxhole.structure.hideRoofs': true } });
        const ids = (node: NixieExtensionRenderNodeV1): string[] => [node.id, ...(node.kind === 'group' ? node.children.flatMap(ids) : [])];
        const retainedNodes = new Set(ids(roofless.root));
        const retainedModels = new Set(plan.spatial?.hiddenModelNodes ?? []);
        const retainedPaths = new Set(roofless.spatial?.nodes.map(node => node.id) ?? []);
        const bunker = (candidate: FoxholeSceneV2AssetMetadata) => !candidate.isDestroyed && !candidate.isBreached
            && !/destroyed|breached|buildsite/i.test(candidate.codeName)
            && (candidate.isBunker === true || /^fort/i.test(candidate.profileType ?? '')
                || /^(?:fort|observationbunker|rifleai|mgai|atgunai|artilleryai)/i.test(candidate.codeName));
        const attachments = entity.components.find(component => component.ownerId === 'nixie.foxhole-planner'
            && component.componentId === 'socket-attachments' && component.definitionAvailable)?.data.attachments;
        const relatedEntityIds = bunker(metadata) && Array.isArray(attachments)
            ? [...new Set(attachments.flatMap(attachment => {
                if (!attachment || typeof attachment !== 'object' || Array.isArray(attachment)
                    || typeof attachment.localSocketName !== 'string' || typeof attachment.targetEntityId !== 'string') {
                    return [];
                }
                const socket = metadata.buildSockets.find(candidate => candidate.name === attachment.localSocketName)
                    ?? metadata.buildSockets.find(candidate => normalizeFoxholeBuildSocketName(candidate.name).toLowerCase()
                        === normalizeFoxholeBuildSocketName(attachment.localSocketName).toLowerCase());
                if (!socket?.socketTags?.some(tag => tag.category === 4 && (BigInt(Math.trunc(tag.mask)) & ~8n) !== 0n)) {
                    return [];
                }
                const neighbor = context.entities.find(candidate => candidate.entityId === attachment.targetEntityId);
                const neighborId = neighbor?.components.find(component => component.ownerId === 'nixie.foxhole-planner'
                    && component.componentId === 'asset' && component.definitionAvailable)?.data.assetId;
                const neighborAsset = typeof neighborId === 'string' ? assetMetadataById[neighborId] : undefined;
                return neighborAsset && bunker(neighborAsset)
                    && (typeof attachment.targetSocketName !== 'string' || hasBunkerWallSocket(neighborAsset, attachment.targetSocketName))
                    ? [attachment.targetEntityId] : [];
            }))]
            : [];
        const hover = { contractVersion: 1 as const, opacity: 0, fadeDurationMs: 110, relatedEntityIds,
            hiddenNodeIds: ids(plan.root).filter(id => !retainedNodes.has(id)),
            hiddenModelNodes: (roofless.spatial?.hiddenModelNodes ?? []).filter(name => !retainedModels.has(name)),
            hiddenSpatialNodeIds: (plan.spatial?.nodes ?? []).filter(node => !retainedPaths.has(node.id)).map(node => node.id) };
        if (bunker(metadata) || hover.hiddenNodeIds.length || hover.hiddenModelNodes.length || hover.hiddenSpatialNodeIds.length) {
            plan.hover = hover;
        }
    }
    const modelPath = plan.spatial?.nodes.some(node => node.kind === 'model-path');
    const boundModel = plan.spatial?.model === undefined
        ? metadata?.model && (!plan.spatial || plan.spatial.supplementModel === true)
        : plan.spatial.model !== null;
    const applyModelAppearance = !plan.spatial?.modelMaterial && (modelPath || boundModel);
    if (metadata && (boundModel || modelPath || plan.spatial?.nodes.some(node => node.kind === 'tube'))
        && context.settings?.['nixie.scene.modelSolidColor'] === true) {
        // The host flag lets builds targeting older SDK declarations keep using their existing renderers.
        const colorHint = { modelSolidColor: foxholeSolidColor(metadata) };
        plan.spatial = { ...(plan.spatial ?? { contractVersion: 1, supplementModel: true, nodes: [] }), ...colorHint };
    }
    if (applyModelAppearance && !appearance.destroyed && !appearance.packaged
        && (appearance.blueprint || spline?.data.blueprint === true)) {
        plan.spatial = {
            ...(plan.spatial ?? { contractVersion: 1, supplementModel: true, nodes: [] }),
            modelMaterial: { color: FOXHOLE_SPATIAL_BLUEPRINT_COLOR, roughness: 0.6, metallic: 0 },
        };
    } else if (metadata && !metadata.model && !modelPath && appearance.blueprint
        && context.settings?.['nixie.scene.modelTint'] === true) {
        plan.spatial = { contractVersion: 1, nodes: [], ...plan.spatial, supplementModel: true,
            model: null, modelTint: FOXHOLE_SPATIAL_BLUEPRINT_SPRITE_TINT };
    } else if (applyModelAppearance && supportsModelTint && context.settings?.['nixie.scene.modelTint'] === true) {
        const tint = appearance.tint ?? spline?.data.tint;
        if (typeof tint === 'number' && tint !== 0xffffff) {
            plan.spatial = {
                ...(plan.spatial ?? { contractVersion: 1, supplementModel: true, nodes: [] }),
                modelTint: tint,
                ...(supportsModelTintMode && context.settings?.['nixie.scene.modelTintMode'] === true
                    ? { modelTintMode: 'surface-color' as const } : {}),
            };
        }
    }
    const brightness = readFoxholeBrightness(appearance.brightness ?? spline?.data.brightness);
    if (brightness !== 1 && supportsModelBrightness && context.settings?.['nixie.scene.modelBrightness'] === true
        && (boundModel || modelPath || plan.spatial?.nodes.some(node => node.kind === 'tube'))) {
        plan.spatial = {
            ...(plan.spatial ?? { contractVersion: 1, supplementModel: true, nodes: [] }),
            modelBrightness: brightness,
        };
    }
    if (metadata?.model && (!plan.spatial || plan.spatial.supplementModel === true)) {
        const railAssetId = String(asset?.data.assetId ?? '');
        const wheelRoll = foxholeRailWheelRoll[railAssetId];
        const linkages = foxholeRailLinkages[railAssetId];
        const valveGear = foxholeRailValveGear[railAssetId];
        const engine = railAssetId === 'trainengine';
        const rolling = foxholeRailRollingEffect(railAssetId, context.settings);
        const attachmentSupport = context.settings?.['nixie.scene.simulationModelAttachments'];
        const latchEffects = foxholeRailContactPorts(railAssetId).map(({ effect, point, end }) => {
            const hook = foxholeRailCouplerHook(railAssetId, end, metadata.model!);
            return { id: effect, point: hook?.point ?? point, trigger: 'latch' as const,
                ...(hook?.tip && attachmentSupport === '2' ? { chainHookTip: hook.tip } : {}),
                ...(hook && (attachmentSupport === true || attachmentSupport === '2')
                    ? { modelAttachment: hook.modelAttachment, ...(railAssetId.startsWith('smalltrain')
                        ? { chainEndPlane: 'vertical' as const } : {}) } : {}),
                sound: { resourceId: 'foxhole.audio.coupler-clank', gain: .7, range: 3200 } };
        });
        plan.spatial = { contractVersion: 1, supplementModel: true, nodes: [], ...plan.spatial,
            ...(wheelRoll ? { modelDistanceRotations: wheelRoll } : {}),
            ...(linkages ? { modelDistanceLinkages: linkages } : {}),
            ...(valveGear ? { modelDistancePoseCycles: valveGear } : {}),
            ...(engine || rolling || latchEffects.length ? { simulationEffects: [
                ...(engine ? foxholeBlackBoltEffects(context.settings) : []), ...(rolling ? [rolling] : []), ...latchEffects,
            ] } : {}),
            modelLights: context.settings?.['foxhole.structure.modelLights'] === true,
            modelLightOverrides: buildFoxholeModelLightOverrides(plan.spatial?.model === null ? undefined : plan.spatial?.model?.resourceId ?? metadata.model.resourceId,
                modelLightHintsByResourceId, shouldEnableFoxholePoweredModelLights(context.settings)),
            modelTextureTransforms: buildFoxholeModelTextureTransforms(plan.spatial?.model === null ? undefined : plan.spatial?.model?.resourceId ?? metadata.model.resourceId,
                flagAtlasesByResourceId, context.settings?.[FOXHOLE_SCENE_FACTION_SETTING_ID]) };
    }
    if (plan.spatial && context.settings?.['nixie.foxhole-planner.debug.terrainClipping'] === false) {
        delete plan.spatial.groundCutouts;
    }
    if (metadata && plan.root.kind === 'group' && !previewInterior
        && context.settings?.[FOXHOLE_FOUNDATION_SUPPORT_SETTING_ID] === true) {
        const data = spline?.data as unknown as (FoxholeSceneV2SplineConnectorData & Record<string, unknown>) | undefined;
        const resolved = data && resolveFoxholeSceneV2SplineAttachments(entity, data, context, assetMetadataById);
        const overlay = renderFoxholeFoundationSupportOverlay(entity, context, metadata, assetMetadataById, appearance, resolved);
        if (overlay) {
            plan.root.children.push(overlay.planar);
            const spatial = plan.spatial ??= { contractVersion: 1, supplementModel: true, nodes: [] };
            spatial.nodes.push(...overlay.nodes.slice(0, 64 - spatial.nodes.length));
            spatial.markers = [...overlay.markers, ...(spatial.markers ?? [])].slice(0, 128);
        }
    }
    return plan;
}

function renderFoxholeSceneV2EntityPlan(
    entity: NixieComponentEntitySnapshotV1,
    context: NixieEntityRendererContextV1 = { contractVersion: 1, entities: [entity] },
): NixieExtensionRenderPlanV1 {
    const settings: Record<string, boolean> = Object.fromEntries(Object.entries(context.settings ?? {}).flatMap(([id, value]) => typeof value === 'boolean' ? [[id, value]] : []));
    const renderScale = context.viewport?.renderScale ?? 1;
    const tacticalLine = entity.components.find(component => (
        component.ownerId === 'nixie.foxhole-planner'
        && component.componentId === 'tactical-line'
        && component.definitionAvailable
    ));
    if (tacticalLine) {
        const rotation = readFoxholeSceneV2CoreTransform(entity)?.rotation.z;
        return {
            schemaVersion: 1,
            root: {
                id: 'root',
                kind: 'group',
                children: renderFoxholeSceneV2TacticalLine(
                    tacticalLine.data as unknown as FoxholeSceneV2TacticalLineData,
                    typeof rotation === 'number' ? rotation : 0,
                    renderScale,
                ),
            },
        };
    }
    const connector = entity.components.find(component => (
        component.ownerId === 'nixie.foxhole-planner'
        && component.componentId === 'connector'
        && component.definitionAvailable
    ));
    if (connector) {
        return {
            schemaVersion: 1,
            root: {
                id: 'root',
                kind: 'group',
                children: renderFoxholeSceneV2Connector(
                    resolveFoxholeSceneV2ConnectorAttachments(
                        entity,
                        connector.data as unknown as FoxholeSceneV2ConnectorData & Record<string, unknown>,
                        context,
                        assetMetadataById,
                    ),
                ),
            },
        };
    }
    const splineConnector = entity.components.find(component => (
        component.ownerId === 'nixie.foxhole-planner'
        && component.componentId === 'spline-connector'
        && component.definitionAvailable
    ));
    if (splineConnector) {
        const spline = splineConnector.data as unknown as FoxholeSceneV2SplineConnectorData & Record<string, unknown>;
        const tier = entity.components.find(c => c.ownerId === 'nixie.foxhole-planner'
            && c.componentId === 'asset' && c.definitionAvailable)?.data.assetId;
        const path = selectedFoxholeSplineTier(spline, tier, assetMetadataById);
        const resolved = resolveFoxholeSceneV2SplineAttachments(entity, path, context, assetMetadataById);
        const attachments = entity.components.find(component => component.ownerId === 'nixie.foxhole-planner' && component.componentId === 'socket-attachments'
            && component.definitionAvailable)?.data.attachments;
        const appearance = readFoxholeSceneV2Appearance(entity);
        const splineAsset = assetMetadataById[resolved.foxholeKey];
        const destroyedAsset = appearance.destroyed && splineAsset?.destroyedAssetId
            ? assetMetadataById[splineAsset.destroyedAssetId]
            : undefined;
        const opensEnd = (role: 'start' | 'end') => {
            const buriedEnds = context.settings?.['nixie.scene.roadCrossingAttachments'];
            if (typeof buriedEnds === 'string' && buriedEnds[role === 'start' ? 0 : 1] === '1') return false;
            const link = trenchEndRotationTarget(entity, role, context.entities);
            const neighbor = link?.target;
            if (!neighbor || appearance.blueprint || resolved.blueprint || link.connector?.data.blueprint === true
                || readFoxholeSceneV2Appearance(neighbor).blueprint) return false;
            const key = neighbor.components.find(c => c.ownerId === 'nixie.foxhole-planner'
                && c.componentId === 'asset' && c.definitionAvailable)?.data.assetId ?? link.connector?.data.foxholeKey;
            return typeof key === 'string' && canFoxholeSocketConnectionOpenWalls(resolved.foxholeKey, key);
        };
        const rendered = { ...resolved,
            // Standalone renders have only the stored socket links to go on.
            ...(isTrenchConnector(resolved.foxholeKey) && context.entities.length && !(context.entities.length === 1 && context.entities[0] === entity)
                ? { openTrenchEnds: { back: opensEnd('start'), front: opensEnd('end') } } : {}),
            blueprint: (resolved.blueprint || appearance.blueprint) && !appearance.destroyed && !appearance.packaged,
            tint: appearance.tint ?? resolved.tint,
            brightness: appearance.brightness ?? resolved.brightness };
        const overstretched = useFoxholeConnectorOverstretchPreview(resolved, splineAsset);
        const trench = Boolean(splineAsset && isTrenchConnector(resolved.foxholeKey));
        const { start, end } = foxholeSceneV2ConnectorEndpoints(resolved);
        const projection = createFoxholeSpatialProjection(context.entities);
        const spatialResolved = resolveFoxholeSpatialSplineAttachments(entity, rendered, context, assetMetadataById, projection);
        if (resolved.foxholeKey === 'powerline') {
            const obstructed = findFoxholePowerlineObstructions(entity, spatialResolved, context, assetMetadataById,
                undefined, undefined, projection).length > 0;
            rendered.powerlineObstructed = spatialResolved.powerlineObstructed = obstructed;
        }
        const limit = connectorSlopeLimit(rendered.foxholeKey, assetMetadataById);
        const tooSteep = limit !== undefined && !appearance.destroyed && !appearance.packaged && exceedsConnectorSlope(
            projection.toWorld(entity, [spatialResolved.startX, spatialResolved.startY, spatialResolved.startZ]),
            projection.toWorld(entity, [spatialResolved.endX, spatialResolved.endY, spatialResolved.endZ]), limit);
        const unsupportedSpline = settings[FOXHOLE_PLACEMENT_WARNING_SETTING_ID] === true
            && settings['nixie.scene.deferPlacement'] !== true && !appearance.destroyed
            && !appearance.packaged && splineAsset
            && !hasFoxholePlacedSplineFoundationSupport(entity, spatialResolved, splineAsset, context.entities, assetMetadataById, projection);
        // Check the resolved placement once so flat and spatial views agree.
        const placementBlocked = settings[FOXHOLE_PLACEMENT_WARNING_SETTING_ID] === true
            && settings['nixie.scene.invalidPlacement'] === true && !appearance.destroyed && !appearance.packaged;
        const buried = trench && !overstretched && !appearance.destroyed && settings?.['nixie.scene.roadCrossing'] === true;
        const invalid = overstretched || tooSteep || unsupportedSpline || placementBlocked || (trench ? !isTrenchConnectorViable(start, end, buried)
            : resolved.foxholeKey !== 'powerline' && isFoxholeSplineConnectorInvalid(resolved, splineAsset));
        const volumes = overstretched ? undefined : renderFoxholeSplineVolumeOverlays(spatialResolved, splineAsset, settings ?? {}, appearance);
        const planarVolumes = volumes?.planar.length && (['startX', 'startY', 'startRotation', 'endX', 'endY', 'endRotation'] as const)
            .some(key => resolved[key] !== spatialResolved[key])
            ? renderFoxholeSplineVolumeOverlays(resolved, splineAsset, settings ?? {}, appearance).planar
            : volumes?.planar;
        let spatial = !appearance.destroyed ? renderFoxholeSpatialConnector(entity, spatialResolved, splineAsset, settings ?? {}, context.entities, overstretched) : undefined;
        if (volumes?.spatial.length) {
            spatial ??= { contractVersion: 1, supplementModel: true, nodes: [] };
            spatial.nodes.push(...volumes.spatial.slice(0, 64 - spatial.nodes.length));
        }
        if (spatial) {
            if (invalid && spatial.nodes.some(node => node.kind === 'model-path')) {
                spatial.modelMaterial = { color: FOXHOLE_SPATIAL_INVALID_COLOR, roughness: 0.6, metallic: 0 };
            }
            spatial.markers = [...renderFoxholeConnectorSpatialMarkers(spatialResolved, splineAsset, attachments, settings ?? {}),
                ...(volumes?.markers ?? [])].slice(0, 128);
        }
        const geometryHandles = foxholeConnectorGeometryHandles(resolved, splineAsset).filter(handle => {
            if (handle.id !== 'start-rotation' && handle.id !== 'end-rotation') return true;
            const role = handle.id === 'start-rotation' ? 'start' : 'end';
            if (readRailPathSocket(resolved[`${role}AttachmentSocketName`] ?? '')) return false;
            const attachment = trenchEndRotationTarget(entity, role, context.entities);
            return !attachment || Boolean(attachment.connector);
        });
        const wheel = foxholeConnectorGeometryWheel(resolved, splineAsset);
        const content = overstretched ? [renderFoxholeConnectorOverstretch(resolved)] : splineAsset && isTrenchConnector(rendered.foxholeKey) && !destroyedAsset
            ? renderPlanarTrench(entity, rendered, splineAsset,
                assetMetadataById[rendered.foxholeKey === 'trenchconnectort3' ? 'trencht3' : 'trencht1']?.renderLayers.floor, settings, invalid)
            : renderFoxholeSceneV2SplineConnector(destroyedAsset ? { ...rendered, ...appearance } : rendered, splineAsset, destroyedAsset, invalid);
        const selectionGeometry = resolveFoxholeConnectorSelectionGeometry(resolved, splineAsset, content);
        const localOutline = !overstretched && settings?.['nixie.scene.selectionOutline'] === true
            ? foxholeRailSelectionOutline(resolved, splineAsset, spatialResolved.startZ, spatialResolved.endZ, selectionGeometry.localQuad) : undefined;
        return {
            schemaVersion: 1,
            selectionGeometry: { ...selectionGeometry, geometryHandles,
                ...(localOutline ? { localOutline } : {}),
                ...(wheel ? { geometryWheelControl: wheel } : {}) },
            ...(spatial ? { spatial: spatial } : {}),
            root: { id: 'root', kind: 'group', children: [...content, ...(planarVolumes ?? []), ...renderFoxholeConnectorGuides(resolved,
                splineAsset, geometryHandles), ...renderFoxholeConnectorSocketOverlays(resolved,
                assetMetadataById[resolved.foxholeKey], attachments, settings ?? {})] },
        };
    }

    const range = entity.components.find(component => (
        component.ownerId === 'nixie.foxhole-planner'
        && component.componentId === 'range'
        && component.definitionAvailable
    ));
    if (range) {
        const rotation = readFoxholeSceneV2CoreTransform(entity)?.rotation.z;
        return {
            schemaVersion: 1,
            selectionGeometry: resolveFoxholeRangeSelectionGeometry(range.data as unknown as FoxholeSceneV2RangeData),
            root: {
                id: 'root',
                kind: 'group',
                children: renderFoxholeSceneV2Range(
                    range.data as unknown as FoxholeSceneV2RangeData,
                    typeof rotation === 'number' ? rotation : 0,
                    renderScale,
                ),
            },
        };
    }
    const binocularLine = entity.components.find(component => (
        component.ownerId === 'nixie.foxhole-planner'
        && component.componentId === 'binocular-line'
        && component.definitionAvailable
    ));
    if (binocularLine) {
        const rotation = readFoxholeSceneV2CoreTransform(entity)?.rotation.z;
        return {
            schemaVersion: 1,
            root: {
                id: 'root',
                kind: 'group',
                children: renderFoxholeSceneV2BinocularLine(
                    binocularLine.data as unknown as FoxholeSceneV2BinocularLineData,
                    typeof rotation === 'number' ? rotation : 0,
                    renderScale,
                ),
            },
        };
    }
    const triangulation = entity.components.find(component => (
        component.ownerId === 'nixie.foxhole-planner'
        && component.componentId === 'triangulation'
        && component.definitionAvailable
    ));
    if (triangulation) {
        const rotation = readFoxholeSceneV2CoreTransform(entity)?.rotation.z;
        return {
            schemaVersion: 1,
            selectionGeometry: resolveFoxholeTriangulationSelectionGeometry(triangulation.data as unknown as FoxholeSceneV2TriangulationData, renderScale),
            root: {
                id: 'root',
                kind: 'group',
                children: renderFoxholeSceneV2Triangulation(
                    triangulation.data as unknown as FoxholeSceneV2TriangulationData,
                    typeof rotation === 'number' ? rotation : 0,
                    renderScale,
                    context.settings?.['nixie.scene.drawingPreview'] === true,
                ),
            },
        };
    }
    const asset = entity.components.find(component => (
        component.ownerId === 'nixie.foxhole-planner'
        && component.componentId === 'asset'
        && component.definitionAvailable
    ));
    const assetId = typeof asset?.data.assetId === 'string' ? asset.data.assetId : '';
    const assetMetadata = assetMetadataById[assetId];
    if (asset?.data.catalogId === 'foxhole.icons' && assetMetadata) {
        const icon = entity.components.find(component => (
            component.ownerId === 'nixie.core'
            && component.componentId === 'icon'
            && component.definitionAvailable
        ));
        if (!icon) {
            throw new Error('The Foxhole icon renderer requires the Nixie icon component.');
        }
        if (typeof icon.data.catalogSourceId === 'string' && typeof icon.data.catalogAssetId === 'string') {
            return { schemaVersion: 1, root: { id: 'root', kind: 'group', children: [] } };
        }
        const frameWidth = typeof icon.data.frameWidth === 'number' ? icon.data.frameWidth : 96;
        const frameHeight = typeof icon.data.frameHeight === 'number' ? icon.data.frameHeight : 96;
        const padding = typeof icon.data.padding === 'number' ? icon.data.padding : 14;
        const appearance = readFoxholeSceneV2Appearance(entity);
        const tint = appearance.blueprint ? 0x335CFF : typeof icon.data.iconTint === 'number' ? icon.data.iconTint : 0xFFFFFF;
        return {
            schemaVersion: 1,
            root: {
                id: 'root',
                kind: 'group',
                children: [{
                    id: 'icon-texture',
                    kind: 'sprite',
                    laneId: 'structure',
                    resourceId: `foxhole.icon.${assetId}`,
                    anchorX: 0.5,
                    anchorY: 0.5,
                    width: Math.max(1, frameWidth - padding),
                    height: Math.max(1, frameHeight - padding),
                    tint,
                    ...foxholePlanarBrightness(appearance.brightness, appearance.blueprint),
                }],
            },
        };
    }
    if (asset?.data.catalogId !== 'foxhole.structures' || !assetMetadata) {
        throw new Error('The Foxhole Scene V2 renderer does not support this entity.');
    }
    const appearance = readFoxholeSceneV2Appearance(entity);
    const ports = settings['nixie.scene.productPlacementPorts'] === true && settings['foxhole.viewport.socketSnapping'] !== false
        && assetMetadata.isRailVehicle && !appearance.destroyed && !appearance.packaged
        ? foxholeRailCouplerPlacementPorts(assetId, assetMetadataById) : [];
    const selectionGeometry = { ...resolveFoxholeSceneV2StructureSelectionGeometry(entity, assetMetadata),
        ...(ports.length ? { productPlacementPorts: ports } : {}) };
    const splitRail = (assetId === 'trainlrartillery' || assetId === 'trainhospital')
        && !!assetMetadata.renderLayers['rail-body'] && settings['foxhole.structure.useStaticRender'] !== true;
    const railPose = (splitRail || settings['nixie.scene.modelNodeTransforms'] === true) && !appearance.destroyed && !appearance.packaged
        ? poseFoxholeRailBogies(entity, assetId, context, assetMetadataById) : undefined;
    const occupancy = resolveStructureOccupiedTags(entity, assetMetadata, context.entities ?? [],
        context.settings?.['nixie.scene.roadCrossingAttachments']);
    const { occupiedTags } = occupancy;
    const rendered = renderFoxholeSceneV2Asset(entity, assetId, assetMetadata, settings, occupancy, railPose);
    const structural = assetMetadata.model?.structuralProfile;
    const spatialRendered = structural ? renderFoxholeSceneV2Asset(entity, assetId, assetMetadata,
        {...settings, 'foxhole.structure.useStaticRender': false}, occupancy, undefined, true) : rendered;
    const renderedLayers = new Set(spatialRendered.map(node => node.id));
    const hiddenModelNodes = !structural && renderedLayers.has('building-texture') ? [] : Object.entries((assetMetadata as FoxholeModelLayerMetadata).modelLayerNodes ?? {})
        .flatMap(([layerId, names]) => renderedLayers.has(`structure-layer-${layerId}`) ? [] : names);
    hiddenModelNodes.push(...occupiedTrenchDirtNodes(assetMetadata.codeName, occupiedTags));
    const roofCaps: Readonly<Record<string, Record<string, string>>> = trenchGeometry.roofCaps;
    const caps = roofCaps[assetMetadata.codeName.toLowerCase()];
    if (caps) for (const [side, name] of Object.entries(caps)) {
        if (occupiedTags.has(side)) hiddenModelNodes.push(name);
    }
    for (const fill of structural?.fills ?? []) {
        if (settings['foxhole.structure.hideDirt'] === true || !shouldShowFoxholeStructureRenderLayer(
            fill, occupancy.dirtTags, { spatial: true, structureCodeName: assetMetadata.codeName },
        )) hiddenModelNodes.push(...fill.nodeNames);
    }
    let firingPortMounts = 0;
    if (structural?.modifications) {
        const active = !appearance.destroyed && !appearance.packaged ? selectedFoxholeSceneV2Modifications(entity,assetMetadata)
            .filter(entry=>!entry.variant.isUpgrade && (settings?.['foxhole.structure.hideRoofs']!==true || !isFoxholeRoofModification(entry.variant))) : [];
        for (const part of structural.modifications) {
            const selected=active.some(entry=>entry.slotId===part.slotId&&entry.variantId===part.variantId);
            const blocked=part.replacesLayers.some(id=>!renderedLayers.has('structure-layer-'+id));
            if (selected && !blocked && part.variantId === 'firingport') {
                firingPortMounts = structural.modifications.filter(mod => mod.variantId === 'firingport').length;
            }
            if(!selected||blocked)hiddenModelNodes.push(...part.nodeNames);
            if(selected)for(const id of part.replacesLayers)hiddenModelNodes.push(...structural.layers[id]??[]);
        }
    }
    const scenePlacementInvalid = settings['nixie.scene.invalidPlacement'];
    const placement = settings[FOXHOLE_PLACEMENT_WARNING_SETTING_ID] === true && typeof scenePlacementInvalid !== 'boolean'
        ? resolveFoxholeStructurePlacement(entity, context, assetMetadataById, readFixedRailEndpoint)
        : undefined;
    const invalidPlacement = settings[FOXHOLE_PLACEMENT_WARNING_SETTING_ID] === true
        && (typeof scenePlacementInvalid === 'boolean' ? scenePlacementInvalid
            : Boolean(placement && (placement.overlapEntityIds.length || !placement.foundationSupported)));
    const renderedNodes = applyFoxholeSceneV2Appearance(rendered, appearance, invalidPlacement);
    let placementSpatial: NixieSpatialPlanV1 | undefined;
    const breachIndicators = resolveBreachIndicators(entity, assetMetadata, context);
    renderedNodes.push(...breachIndicators.map(renderPlanarBreachIndicator));
    renderedNodes.push(...renderFoxholeStructureRangeOverlays(assetMetadata, settings ?? {}, appearance, entity.components.find(component =>
        component.ownerId === 'nixie.foxhole-planner' && component.componentId === 'maintenance-supply' && component.definitionAvailable)?.data));
    const socketAttachments = entity.components.find(component => component.ownerId === 'nixie.foxhole-planner'
        && component.componentId === 'socket-attachments' && component.definitionAvailable)?.data.attachments;
    const socketMarkers = renderFoxholeSpatialSocketMarkers(assetMetadata,
        selectedFoxholeSceneV2Modifications(entity, assetMetadata).map(entry => entry.variant), socketAttachments, settings ?? {}, appearance);
    const markers = [...breachIndicators, ...socketMarkers].slice(0, 128);
    if (markers.length) {
        placementSpatial = { contractVersion: 1, supplementModel: true, nodes: [], markers };
    }
    if (hiddenModelNodes.length) {
        placementSpatial = { contractVersion: 1, supplementModel: true, nodes: [], ...placementSpatial,
            hiddenModelNodes: [...new Set(hiddenModelNodes)] };
    }
    if (settings['nixie.scene.modelNodeTransforms'] === true && (railPose || firingPortMounts)) {
        // BPFortT1–3Window's GunnerSeatMesh uses ABP_FortGunner in game. FoxWatch bakes
        // SK_ModularMounts at rest, 0.458/0.450/0.442 m above the respective sills.
        // Seat the shared mesh just into the sill. Hidden window groups stay hidden.
        const modelNodeTransforms: NonNullable<ReturnType<typeof poseFoxholeRailBogies>> = railPose ??
            Array.from({ length: firingPortMounts }, (_, i) => ({
                nodeName: 'SK_ModularMounts.' + String(i + 1).padStart(3, '0'),
                translation: [0, -0.46, 0] as [number, number, number],
                rotation: [0, 0, 0] as [number, number, number],
            }));
        placementSpatial = { contractVersion: 1, supplementModel: true, nodes: [], ...placementSpatial, modelNodeTransforms };
    }
    const modelClips = structuralModelClips(assetMetadata, occupiedTags);
    if (modelClips.length) placementSpatial = { contractVersion: 1, supplementModel: true, nodes: placementSpatial?.nodes ?? [],
        ...placementSpatial, modelClips };
    if (!appearance.packaged && !appearance.destroyed && assetMetadata.waterStencils?.length) {
        const waterStencils = foxholeModelWaterStencils(assetMetadata);
        placementSpatial = { contractVersion: 1, supplementModel: true, nodes: [], ...placementSpatial, waterStencils };
    }
    // Saved assets retain the binding from placement. A regenerated mesh can
    // change bounds while retaining its catalog resource ID.
    const boundModel = entity.components.find(component => component.ownerId === 'nixie.foxhole-planner'
        && component.componentId === 'model' && component.definitionAvailable);
    const baseModel = assetMetadata.model && getFoxholeSceneV2ModelComponentData(assetMetadata.model);
    const needsBaseModel = boundModel ? !baseModel || Object.entries(baseModel).some(([key, value]) => boundModel.data[key] !== value)
        : baseModel && previouslyPlanarReferences.has(assetId) && !appearance.packaged;
    // Shipped Transfer Point assemblies identify the complete insulated mesh as an add-on.
    const insulatedTransferPoint = assetId === 'facilitypipetransfer' && !appearance.destroyed && !appearance.packaged
        && selectedFoxholeSceneV2Modifications(entity, assetMetadata)
            .some(({ variantId, variant }) => variantId === 'insulation' && variant.isUpgrade);
    if (baseModel && insulatedTransferPoint) {
        placementSpatial = { contractVersion: 1, supplementModel: true, nodes: [], ...placementSpatial,
            model: { ...baseModel, resourceId: baseModel.resourceId + '.upgrade.insulation' } };
    } else if (needsBaseModel) {
        placementSpatial = { contractVersion: 1, supplementModel: true, nodes: [], ...placementSpatial, model: baseModel ?? null };
    }
    const destroyedAsset = appearance.destroyed && assetMetadata.destroyedAssetId
        ? assetMetadataById[assetMetadata.destroyedAssetId] : undefined;
    if (appearance.destroyed && !appearance.packaged) {
        const destroyedModel = destroyedAsset?.model;
        placementSpatial = { contractVersion: 1, supplementModel: true, nodes: [],
            model: destroyedModel ? getFoxholeSceneV2ModelComponentData(destroyedModel) : null };
    }
    const cutoutAsset = destroyedAsset?.model && destroyedAsset.landscapeCullTriangles?.length ? destroyedAsset : assetMetadata;
    const groundCutouts = appearance.packaged || (appearance.destroyed && cutoutAsset === assetMetadata)
        ? [] : structuralGroundCutouts(cutoutAsset, occupiedTags);
    if (groundCutouts.length) placementSpatial = { contractVersion: 1, supplementModel: true, nodes: [], ...placementSpatial, groundCutouts };
    const firingVolumes = renderFoxholeStructureFiringVolumes(assetMetadata, settings ?? {}, appearance);
    if (firingVolumes.length) {
        placementSpatial = { contractVersion: 1, supplementModel: true, nodes: [], ...placementSpatial, volumes: firingVolumes };
    }
    const structureVolumes = renderFoxholeSpatialStructureVolumeOverlays(assetMetadata, settings, appearance);
    if (structureVolumes.nodes.length) {
        placementSpatial = { contractVersion: 1, supplementModel: true, ...placementSpatial, nodes: structureVolumes.nodes,
            markers: [...markers, ...structureVolumes.markers].slice(0, 128) };
    }
    if (invalidPlacement && (placementSpatial?.model === undefined ? boundModel : placementSpatial.model)) {
        placementSpatial = { contractVersion: 1, supplementModel: true, nodes: [], ...placementSpatial,
            modelMaterial: { color: FOXHOLE_SPATIAL_INVALID_COLOR, roughness: 0.6, metallic: 0 } };
    }
    renderedNodes.push(...renderFoxholeModificationSlotOverlays(assetMetadata, settings ?? {}, appearance));
    renderedNodes.push(...renderFoxholeStructureVolumeOverlays(assetMetadata, settings ?? {}, appearance));
    renderedNodes.push(...renderFoxholeHitboxOverlays(entity, assetMetadata,
        selectedFoxholeSceneV2Modifications(entity, assetMetadata).map(entry => entry.variant), context.entities ?? [], settings ?? {}));
    renderedNodes.push(...renderFoxholeVehicleSeatOverlays(assetMetadata, settings ?? {}, appearance));
    renderedNodes.push(...renderFoxholeDebugSpotlightOverlays(assetMetadata, settings ?? {}, appearance));
    renderedNodes.push(...renderFoxholeStructureSocketOverlays(assetMetadata,
        selectedFoxholeSceneV2Modifications(entity, assetMetadata).map(entry => entry.variant), socketAttachments, settings ?? {}, appearance, assetId));
    const rotation = readFoxholeSceneV2CoreTransform(entity)?.rotation.z;
    const cargo = entity.components.find(component => (
        component.ownerId === 'nixie.foxhole-planner'
        && component.componentId === 'cargo'
        && component.definitionAvailable
    ));
    const production = entity.components.find(component => (
        component.ownerId === 'nixie.foxhole-planner'
        && component.componentId === 'production-order'
        && component.definitionAvailable
    ));
    const cargoNode = settings?.['foxhole.structure.markedCargo'] === false
        ? null
        : renderFoxholeSceneV2Cargo({
            cargoData: cargo?.data,
            developmentPreview: context.developmentPreview,
            productionData: production?.data,
            productionOutputsByRecipeId,
            producesPower: recipeId => {
                const recipe = productionRecipesById[recipeId];
                return !!recipe && (resolveFoxholeRecipePowerDelta(recipe, foxholeSceneV2Assets[recipe.sourceStructureId]?.production) ?? 0) > 0;
            },
            assetId,
            asset: assetMetadata,
            assetIdByCodeName: itemAssetIdByCodeName,
            stockpileAssetIds: stockpileAssetIdsByCodeName,
            rotation: typeof rotation === 'number' ? rotation : 0,
            destroyed: appearance.destroyed,
            packaged: appearance.packaged,
            spatialBillboards: settings?.['nixie.scene.spatialBillboards'] === true,
        });
    if (!cargoNode) {
        return {
            schemaVersion: 1,
            selectionGeometry: selectionGeometry,
            ...(placementSpatial ? { spatial: placementSpatial } : {}),
            root: {
                id: 'root',
                kind: 'group',
                children: renderedNodes,
            },
        };
    }
    return {
        schemaVersion: 1,
        selectionGeometry: selectionGeometry,
        ...(placementSpatial ? { spatial: placementSpatial } : {}),
        root: {
            id: 'root',
            kind: 'group',
            children: [...renderedNodes, cargoNode],
        },
    };
}

// Saved links may outlive their sockets after a catalog correction or upgrade.
// Check the far wall too, so a retired socket cannot open the adjacent room.
function hasBunkerWallSocket(asset: FoxholeSceneV2AssetMetadata, name: unknown) {
    const canonical = (value: unknown) => normalizeFoxholeBuildSocketName(value).toLowerCase()
        .replace(/^(front|back|left|right)fortsocket$/, '$1socket');
    const key = canonical(name);
    return asset.buildSockets.some(socket => canonical(socket.name) === key);
}

function resolveStructureOccupiedTags(entity: NixieComponentEntitySnapshotV1, assetMetadata: FoxholeSceneV2AssetMetadata, entities: readonly NixieComponentEntitySnapshotV1[], buried?: boolean | string) {
    const attachments = entity.components.find(component => component.ownerId === 'nixie.foxhole-planner'
        && component.componentId === 'socket-attachments' && component.definitionAvailable)?.data.attachments;
    const occupiedKeys = new Set<string>();
    const trenches = new Set<string>();
    const baseCore = Boolean(assetMetadata.model?.structuralProfile?.layers?.sidebackstatic?.length);
    if (Array.isArray(attachments) && !readFoxholeSceneV2Appearance(entity).blueprint) {
        for (const [index, attachment] of attachments.entries()) {
            if (typeof buried === 'string' && buried[index] === '1') continue;
            if (attachment && typeof attachment === 'object' && !Array.isArray(attachment)
                && typeof (attachment.localSocketName ?? attachment.socketName) === 'string') {
                const neighbor = entities.find(candidate => candidate.entityId === attachment.targetEntityId);
                const neighborAsset = neighbor?.components.find(component => component.ownerId === 'nixie.foxhole-planner'
                    && component.componentId === 'asset' && component.definitionAvailable)?.data.assetId;
                const neighborConnector = neighbor?.components.find(component => component.ownerId === 'nixie.foxhole-planner'
                    && component.componentId === 'spline-connector' && component.definitionAvailable)?.data;
                if (neighborConnector?.blueprint === true || (neighbor && readFoxholeSceneV2Appearance(neighbor).blueprint)) continue;
                const neighborKey = typeof neighborAsset === 'string' ? neighborAsset : neighborConnector?.foxholeKey;
                const target = typeof neighborKey === 'string' ? assetMetadataById[neighborKey.toLowerCase()] : undefined;
                if (!canFoxholeSocketConnectionOpenWalls(assetMetadata.codeName, target?.codeName ?? neighborKey)) continue;
                if (assetMetadata.isBunker && target?.isBunker && typeof attachment.targetSocketName === 'string'
                    && !hasBunkerWallSocket(target, attachment.targetSocketName)) continue;
                // FoxWatch base cores split the removable side from its static frame.
                // They open like a fort join. Ordinary bunker walls need their doorway mod.
                const trenchJoin = !baseCore && assetMetadata.isBunker && assetMetadata.bunker?.profileType !== 'Trench'
                    && (target?.bunker?.profileType === 'Trench' || (typeof neighborKey === 'string' && isTrenchConnector(neighborKey)));
                const keys = trenchJoin ? trenches : occupiedKeys;
                keys.add(`${entity.entityId}:${attachment.localSocketName ?? attachment.socketName}`);
            }
        }
    }
    const tags = () => resolveFoxholeOccupiedSocketTags(assetMetadata.buildSockets, occupiedKeys, entity.entityId, assetMetadata.codeName);
    const occupiedTags = tags();
    for (const key of trenches) occupiedKeys.add(key);
    return { occupiedTags, dirtTags: trenches.size ? tags() : occupiedTags };
}
