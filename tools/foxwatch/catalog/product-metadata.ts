import { resolveFoxholeCatalogSearchAliases } from '../../../extensions/foxhole-planner/src/catalog-search-aliases.ts';
import { resolveFoxholeConnectorSideSockets, type FoxholeSceneV2ConnectorSideSocket } from '../../../extensions/foxhole-planner/src/connector-component-configs.ts';
import { resolveFoxholeModificationTextureAnchor } from '../../../extensions/foxhole-planner/src/modification-anchor.ts';
import { readNativeSplineSurface } from '../../../extensions/foxhole-planner/src/native-spline-surface.ts';
import type { NativeSplineSurface } from '../../../extensions/foxhole-planner/src/native-spline-surface.ts';
import { resolveFoxholeStockpileSelectionGroups } from '../../../extensions/foxhole-planner/src/stockpile-groups.ts';
import { readFoxholeAuthoredSpotlight } from '../../../extensions/foxhole-planner/src/spotlight-beam.ts';
import type { FoxholeAuthoredSpotlight } from '../../../extensions/foxhole-planner/src/spotlight-beam.ts';
import { isFoxholeModificationSlotTierEligible } from '../../../extensions/foxhole-planner/src/modification-tier.ts';
import { resolveFoxholeEmplacementModificationSplineEnd } from '../../../extensions/foxhole-planner/src/modification-spline.ts';
import type { NixieProductAttributeV1 } from '@nixiejs/extension-sdk/scene-v2';
import { isTrenchConnector } from '../../../extensions/foxhole-planner/src/trench-connector.ts';
import { resolveConnectorBehavior, resolveConnectorEndpointSocketNames, resolveConnectorVisualPathStyle } from '../../../extensions/foxhole-planner/src/connector-behavior.ts';
import { createFoxholeStatisticsRecipe } from '../../../extensions/foxhole-planner/src/production-statistics.ts';
import type { FoxholePublishedProductionEntry, FoxholeStatisticsRecipe, FoxholeStatisticsStructure } from '../../../extensions/foxhole-planner/src/production-statistics.ts';
import { normalizeFoxholeStatisticsCost, resolveFoxholeStatisticsCosts } from '../../../extensions/foxhole-planner/src/resource-statistics.ts';
import type { FoxholeResourceStatisticsMetadata } from '../../../extensions/foxhole-planner/src/resource-statistics.ts';
import type { FoxholeBunkerStatisticsMetadata } from '../../../extensions/foxhole-planner/src/bunker-statistics.ts';
import type { FoxholeBuildSocketOrientation, FoxholeBunkerStatisticsSocket } from '../../../extensions/foxhole-planner/src/bunker-statistics-sockets.ts';
import type { FoxholeBunkerDestructionWeaponInput } from '../../../extensions/foxhole-planner/src/bunker-statistics-destruction.ts';

export interface FoxholeSceneV2ModificationVariantMetadata {
    requiredSocketConnectionMask?: number | null;
    hiddenBySocketConnectionMask?: number | null;
    localizedText?: { name?: string; description?: string; };
    description?: string;
    browserRenderedIcon?: FoxholeSceneV2AssetMetadata['browserIcon'];
    browserIcon?: FoxholeSceneV2AssetMetadata['browserIcon'];
    browserPreview?: FoxholeSceneV2AssetMetadata['browserPreview'];
    overlaySockets?: FoxholeBunkerStatisticsSocket[];
    selectionPolygons?: Array<{ shape: number[]; }>;
    lineOfSightPolygons?: Array<{ shape: number[]; }>;
    id?: string;
    label?: string;
    resourceId: string;
    width: number;
    height: number;
    anchorX: number;
    anchorY: number;
    offsetX: number;
    offsetY: number;
    isUpgrade: boolean;
}

export interface FoxholeSceneV2ModificationSlotMetadata {
    isLinkedToSocket?: boolean;
    blockedByModSlotNames?: string[];
    componentType?: string;
    linkedSocketNames?: string[];
    blockedByModTypes?: string[];
    id?: string;
    name?: string;
    z?: number | null;
    x: number;
    y: number;
    rotation: number;
    splineEnd?: { x: number; y: number; };
    variants: Record<string, FoxholeSceneV2ModificationVariantMetadata>;
}

export interface FoxholeSceneV2VisualMetadata {
    nativeSurface?: NativeSplineSurface;
    resourceId: string;
    width: number;
    height: number;
    anchorX: number;
    anchorY: number;
    offsetX: number;
    offsetY: number;
}

export interface FoxholeSceneV2PackagedMetadata {
    structure?: FoxholeSceneV2VisualMetadata;
    pallet?: FoxholeSceneV2VisualMetadata & { rotation: number; };
}

export interface FoxholeSceneV2CargoMetadata {
    groups?: import('../../../extensions/foxhole-planner/src/stockpile-groups.ts').FoxholeStockpileSelectionGroup[];
    limit: number | null;
    retainsWhenPackaged: boolean;
    offsetX: number;
    offsetY: number;
    allowsAnyItem?: boolean;
    allowedItems?: string[];
}

/** Native component positions and clearance limits in centimetres, independent of snap targets. */
export interface FoxholeLandscapeProbe {
    name: string;
    x: number;
    y: number;
    z: number;
    maxHeightAboveLandscapeCm?: number;
    maxDepthBelowLandscapeCm?: number;
    maxSurfaceSamplePaddingCm?: number;
    bDoLandscapeChecks?: boolean;
}

export interface FoxholeSceneV2BuildSocketMetadata extends FoxholeBuildSocketOrientation {
    name: string;
    x: number;
    y: number;
    z?: number;
    rotation: number;
    breachFace?: boolean;
    integrityBonus?: boolean;
    componentType?: string;
    socketTags?: Array<{ mask: number; category: number; tag?: string; maxZOffsetCm?: number; }>;
}

interface FoxholeSplineMeshOrientation {
    fixedPitchEnabled?: boolean;
    fixedPitchDeg?: number;
    applySlopeOffset?: boolean;
    linearPlacement?: boolean;
    isEndCap?: boolean;
    endCapReactsToSockets?: boolean;
    reactToSurface?: boolean;
    maxSnapToLandscapeOffsetCm?: number;
}

export interface FoxholeSceneV2ConnectorMeshMetadata {
    orientation?: FoxholeSplineMeshOrientation;
    mode: string;
    interval: number;
    startOffset: number;
    endOffset: number;
    relativeLocation?: number[];
    materialScale?: number[];
}

const SPLINE_FOOTPRINT_DIMENSIONS = ['CapsuleRadius', 'CapsuleHalfHeight', 'Width', 'Length', 'Height', 'VerticalOffset',
    'StartOffset', 'EndOffset', 'DualBoxOffset', 'BoxEndVerticalOffset', 'BoxEndLengthOverride', 'BoxEndHeightOverride'] as const;

export interface FoxholeSceneV2SplineFootprint {
    componentName: string;
    shape?: string;
    dimensionsCm: Partial<Record<(typeof SPLINE_FOOTPRINT_DIMENSIONS)[number], number>>;
}

export function normalizeFoxholeSplineFootprints(value: unknown): FoxholeSceneV2SplineFootprint[] {
    if (!Array.isArray(value)) return [];
    return value.slice(0, 8).flatMap(entry => {
        if (typeof entry?.componentName !== 'string' || !entry.componentName.trim()) return [];
        const dimensionsCm: FoxholeSceneV2SplineFootprint['dimensionsCm'] = {};
        for (const field of SPLINE_FOOTPRINT_DIMENSIONS) {
            const dimension = entry.dimensionsCm?.[field];
            if (typeof dimension === 'number' && Number.isFinite(dimension) && Math.abs(dimension) <= 1_000_000) {
                dimensionsCm[field] = dimension;
            }
        }
        const shape = typeof entry.shape === 'string' ? entry.shape.trim().slice(0, 48) : '';
        return [{ componentName: entry.componentName.trim().slice(0, 128), ...(shape ? { shape } : {}), dimensionsCm }];
    });
}

// Native field names are retained through publication. Distances use Unreal centimetres.
export interface FoxholeConnectorSurfaceChecks {
    bIsBuiltOnFoundation?: boolean;
    bIsBuiltOnLandscape?: boolean;
    bIsPartiallyBuiltOnFoundation?: boolean;
    bUseSplineFootprintsForSurfaceChecks?: boolean;
    bAllowFloating?: boolean;
    bIgnoreInnerBuildFootprintPlacementChecks?: boolean;
    bSurfaceSamplesIgnoreHoles?: boolean;
    bApplyNoBuildPhysicalMaterialsToSurfaceSamples?: boolean;
    bCheckBuildFootprintsAgainstIgnoredActors?: boolean;
    bBuildFootprintIgnoresConnectedActors?: boolean;
    bCanDeployBelowSurface?: boolean;
    bLinearAttachment?: boolean;
    bLinearAttachmentPitch?: boolean;
    bWorldSpaceArcTangents?: boolean;
    bAltMouseWheelControlsPitch?: boolean;
    bMouseWheelControlsHeight?: boolean;
    bIsTownOnly?: boolean;
    bBuildOnWater?: boolean;
    bSupportsOverRoadFlag?: boolean;
    bIgnoreBuiltRoads?: boolean;
    GroundedPipeLength?: number;
    SurfaceSampleResolution?: number;
    SurfaceSampleRadiusOverride?: number;
    SurfaceSampleExtension?: number;
    NumHeightEndSamples?: number;
    NumIgnoredFootprints?: number;
    WaterPlacementRequirement?: string;
    NoBuildPhysicalMaterials?: string[];
    sockets?: Record<string, {
        MaxHeightAboveLandscape?: number;
        MaxDepthBelowLandscape?: number;
        MaxSurfaceSamplePadding?: number;
        bDoLandscapeChecks?: boolean;
        SlopeRotationMode?: string;
    }>;
}

export interface FoxholeSceneV2ConnectorMetadata {
    sideSockets?: FoxholeSceneV2ConnectorSideSocket[];
    footprints?: FoxholeSceneV2SplineFootprint[];
    pathStyle: string;
    behavior?: import('../../../extensions/foxhole-planner/src/connector-behavior.ts').FoxholeConnectorBehaviorManifest;
    enforceSplineModeCornerRadius?: boolean;
    meshConfigs: FoxholeSceneV2ConnectorMeshMetadata[];
    spline?: boolean;
    backSocketName?: string;
    frontSocketName?: string;
    minLengthCm?: number;
    maxLengthCm?: number;
    minRadiusCm?: number;
    maxRadiusCm?: number;
    minBufferCm?: number;
    maxBufferCm?: number;
    maxTargetAngleDeg?: number;
    maxArcAngleDeg?: number;
    maxSlopeAngleDeg?: number;
    surfaceLimitsCm?: Record<string, number>;
    surfaceChecks?: FoxholeConnectorSurfaceChecks;
}

/** Bound source polygons before forwarding them to extension renderers. */
export function normalizeFoxholeSceneV2LineOfSightPolygons(value: unknown): Array<{ shape: number[] }> {
    if (!Array.isArray(value)) return [];
    let remaining = 4096;
    return value.slice(0, 128).flatMap(entry => {
        const shape = entry && typeof entry === 'object' ? (entry as { shape?: unknown }).shape : undefined;
        if (!Array.isArray(shape) || shape.length < 6 || shape.length % 2 !== 0 || shape.length > remaining
            || !shape.every(point => typeof point === 'number' && Number.isFinite(point) && Math.abs(point) <= 1_000_000)) return [];
        remaining -= shape.length;
        return [{ shape: [...shape] as number[] }];
    });
}

export interface FoxholeFoundationBuildSurface {
    shape: number[];
    elevationMetres: number;
}

function normalizeFoundationBuildSurfaces(value: unknown): FoxholeFoundationBuildSurface[] | undefined {
    if (!Array.isArray(value)) return undefined;
    return value.slice(0, 32).flatMap(entry => {
        if (!Array.isArray(entry?.shape) || entry.shape.length < 6 || entry.shape.length > 128 || entry.shape.length % 2
            || ![...entry.shape, entry.elevationMetres].every(n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1000)) return [];
        return [{ shape: [...entry.shape], elevationMetres: entry.elevationMetres }];
    });
}

export interface FoxholeFootprintPolygon {
    shape: number[];
    source?: 'helper' | 'dedicated' | 'collision';
    bCheckForLandscape?: boolean;
    bCheckForObstructions?: boolean;
    ignoreMask?: number;
}

export interface FoxholeSceneV2StructureVolume {
    footprintIndex?: number;
    splineAnchor?: 'center';
    splinePlacement?: { distance: number; x: number; y: number; z: number; rotation: number; };
    category: string;
    label: string;
    x: number;
    y: number;
    z?: number;
    width: number;
    length: number;
    height?: number;
    rotation: number;
}

/** Normalize compact FoxWatch volume records once while building the catalog. */
export function normalizeFoxholeSceneV2StructureVolumes(value: unknown, componentConfigs?: unknown): FoxholeSceneV2StructureVolume[] {
    if (!Array.isArray(value)) return [];
    const splinePlacements = new Map<string, NonNullable<FoxholeSceneV2StructureVolume['splinePlacement']>>();
    const componentName = (name: string) => name.replace(/_GEN_VARIABLE$/i, '').toLowerCase();
    if (Array.isArray(componentConfigs)) {
        for (const config of componentConfigs.slice(0, 128)) {
            const name = config?.componentName ?? config?.n;
            const distance = config?.distance ?? config?.d;
            const location = config?.relativeLocation ?? config?.loc;
            const rotation = (config?.relativeRotation ?? config?.rot)?.[1];
            if (typeof name !== 'string' || typeof distance !== 'number' || !(distance >= 0 && distance <= 1)
                || !Array.isArray(location) || location.length !== 3
                || ![...location, rotation].every(n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1_000_000)) continue;
            splinePlacements.set(componentName(name), { distance, x: location[0], y: location[1], z: location[2], rotation });
        }
    }
    const categories = new Set(['footprint', 'useArea', 'seatTrigger', 'killVolume', 'garageFootprint', 'parkingSpot', 'loadingArea',
        'interiorArea', 'noBuild', 'docking', 'temperature', 'passenger', 'iceBlocker', 'other']);
    return value.slice(0, 128).flatMap(entry => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
        const raw = entry as Record<string, unknown>;
        const x = raw.x ?? 0, y = raw.y ?? 0, width = raw.width ?? raw.w, length = raw.length ?? raw.d;
        const rotation = raw.rotation ?? raw.r ?? 0;
        const z = raw.z;
        const height = raw.height ?? raw.h;
        if ([x, y, width, length, rotation].some(value => typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1_000_000)
            || (width as number) <= 0 || (length as number) <= 0) return [];
        const category = typeof (raw.category ?? raw.g) === 'string' ? String(raw.category ?? raw.g) : 'other';
        if (category.startsWith('landscapeHole')) return [];
        const label = typeof (raw.label ?? raw.l) === 'string' ? String(raw.label ?? raw.l).trim().slice(0, 128) : '';
        const name = raw.name ?? raw.n;
        const splinePlacement = typeof name === 'string' ? splinePlacements.get(componentName(name)) : undefined;
        return [{ category: categories.has(category) ? category : 'other', label: label || 'Volume',
            ...(typeof raw.footprintIndex === 'number' && Number.isSafeInteger(raw.footprintIndex) && raw.footprintIndex >= 0
                ? { footprintIndex: raw.footprintIndex } : {}),
            ...(raw.splineAnchor === 'center' ? { splineAnchor: 'center' as const } : {}),
            ...(splinePlacement ? { splinePlacement } : {}),
            x: x as number, y: y as number, width: width as number, length: length as number, rotation: rotation as number,
            ...(typeof z === 'number' && Number.isFinite(z) && Math.abs(z) <= 1_000_000 ? { z } : {}),
            ...(typeof height === 'number' && height > 0 && height <= 1_000_000 ? { height } : {}) }];
    });
}

function normalizeLandscapeHoles(value: unknown): NonNullable<FoxholeSceneV2AssetMetadata['landscapeHoles']> {
    if (!Array.isArray(value)) return [];
    return value.flatMap(raw => {
        if (!raw || typeof raw !== 'object') return [];
        const category = raw.category ?? raw.g;
        const shape: "ellipse" | "octagon" | "box" | null = category === 'landscapeHoleEllipse' ? 'ellipse' : category === 'landscapeHoleOctagon' ? 'octagon'
            : category === 'landscapeHoleBox' ? 'box' : null;
        if (!shape) return [];
        const [x, y, z, width, length, height, rotation] = [raw.x ?? 0, raw.y ?? 0, raw.z ?? 0,
            raw.width ?? raw.w, raw.length ?? raw.d, raw.height ?? raw.h, raw.rotation ?? raw.r ?? 0];
        if (![x, y, z, width, length, height, rotation].every(n => Number.isFinite(n) && Math.abs(n) <= 1_000_000)
            || width <= 0 || length <= 0 || height <= 0) return [];
        return [{ shape, x, y, z, width, length, height, rotation }];
    }).slice(0, 32);
}

function normalizeLandscapeCullTriangles(value: unknown): number[][] {
    if (!Array.isArray(value) || value.length > 32) return [];
    const triangles: number[][] = [];
    for (const triangle of value) {
        if (!Array.isArray(triangle) || triangle.length !== 6
            || !triangle.every(coordinate => typeof coordinate === 'number' && Number.isFinite(coordinate)
                && Math.abs(coordinate) <= 1_000_000)) return [];
        const [ax, ay, bx, by, cx, cy] = triangle as [number, number, number, number, number, number];
        if (Math.abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) < .01) return [];
        triangles.push(triangle.map(coordinate => coordinate * .32));
    }
    return triangles;
}

export interface FoxholeSceneV2AssetMetadata {
    contactShadows?: Record<string, Omit<import('../../../extensions/foxhole-planner/src/contact-shadow.ts').FoxholeContactShadowProjection, 'textureUrl'> & { resourceId: string; }>;

    model?: import('../../../extensions/foxhole-planner/src/scene-v2-models.ts').FoxholeSceneV2ModelMetadata;
    browserAttributes?: NixieProductAttributeV1[];
    description?: string;
    categoryOrder?: number;
    order?: number;
    browserRenderedIcon?: { resourceId: string; frame: { x: number; y: number; width: number; height: number; }; };
    browserIcon?: { resourceId: string; frame: { x: number; y: number; width: number; height: number; }; };
    browserPreview?: { resourceId: string; frame: { x: number; y: number; width: number; height: number; }; };
    ranges?: FoxholeSceneV2StructureRange[];
    overlaySockets?: FoxholeBunkerStatisticsSocket[];
    overlayRailCouplers?: FoxholeBunkerStatisticsSocket[];
    selectionPolygons?: Array<{ shape: number[]; }>;
    lineOfSightPolygons?: Array<{ shape: number[]; }>;
    structureVolumes?: FoxholeSceneV2StructureVolume[];
    /** Native half-extents only. The game supplies the obstruction query origin. */
    obstructionOverrideHalfExtentsCm?: [number, number, number];
    waterStencils?: number[][];
    landscapeCullTriangles?: number[][];
    landscapeHoles?: Array<{ shape: 'ellipse' | 'octagon' | 'box'; x: number; y: number; z: number; width: number; length: number; height: number; rotation: number }>;
    /** Authored Foxhole build footprint polygons in metres from the asset origin. */
    footprintPolygons?: FoxholeFootprintPolygon[];
    isEmplacedWeapon?: boolean;
    requiredResourceFieldCodeName?: string;
    supportsEmplacedStructures?: boolean;
    emplacementLocation?: { x?: number | null; y?: number | null; z?: number | null } | null;
    foundationBuildSurfaces?: FoxholeFoundationBuildSurface[];
    /** Static facility placement requires authored foundation coverage. */
    requiresFoundation?: boolean;
    bIsBuiltOnFoundation?: boolean;
    minDistanceToSameStructureMetres?: number;
    selectionDestroyed?: { width: number; height: number; offsetX: number; offsetY: number; selectionPolygons?: Array<{ shape: number[]; }>; };
    selectionPackaged?: { width: number; height: number; offsetX: number; offsetY: number; };
    bunker?: FoxholeBunkerStatisticsMetadata;
    statistics?: FoxholeResourceStatisticsMetadata;
    production?: FoxholeStatisticsStructure;
    powerSocketMaxConnections?: number;
    profileType?: string;
    isRailVehicle?: boolean;
    localizedText?: { name?: string; description?: string; category?: string; };
    label: string;
    codeName: string;
    category: string;
    categoryLabel?: string;
    keywords: string[];
    isItem: boolean;
    supportsProduction?: boolean;
    faction?: 'c' | 'w';
    tier?: number | null;
    techId?: string;
    isVehicle?: boolean;
    isBunker?: boolean;
    isFacility?: boolean;
    isWorldStructure?: boolean;
    isUpgrade?: boolean;
    hasHigherTierSibling?: boolean;
    parentStructureId?: string | null;
    downgradeStructureId?: string | null;
    upgradeStructureId?: string | null;
    conversionStructureIds?: string[];
    implicitUpgradeTier?: number | null;
    width: number;
    height: number;
    x: number;
    y: number;
    canBlueprint: boolean;
    breachable?: boolean;
    structuralGarrison?: boolean;
    isDestroyed?: boolean;
    isBreached?: boolean;
    factionVariants: Partial<Record<'c' | 'w', FoxholeSceneV2VisualMetadata>>;
    defaultColorHex?: string;
    colorVariants: Record<string, FoxholeSceneV2VisualMetadata>;
    destroyed?: FoxholeSceneV2VisualMetadata;
    destroyedAssetId?: string;
    packaged?: FoxholeSceneV2PackagedMetadata;
    cargo?: FoxholeSceneV2CargoMetadata;
    connector?: FoxholeSceneV2ConnectorMetadata;
    buildSockets: FoxholeSceneV2BuildSocketMetadata[];
    /** Placement preview metadata only. These sockets are not attachment targets. */
    buildGhostSockets?: FoxholeSceneV2BuildSocketMetadata[];
    landscapeProbes?: FoxholeLandscapeProbe[];
    /** Vehicle seat markers in Scene V2 local coordinates. */
    vehicleSeats?: Array<{ name?: string; seatType?: string; seatDirection?: string; x: number; y: number; rotation: number; }>;
    spotlights?: FoxholeAuthoredSpotlight[];
    renderLayers: Record<string, FoxholeSceneV2VisualMetadata & { componentTags?: string[]; }>;
    modifications: Record<string, FoxholeSceneV2ModificationSlotMetadata>;
}

export interface FoxholeSceneV2ModificationResourceSource {
    id: string;
    sourceUrl: string;
}

export interface FoxholeSceneV2VisualResourceSource {
    id: string;
    sourceUrl: string;
}

interface PublishedFoxholeSprite {
    source?: string;
    width?: number;
    height?: number;
    textureWidth?: number;
    textureHeight?: number;
    anchorX?: number;
    anchorY?: number;
    offsetX?: number;
    offsetY?: number;
}

interface PublishedFoxholeRenderLayer {
    ns?: unknown;
    i?: string;
    u?: string;
    w?: number;
    h?: number;
    ax?: number | null;
    ay?: number | null;
    ox?: number | null;
    oy?: number | null;
    ct?: string[];
}

function socketTagOffset(tag: { maxZOffsetCm?: number }) {
    return tag.maxZOffsetCm == null ? {} : { maxZOffsetCm: tag.maxZOffsetCm };
}

interface PublishedFoxholeConnectorMesh {
    loc?: number[];
    orientation?: FoxholeSplineMeshOrientation;
    mode?: string;
    interval?: number;
    start?: number;
    end?: number;
    relativeLocation?: number[];
    materialScale?: number[];
}

interface PublishedFoxholeConnector {
    footprints?: unknown;
    configs?: unknown;
    componentConfigs?: unknown;
    pathStyle?: string;
    behavior?: import('../../../extensions/foxhole-planner/src/connector-behavior.ts').FoxholeConnectorBehaviorManifest;
    enforceSplineModeCornerRadius?: boolean;
    enforceRadius?: boolean;
    meshConfigs?: PublishedFoxholeConnectorMesh[];
    splineComponentName?: string;
    backSocketName?: string;
    frontSocketName?: string;
    minLengthCm?: number;
    maxLengthCm?: number;
    minRadiusCm?: number;
    minR?: number;
    maxRadiusCm?: number;
    maxR?: number;
    minBufferCm?: number;
    minBuffer?: number;
    maxBufferCm?: number;
    buffer?: number;
    maxTargetAngleDeg?: number;
    maxTargetAngle?: number;
    maxArcAngleDeg?: number;
    maxArc?: number;
    maxSlopeAngleDeg?: number;
    maxSlope?: number;
    surfaceLimitsCm?: Record<string, number>;
    surfaceChecks?: FoxholeConnectorSurfaceChecks;
}

interface PublishedFoxholeTextureVariant {
    textureUrl?: string;
}

interface PublishedFoxholeColorVariant {
    hex?: string;
    textureUrl?: string;
    previewUrl?: string;
}

interface PublishedFoxholeDestroyedVisual extends PublishedFoxholeSprite {
    textureUrl?: string;
    sprite?: PublishedFoxholeSprite;
}

interface PublishedFoxholePackagedVisual extends PublishedFoxholeDestroyedVisual {
    shippableType?: string;
    palletOffset?: { x?: number; y?: number; rotationDegrees?: number; };
}

interface PublishedFoxholePackagingVisual extends PublishedFoxholeSprite {
    textureUrl?: string;
}

interface PublishedFoxholeHoldProfile {
    itemQuantityLimits?: Record<string, number>;
    mode?: 'stockpile' | 'crate-stockpile' | 'inventory' | 'fuel-tank';
    capacity?: number;
    allowsAnyItem?: boolean;
    allowedItems?: string[];
}

export type FoxholeSceneV2FiringVolume = {
    /** AI range tests use this component frame, independently of muzzle FX. */
    coverage?: { origin: [number,number,number]; orientation: [number,number,number,number]; };
    /** Native row-major payload indices in the minimum firing-ready pose. */
    muzzleOrigins?: [number, number, number][];
    payloadPose?: { animation: string; blendSpace: string; bone: string; inputPitch: number; maxInputPitch: number;
        requiresDeployment: boolean; pitchSpan: number; maximumOrigin: [number, number, number]; };
    originSource?: 'muzzle-component' | 'muzzle-socket' | 'gun-bone' | 'firing-component';
    originName?: string;
    reference?: { origin: [number, number]; heading: number; };
    origin: [number, number, number];
    orientation: [number, number, number, number];
} & ({ source: 'mount-dynamic-data'; minYaw: number; maxYaw: number; minPitch: number; maxPitch: number; }
    | { source: 'ai-turret' | 'ai-artillery'; coneHalfAngle: number; });
export interface FoxholeSceneV2StructureRange {
    firingVolume?: FoxholeSceneV2FiringVolume | null;
    type: string;
    codeName?: string;
    x?: number | null;
    y?: number | null;
    rotation?: number | null;
    arc?: number | null;
    min?: number | null;
    max?: number | null;
    reach?: number | null;
    overlap?: number | null;
}

interface PublishedFoxholeRange extends Partial<FoxholeSceneV2StructureRange> {
    t?: string; c?: string; r?: number; a?: number; mn?: number; mx?: number; o?: number; fv?: FoxholeSceneV2FiringVolume;
}

interface PublishedFoxholeBuildSocket extends FoxholeBuildSocketOrientation {
    name?: string;
    n?: string;
    x?: number;
    y?: number;
    z?: number;
    pipeType?: string;
    p?: string;
    rotation?: number;
    r?: number;
    componentType?: string;
    c?: string;
    breachFace?: boolean;
    bf?: boolean;
    integrityBonus?: boolean;
    ib?: boolean;
    socketTags?: Array<{ maxZOffsetCm?: number; mask?: number; category?: number; m?: number; c?: number; tag?: string; g?: string; }>;
    t?: Array<{ maxZOffsetCm?: number; mask?: number; category?: number; m?: number; c?: number; tag?: string; g?: string; }>;
}

interface PublishedFoxholeConversionEntry extends FoxholePublishedProductionEntry {
    id?: number;
    itemOutput?: Record<string, unknown>;
    crateOutput?: Record<string, unknown>;
    liquidOutput?: Record<string, unknown>;
    io?: Record<string, unknown>;
    co?: Record<string, unknown>;
    lo?: Record<string, unknown>;
}

interface PublishedFoxholeModificationVariant {
    requiredSocketConnectionMask?: number | null;
    hiddenBySocketConnectionMask?: number | null;
    previewUrl?: string;
    description?: string;
    icons?: { default?: string; rendered?: string; };
    buildSockets?: PublishedFoxholeBuildSocket[];
    selectionPolygons?: Array<{ shape: number[]; }>;
    lineOfSightPolygons?: Array<{ shape: number[]; }>;
    cost?: Record<string, unknown>;
    name?: string;
    upgradeName?: string;
    sharedModificationId?: string;
    sprite?: PublishedFoxholeSprite;
    isUpgrade?: boolean;
    conversionEntries?: PublishedFoxholeConversionEntry[];
}

interface PublishedFoxholeModificationSlot {
    isLinkedToSocket?: boolean;
    blockedByModSlotNames?: string[];
    componentType?: string;
    name?: string;
    x?: number;
    y?: number;
    z?: number;
    linkedSocketNames?: string[];
    blockedByModTypes?: string[];
    rotation?: number;
    variants?: Record<string, PublishedFoxholeModificationVariant>;
}

export interface PublishedFoxholeAssetForSceneV2 {
    stockpiles?: import('../../../extensions/foxhole-planner/src/stockpile-groups.ts').NativeStockpileGroup[];
    spotlights?: unknown[];
    structureVolumes?: unknown[];
    obstructionOverrideHalfExtentsCm?: [number, number, number];
    waterStencils?: unknown[];
    landscapeCullTriangles?: unknown[];
    bIsBuiltOnFoundation?: boolean;
    bIsBuiltOnLandscape?: boolean;
    vehicleSeats?: unknown[];
    stockpile?: { totalItemCapacity?: number; totalCrateCapacity?: number; };
    previewUrl?: string;
    description?: string;
    ranges?: PublishedFoxholeRange[];
    maxHealth?: number | null;
    cost?: Record<string, unknown>;
    legacyKey?: string;
    liquidCapacity?: number | null;
    decays?: boolean | null;
    decaySupplyDrain?: number | null;
    repairCost?: number | null;
    inventorySlots?: number | null;
    fuelTanks?: Array<{ capacity?: number | null; q?: number | null; }>;
    structuralIntegrity?: number | null;
    parentStructureId?: string | null;
    maxOrders?: number | null;
    powerGridInfo?: { maxConnections?: number | null; powerDelta?: number | null; };
    id: string;
    codeName?: string;
    name?: string;
    faction?: string | null;
    tier?: number | null;
    techId?: string;
    isVehicle?: boolean;
    isBunker?: boolean;
    isFacility?: boolean;
    isWorldStructure?: boolean;
    isUpgrade?: boolean;
    upgradeStructureCodeName?: string;
    upgradeStructureId?: string;
    conversionCodeNames?: string[];
    conversionStructureIds?: string[];
    profileType?: string;
    wheelBase?: number;
    railCouplers?: unknown[];
    selectionPolygons?: Array<{ shape: number[]; }>;
    lineOfSightPolygons?: Array<{ shape: number[]; }>;
    footprintPolygons?: FoxholeFootprintPolygon[];
    isEmplacedWeapon?: boolean;
    requiredResourceFieldCodeName?: string;
    supportsEmplacedStructures?: boolean;
    emplacementLocation?: { x?: number | null; y?: number | null; z?: number | null } | null;
    foundationBuildSurfaces?: unknown;
    categoryId?: string;
    isItem?: boolean;
    icons?: { default?: string; rendered?: string; };
    sprite?: PublishedFoxholeSprite;
    variants?: {
        default?: PublishedFoxholeTextureVariant;
        c?: PublishedFoxholeTextureVariant;
        w?: PublishedFoxholeTextureVariant;
    };
    colors?: PublishedFoxholeColorVariant[];
    canBlueprint?: boolean;
    breachable?: boolean;
    structuralGarrison?: boolean;
    isDestroyed?: boolean;
    isBreached?: boolean;
    destroyedStructureCodeName?: string;
    destroyed?: PublishedFoxholeDestroyedVisual;
    packaged?: PublishedFoxholePackagedVisual;
    holdProfile?: PublishedFoxholeHoldProfile;
    markedCargoOverlay?: { offsetX?: number; offsetY?: number; };
    connector?: PublishedFoxholeConnector;
    buildSockets?: PublishedFoxholeBuildSocket[];
    buildGhostSockets?: PublishedFoxholeBuildSocket[];
    landscapeProbes?: FoxholeLandscapeProbe[];
    renderLayers?: PublishedFoxholeRenderLayer[];
    conversionEntries?: PublishedFoxholeConversionEntry[];
    modifications?: PublishedFoxholeModificationSlot[];
}

export interface PublishedFoxholeManifestForSceneV2 {
    categories?: Array<{ id: string; name?: string; order?: number; }>;
    localizations?: Array<{ locale: string; strings: Record<string, string>; }>;
    shared?: {
        bunkerDestruction?: { weapons?: Record<string, FoxholeBunkerDestructionWeaponInput>; };
        modifications?: Record<string, PublishedFoxholeModificationVariant>;
        packaging?: Record<string, PublishedFoxholePackagingVisual>;
    };
    assets?: PublishedFoxholeAssetForSceneV2[];
}

const safeAssetIdPattern = /^[a-z0-9-]{1,128}$/u;
const FOXHOLE_BOARD_SPRITE_SCALE = 0.5;

function humanizeAssetId(value: string): string {
    return value
        .replace(/[_-]+/gu, ' ')
        .replace(/([a-z0-9])([A-Z])/gu, '$1 $2')
        .replace(/([A-Za-z])(\d)/gu, '$1 $2')
        .replace(/(\d)([A-Za-z])/gu, '$1 $2')
        .replace(/\s+/gu, ' ')
        .trim()
        .replace(/^./u, character => character.toUpperCase());
}

function publishedTier(asset: PublishedFoxholeAssetForSceneV2, strings: Record<string, string>): number | null {
    if (typeof asset.tier === 'number' && Number.isFinite(asset.tier)) {
        return asset.tier;
    }
    const match = asset.codeName?.match(/T(\d+)$/iu) ?? strings[asset.name ?? '']?.match(/\(Tier\s+(\d+)\)$/iu);
    return match ? Number(match[1]) : null;
}

function socketOrientation({ maxRotationDeg, maxZRotationDeg, slopeRotationMode }: FoxholeBuildSocketOrientation) {
    return {
        ...(maxRotationDeg == null ? {} : { maxRotationDeg }),
        ...(maxZRotationDeg == null ? {} : { maxZRotationDeg }),
        ...(slopeRotationMode == null ? {} : { slopeRotationMode }),
    };
}

function overlaySocketMetadata(sockets: readonly PublishedFoxholeBuildSocket[] | undefined): FoxholeBunkerStatisticsSocket[] {
    return (sockets ?? []).map(socket => ({ name: String(socket.name ?? socket.n ?? '').trim(),
        ...socketOrientation(socket),
        x: socket.x, y: socket.y, z: socket.z, rotation: socket.rotation ?? socket.r,
        componentType: socket.componentType ?? socket.c, pipeType: socket.pipeType ?? socket.p,
        integrityBonus: socket.integrityBonus ?? socket.ib, breachFace: socket.breachFace ?? socket.bf,
        socketTags: (socket.socketTags ?? socket.t ?? []).map(tag => ({ mask: tag.mask ?? tag.m ?? 0, category: tag.category ?? tag.c ?? 0, ...socketTagOffset(tag), tag: tag.tag ?? tag.g })) }));
}

function finiteNumber(value: unknown, fallback = 0): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function sharedModificationSourceUrl(sharedModificationId: string): string {
    const assetPathId = sharedModificationId.trim().replace(/(-[a-f0-9]{12})-\d+$/u, '$1');
    return `/foxhole/assets/shared/modifications/${assetPathId}/${assetPathId}.texture.webp`;
}

function safeModificationResourceId(value: string): string {
    if (!safeAssetIdPattern.test(value)) {
        throw new Error(`Foxhole Scene V2 modification resource ID is not portable: ${value}`);
    }
    return value;
}

function visualResourceSourceUrl(value: unknown): string {
    const sourceUrl = String(value ?? '').trim();
    return sourceUrl.startsWith('/foxhole/assets/') && sourceUrl.endsWith('.webp') ? sourceUrl : '';
}

function createVisualMetadata(
    resourceId: string,
    visual: PublishedFoxholeSprite,
    fallback: PublishedFoxholeSprite,
): FoxholeSceneV2VisualMetadata | null {
    const width = finiteNumber(visual.width, finiteNumber(fallback.width, Number.NaN));
    const height = finiteNumber(visual.height, finiteNumber(fallback.height, Number.NaN));
    if (!Number.isFinite(width) || !Number.isFinite(height)) {
        return null;
    }
    return {
        resourceId,
        width: width * FOXHOLE_BOARD_SPRITE_SCALE,
        height: height * FOXHOLE_BOARD_SPRITE_SCALE,
        anchorX: finiteNumber(visual.anchorX, finiteNumber(fallback.anchorX, 0.5)),
        anchorY: finiteNumber(visual.anchorY, finiteNumber(fallback.anchorY, 0.5)),
        offsetX: finiteNumber(visual.offsetX, finiteNumber(fallback.offsetX)) * FOXHOLE_BOARD_SPRITE_SCALE,
        offsetY: finiteNumber(visual.offsetY, finiteNumber(fallback.offsetY)) * FOXHOLE_BOARD_SPRITE_SCALE,
    };
}

function mergeModificationVariant(
    shared: PublishedFoxholeModificationVariant | undefined,
    variant: PublishedFoxholeModificationVariant,
): PublishedFoxholeModificationVariant {
    return {
        ...shared,
        ...variant,
        sprite: {
            ...(shared?.sprite ?? {}),
            ...(variant.sprite ?? {}),
        },
    };
}

function createCargoMetadata(asset: PublishedFoxholeAssetForSceneV2): FoxholeSceneV2CargoMetadata | undefined {
    const profile = asset.holdProfile;
    if (!profile) {
        return undefined;
    }
    const capacity = finiteNumber(profile.capacity, Number.NaN);
    const limit = profile.mode === 'fuel-tank'
        ? 1
        : (profile.mode === 'inventory' || profile.mode === 'crate-stockpile')
            && Number.isFinite(capacity)
            && capacity > 0
            ? capacity
            : null;
    return {
        limit,
        groups: resolveFoxholeStockpileSelectionGroups(asset.stockpiles),
        retainsWhenPackaged: profile.mode === 'stockpile'
            || profile.mode === 'crate-stockpile'
            || profile.mode === 'fuel-tank',
        offsetX: finiteNumber(asset.markedCargoOverlay?.offsetX),
        offsetY: finiteNumber(asset.markedCargoOverlay?.offsetY),
        allowsAnyItem: profile.allowsAnyItem === true,
        allowedItems: [...(profile.allowedItems ?? [])],
    };
}

function conversionEntryOutputs(entry: PublishedFoxholeConversionEntry): string[] {
    return [...new Set([
        ...Object.keys(entry.itemOutput ?? entry.io ?? {}),
        ...Object.keys(entry.crateOutput ?? entry.co ?? {}),
        ...Object.keys(entry.liquidOutput ?? entry.lo ?? {}),
    ].map(value => value.trim()).filter(Boolean))];
}

function conversionEntryOrdinal(entry: PublishedFoxholeConversionEntry, index: number): number {
    return typeof entry.id === 'number' && Number.isFinite(entry.id) ? entry.id : index;
}

export function createFoxholeSceneV2AssetMetadata(
    manifest: PublishedFoxholeManifestForSceneV2,
): {
    assets: Record<string, FoxholeSceneV2AssetMetadata>;
    productionOutputsByRecipeId: Record<string, string[]>;
    productionRecipesById: Record<string, FoxholeStatisticsRecipe>;
    bunkerDestructionWeapons: Record<string, FoxholeBunkerDestructionWeaponInput>;
    modificationResources: FoxholeSceneV2ModificationResourceSource[];
    browserImageSources: string[];
    visualResources: FoxholeSceneV2VisualResourceSource[];
} {
    const resources = new Map<string, string>();
    const visualResources = new Map<string, string>();
    const sharedModifications = manifest.shared?.modifications ?? {};
    const publishedAssets = manifest.assets ?? [];
    const strings = manifest.localizations?.find(localization => localization.locale === 'en')?.strings ?? {};
    const browserImages = new Map<string, number>();
    const browserImage = (source: string | undefined): FoxholeSceneV2AssetMetadata['browserIcon'] => {
        if (!source) {
            return undefined;
        }
        if (!source.startsWith('/foxhole/assets/') || !source.endsWith('.webp') || source.includes('..')) {
            throw new Error('Invalid library image source.');
        }
        let index = browserImages.get(source);
        if (index === undefined) {
            index = browserImages.size;
            browserImages.set(source, index);
        }
        return { resourceId: `foxhole.browser.${Math.floor(index / 64)}`, frame: { x: (index % 8) * 256, y: Math.floor(index % 64 / 8) * 256, width: 256, height: 256 } };
    };
    const categoryOrders = new Map((manifest.categories ?? []).map((category, index) => [category.id, category.order ?? index]));
    const categoryLabels = new Map((manifest.categories ?? []).map(category => [
        category.id, strings[category.name ?? ''] || humanizeAssetId(category.id),
    ]));
    const productionOutputsByRecipeId: Record<string, string[]> = {};
    const productionRecipesById: Record<string, FoxholeStatisticsRecipe> = {};
    const assetsByCodeName = new Map(publishedAssets.map(asset => [String(asset.codeName ?? '').trim().toLowerCase(), asset]));
    const assetsById = new Map(publishedAssets.map(asset => [asset.id, asset]));
    const lowerTierById = new Map<string, string>();
    for (const source of publishedAssets) {
        if (source.isUpgrade || source.isDestroyed || source.isBreached) continue;
        const target = assetsById.get(source.upgradeStructureId ?? '')
            ?? assetsByCodeName.get(String(source.upgradeStructureCodeName ?? '').trim().toLowerCase());
        if (target && target.id !== source.id && !lowerTierById.has(target.id)) lowerTierById.set(target.id, source.id);
    }
    const conversionTargets = new Set(publishedAssets.flatMap(asset => asset.conversionCodeNames ?? [])
        .map(codeName => codeName.toLowerCase()));
    const addVisualResource = (id: string, sourceUrlValue: unknown): string | null => {
        const safeId = safeModificationResourceId(id);
        const sourceUrl = visualResourceSourceUrl(sourceUrlValue);
        if (!sourceUrl) {
            return null;
        }
        const existingSource = visualResources.get(safeId);
        if (existingSource && existingSource !== sourceUrl) {
            throw new Error(`Foxhole Scene V2 visual resource collision: ${safeId}`);
        }
        visualResources.set(safeId, sourceUrl);
        return `foxhole.visual.${safeId}`;
    };
    const assets = Object.fromEntries(publishedAssets.map((asset, assetIndex) => {
        if (!safeAssetIdPattern.test(asset.id)) {
            throw new Error(`Foxhole Scene V2 asset ID is not portable: ${asset.id}`);
        }
        const sprite = asset.sprite;
        if (typeof sprite?.width !== 'number' || typeof sprite.height !== 'number') {
            throw new Error(`Foxhole Scene V2 asset metadata is incomplete: ${asset.id}`);
        }
        const factionVariants = Object.fromEntries((['c', 'w'] as const).flatMap(faction => {
            const resourceId = addVisualResource(`${asset.id}-faction-${faction}`, asset.variants?.[faction]?.textureUrl);
            const visual = resourceId ? createVisualMetadata(resourceId, sprite, sprite) : null;
            return visual ? [[faction, visual]] : [];
        })) as Partial<Record<'c' | 'w', FoxholeSceneV2VisualMetadata>>;
        // Preserve the published palette order before integer-like hex keys move to the front.
        let primaryColor: { hex: string; preview?: string } | undefined;
        const colorVariants = Object.fromEntries((asset.colors ?? []).flatMap(color => {
            const colorHex = String(color.hex ?? '').trim().replace(/^#/u, '').toLowerCase();
            if (!/^[a-f0-9]{6}$/u.test(colorHex)) {
                return [];
            }
            const resourceId = addVisualResource(`${asset.id}-color-${colorHex}`, color.textureUrl);
            const visual = resourceId ? createVisualMetadata(resourceId, sprite, sprite) : null;
            if (visual) primaryColor ??= { hex: colorHex, preview: color.previewUrl };
            return visual ? [[colorHex, visual]] : [];
        }));
        const renderedIcon = primaryColor?.preview ?? asset.icons?.rendered ?? asset.icons?.default;
        const destroyedSource = visualResourceSourceUrl(asset.destroyed?.sprite?.source ?? asset.destroyed?.textureUrl);
        const destroyedResourceId = destroyedSource
            ? addVisualResource(`${asset.id}-destroyed`, destroyedSource)
            : null;
        const destroyedSprite = asset.destroyed?.sprite ?? asset.destroyed;
        let destroyed = destroyedResourceId && destroyedSprite
            ? createVisualMetadata(destroyedResourceId, destroyedSprite, sprite)
            : null;
        const destroyedCodeName = String(asset.destroyedStructureCodeName ?? '').trim().toLowerCase();
        const destroyedAsset = destroyedCodeName ? assetsByCodeName.get(destroyedCodeName) : undefined;
        const relatedDestroyed = !destroyed
            ? destroyedAsset
            : undefined;
        if (!destroyed) {
            const related = relatedDestroyed;
            if (related?.sprite && safeAssetIdPattern.test(related.id)) {
                destroyed = createVisualMetadata(`foxhole.asset.${related.id}`, related.sprite, related.sprite);
            }
        }
        const packagedSource = visualResourceSourceUrl(asset.packaged?.sprite?.source ?? asset.packaged?.textureUrl);
        const packagedResourceId = packagedSource
            ? addVisualResource(`${asset.id}-packaged`, packagedSource)
            : null;
        const packagedStructure = packagedResourceId && asset.packaged
            ? createVisualMetadata(packagedResourceId, asset.packaged.sprite ?? asset.packaged, sprite)
            : null;
        const packagingId = String(asset.packaged?.shippableType ?? '').trim().toLowerCase();
        const packaging = packagingId ? manifest.shared?.packaging?.[packagingId] : undefined;
        const palletResourceId = packaging
            ? addVisualResource(`packaging-${packagingId}`, packaging.textureUrl)
            : null;
        const palletBase = palletResourceId && packaging
            ? createVisualMetadata(palletResourceId, packaging, packaging)
            : null;
        const palletOffset = asset.packaged?.palletOffset;
        const packagedPallet = palletBase
            ? {
                ...palletBase,
                offsetX: palletBase.offsetX + finiteNumber(palletOffset?.x) * FOXHOLE_BOARD_SPRITE_SCALE,
                offsetY: palletBase.offsetY + finiteNumber(palletOffset?.y) * FOXHOLE_BOARD_SPRITE_SCALE,
                rotation: finiteNumber(palletOffset?.rotationDegrees) * (Math.PI / 180),
            }
            : null;
        const points = (asset.selectionPolygons ?? []).flatMap(polygon => polygon.shape.length >= 6 && polygon.shape.length % 2 === 0 && polygon.shape.every(Number.isFinite) ? [polygon.shape] : []);
        const xs = points.flatMap(shape => shape.filter((_, index) => index % 2 === 0).map(x => x * 32));
        const ys = points.flatMap(shape => shape.filter((_, index) => index % 2 === 1).map(y => y * 32));
        const selectionBounds = { minX: xs.length ? Math.min(...xs) : finiteNumber(sprite.offsetX) * 0.5 - sprite.width * 0.25,
            maxX: xs.length ? Math.max(...xs) : finiteNumber(sprite.offsetX) * 0.5 + sprite.width * 0.25,
            minY: ys.length ? Math.min(...ys) : finiteNumber(sprite.offsetY) * 0.5 - sprite.height * 0.25,
            maxY: ys.length ? Math.max(...ys) : finiteNumber(sprite.offsetY) * 0.5 + sprite.height * 0.25 };
        let supportsProduction = Boolean(asset.conversionEntries?.length);
        const eligibleModificationSlots = (asset.modifications ?? [])
            .filter(slot => isFoxholeModificationSlotTierEligible(slot.componentType, publishedTier(asset, strings)));
        const modifications = Object.fromEntries(eligibleModificationSlots.map((slot, slotIndex) => {
            const slotId = String(slot.name ?? '').trim();
            if (!slotId) {
                throw new Error(`Foxhole Scene V2 modification slot is missing a name: ${asset.id}[${slotIndex}]`);
            }
            const variants = Object.fromEntries(Object.entries(slot.variants ?? {}).map(([variantId, variant], variantIndex) => {
                const sharedModificationId = String(variant.sharedModificationId ?? '').trim();
                const shared = sharedModificationId ? sharedModifications[sharedModificationId] : undefined;
                const resolved = mergeModificationVariant(shared, variant);
                (resolved.conversionEntries ?? []).forEach((entry, entryIndex) => {
                    supportsProduction = true;
                    const normalizedVariantId = variantId.trim();
                    if (!normalizedVariantId) {
                        return;
                    }
                    const recipeId = `modification:${asset.id}:${slotId}:${normalizedVariantId}:recipe:${conversionEntryOrdinal(entry, entryIndex)}`;
                    productionOutputsByRecipeId[recipeId] = conversionEntryOutputs(entry);
                    productionRecipesById[recipeId] = createFoxholeStatisticsRecipe(recipeId, asset.id, entry, normalizedVariantId);
                });
                const resolvedSprite = resolved.sprite;
                if (typeof resolvedSprite?.width !== 'number' || typeof resolvedSprite.height !== 'number') {
                    throw new Error(`Foxhole Scene V2 modification metadata is incomplete: ${asset.id}/${slotId}/${variantId}`);
                }
                const resourceSuffix = safeModificationResourceId(sharedModificationId
                    ? `shared-${sharedModificationId}`
                    : `${asset.id}-${slotIndex}-${variantIndex}`);
                const sourceUrl = String(resolvedSprite.source ?? (sharedModificationId
                    ? sharedModificationSourceUrl(sharedModificationId)
                    : '')).trim();
                if (!sourceUrl.startsWith('/foxhole/assets/') || !sourceUrl.endsWith('.webp')) {
                    throw new Error(`Foxhole Scene V2 modification texture is unavailable: ${asset.id}/${slotId}/${variantId}`);
                }
                const existingSource = resources.get(resourceSuffix);
                if (existingSource && existingSource !== sourceUrl) {
                    throw new Error(`Foxhole Scene V2 modification resource collision: ${resourceSuffix}`);
                }
                resources.set(resourceSuffix, sourceUrl);
                return [variantId, {
                    localizedText: { name: resolved.name, description: resolved.description },
                    browserRenderedIcon: browserImage(resolved.icons?.rendered ?? resolved.icons?.default),
                    browserIcon: browserImage(resolved.icons?.default),
                    browserPreview: browserImage(resolved.icons?.rendered ?? resolved.icons?.default),
                    description: strings[resolved.description ?? '']?.trim() || undefined,
                    id: variantId,
                    requiredSocketConnectionMask: resolved.requiredSocketConnectionMask,
                    hiddenBySocketConnectionMask: resolved.hiddenBySocketConnectionMask,
                    overlaySockets: overlaySocketMetadata(resolved.buildSockets),
                    resourceId: `foxhole.mod.${resourceSuffix}`,
                    width: resolvedSprite.width * FOXHOLE_BOARD_SPRITE_SCALE,
                    height: resolvedSprite.height * FOXHOLE_BOARD_SPRITE_SCALE,
                    anchorX: finiteNumber(resolvedSprite.anchorX, 0.5),
                    anchorY: finiteNumber(resolvedSprite.anchorY, 0.5),
                    offsetX: finiteNumber(resolvedSprite.offsetX) * FOXHOLE_BOARD_SPRITE_SCALE,
                    offsetY: finiteNumber(resolvedSprite.offsetY) * FOXHOLE_BOARD_SPRITE_SCALE,
                    selectionPolygons: resolved.selectionPolygons ?? [],
                    lineOfSightPolygons: normalizeFoxholeSceneV2LineOfSightPolygons(resolved.lineOfSightPolygons),
                    isUpgrade: resolved.isUpgrade === true,
                    label: strings[resolved.name ?? '']?.trim() || resolved.upgradeName?.trim() || humanizeAssetId(variantId),
                } satisfies FoxholeSceneV2ModificationVariantMetadata];
            }));
            const anchor = resolveFoxholeModificationTextureAnchor({ ...slot, name: slotId }, selectionBounds,
                (asset.buildSockets ?? []).map(socket => ({ name: String(socket.name ?? socket.n ?? ''), x: socket.x, y: socket.y, rotation: socket.rotation ?? socket.r })));
            const splineEnd = resolveFoxholeEmplacementModificationSplineEnd(asset.id, { ...slot, name: slotId }, selectionBounds,
                (asset.buildSockets ?? []).map(socket => ({ name: String(socket.name ?? socket.n ?? ''), x: socket.x, y: socket.y })));
            return [slotId, {
                id: slotId, name: slotId, z: slot.z ?? null,
                componentType: slot.componentType,
                linkedSocketNames: slot.linkedSocketNames ?? [],
                blockedByModTypes: slot.blockedByModTypes ?? [],
                isLinkedToSocket: slot.isLinkedToSocket,
                blockedByModSlotNames: slot.blockedByModSlotNames ?? [],
                x: anchor.x,
                y: anchor.y,
                rotation: finiteNumber(slot.rotation) * (Math.PI / 180),
                ...(splineEnd ? { splineEnd } : {}),
                variants,
            } satisfies FoxholeSceneV2ModificationSlotMetadata];
        }));
        const renderLayers = Object.fromEntries((asset.renderLayers ?? []).flatMap((layer, layerIndex) => {
            const layerId = String(layer.i ?? '').trim().toLowerCase();
            if (!safeAssetIdPattern.test(layerId)) {
                return [];
            }
            const resourceId = addVisualResource(`${asset.id}-layer-${layerId}`, layer.u);
            if (!resourceId) {
                return [];
            }
            const visual = createVisualMetadata(resourceId, {
                width: layer.w,
                height: layer.h,
                anchorX: layer.ax ?? 0.5,
                anchorY: layer.ay ?? 0.5,
                offsetX: layer.ox ?? 0,
                offsetY: layer.oy ?? 0,
            }, sprite);
            if (!visual) {
                throw new Error(`Foxhole Scene V2 render layer metadata is incomplete: ${asset.id}/${layerId || layerIndex}`);
            }
            const nativeSurface = readNativeSplineSurface(layer.ns);
            return [[layerId, { ...visual, ...(nativeSurface ? { nativeSurface } : {}), componentTags: layer.ct ?? [] }]];
        }));
        if (/^sandbag(?:half|full)spline$/iu.test(asset.id) && !renderLayers.span) {
            const resourceId = addVisualResource(`${asset.id}-layer-span`,
                asset.variants?.default?.textureUrl
                    ?? `/foxhole/assets/types/structures/${asset.id}/${asset.id}.texture.webp`);
            const visual = resourceId ? createVisualMetadata(resourceId, {
                width: sprite.width, height: sprite.height,
                anchorX: 0.5, anchorY: 0.5, offsetX: 0, offsetY: 0,
            }, sprite) : null;
            if (visual) {
                renderLayers.span = { ...visual, componentTags: [] };
            }
        }
        (asset.conversionEntries ?? []).forEach((entry, entryIndex) => {
            const recipeId = `structure:${asset.id}:recipe:${conversionEntryOrdinal(entry, entryIndex)}`;
            productionOutputsByRecipeId[recipeId] = conversionEntryOutputs(entry);
            productionRecipesById[recipeId] = createFoxholeStatisticsRecipe(recipeId, asset.id, entry);
        });
        const cargo = createCargoMetadata(asset);
        const footprints = normalizeFoxholeSplineFootprints(asset.connector?.footprints);
        const sideSockets = resolveFoxholeConnectorSideSockets(asset.connector?.configs ?? asset.connector?.componentConfigs, asset.buildSockets, asset.id);
        const connector = asset.connector
            ? {
                pathStyle: resolveConnectorVisualPathStyle(asset.connector.pathStyle, asset.id) ?? '',
                spline: isTrenchConnector(asset.id) || asset.connector.splineComponentName === 'SplineConnector'
                    || /^sandbag(?:half|full)spline$/iu.test(asset.id)
                    || resolveConnectorBehavior(asset.id, asset.connector).trimSpan
                    || resolveConnectorBehavior(asset.id, asset.connector).mineSpline,
                ...resolveConnectorEndpointSocketNames(asset.id, asset.connector),
                ...(sideSockets.length ? { sideSockets } : {}),
                ...(footprints.length ? { footprints } : {}),
                minLengthCm: asset.connector.minLengthCm,
                maxLengthCm: asset.connector.maxLengthCm,
                minRadiusCm: asset.connector.minRadiusCm ?? asset.connector.minR,
                maxRadiusCm: asset.connector.maxRadiusCm ?? asset.connector.maxR,
                minBufferCm: asset.connector.minBufferCm ?? asset.connector.minBuffer,
                maxBufferCm: asset.connector.maxBufferCm ?? asset.connector.buffer,
                maxTargetAngleDeg: asset.connector.maxTargetAngleDeg ?? asset.connector.maxTargetAngle,
                maxArcAngleDeg: asset.connector.maxArcAngleDeg ?? asset.connector.maxArc,
                maxSlopeAngleDeg: asset.connector.maxSlopeAngleDeg ?? asset.connector.maxSlope,
                surfaceLimitsCm: asset.connector.surfaceLimitsCm,
                surfaceChecks: asset.connector.surfaceChecks,
                ...(asset.connector.behavior ? { behavior: { ...asset.connector.behavior } } : {}),
                enforceSplineModeCornerRadius: (asset.connector.enforceSplineModeCornerRadius ?? asset.connector.enforceRadius) === true,
                meshConfigs: (asset.connector.meshConfigs ?? []).map(config => ({
                    mode: String(config.mode ?? '').trim().toLowerCase(),
                    interval: Math.max(0, finiteNumber(config.interval) * 0.32),
                    startOffset: Math.max(0, finiteNumber(config.start) * 0.32),
                    endOffset: Math.max(0, finiteNumber(config.end) * 0.32),
                    ...(config.relativeLocation || (config.orientation?.applySlopeOffset && config.loc)
                        ? { relativeLocation: (config.relativeLocation ?? config.loc!).map(value => finiteNumber(value)) } : {}),
                    ...(config.orientation ? { orientation: config.orientation } : {}),
                    ...(config.materialScale ? { materialScale: config.materialScale.map(value => finiteNumber(value)) } : {}),
                })),
            } satisfies FoxholeSceneV2ConnectorMetadata
            : undefined;
        const socketMetadata = (socket: PublishedFoxholeBuildSocket) => {
            const name = String(socket.name ?? socket.n ?? '').trim();
            if (!name) {
                return [];
            }
            return [{
                name,
                x: finiteNumber(socket.x) * 0.32,
                y: finiteNumber(socket.y) * 0.32,
                ...(socket.z === undefined ? {} : { z: finiteNumber(socket.z) * 0.32 }),
                rotation: finiteNumber(socket.rotation ?? socket.r) * (Math.PI / 180),
                ...socketOrientation(socket),
                componentType: String(socket.componentType ?? socket.c ?? ''),
                breachFace: (socket.breachFace ?? socket.bf) === true,
                integrityBonus: (socket.integrityBonus ?? socket.ib) !== false,
                socketTags: (socket.socketTags ?? socket.t ?? []).flatMap(tag => {
                    const mask = finiteNumber(tag.mask ?? tag.m, Number.NaN);
                    const category = finiteNumber(tag.category ?? tag.c, Number.NaN);
                    return Number.isSafeInteger(mask) && mask > 0 && Number.isSafeInteger(category) && category > 0
                        ? [{ mask, category, ...socketTagOffset(tag), ...((tag.tag ?? tag.g) ? { tag: tag.tag ?? tag.g } : {}) }]
                        : (tag.tag ?? tag.g)
                            ? [{ mask: 0, category: 0, ...socketTagOffset(tag), tag: tag.tag ?? tag.g }]
                            : [];
                }),
            }];
        };
        const selectionAlternative = (alternative: PublishedFoxholeSprite & { sprite?: PublishedFoxholeSprite; } | undefined, fallback = sprite) => alternative
            ? {
                width: finiteNumber(alternative.sprite?.width ?? alternative.textureWidth, fallback.width) * FOXHOLE_BOARD_SPRITE_SCALE,
                height: finiteNumber(alternative.sprite?.height ?? alternative.textureHeight, fallback.height) * FOXHOLE_BOARD_SPRITE_SCALE,
                offsetX: finiteNumber(alternative.sprite?.offsetX ?? alternative.offsetX, finiteNumber(fallback.offsetX)) * FOXHOLE_BOARD_SPRITE_SCALE,
                offsetY: finiteNumber(alternative.sprite?.offsetY ?? alternative.offsetY, finiteNumber(fallback.offsetY)) * FOXHOLE_BOARD_SPRITE_SCALE,
            }
            : undefined;
        const landscapeHoles = normalizeLandscapeHoles(asset.structureVolumes);
        const landscapeCullTriangles = normalizeLandscapeCullTriangles(asset.landscapeCullTriangles);
        const waterStencils = (asset.waterStencils ?? []).flatMap(triangle => {
            if (!Array.isArray(triangle) || triangle.length !== 9
                || !triangle.every(value => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1_000_000)) return [];
            return [triangle.map(value => value * .32)];
        }).slice(0, 1024);
        const requiresFoundation = asset.bIsBuiltOnLandscape === false
            && (asset.bIsBuiltOnFoundation === true || (asset.bIsBuiltOnFoundation !== false
                && asset.isFacility === true && connector?.spline !== true
                && ['facility', 'power', 'mining', 'liquids'].includes(asset.categoryId ?? '')));
        const ranges = (asset.ranges ?? []).flatMap(range => {
            const type = String(range.type ?? range.t ?? '').trim();
            return type
                ? [{ type, codeName: range.codeName ?? range.c, x: range.x, y: range.y, rotation: range.rotation ?? range.r,
                    arc: range.arc ?? range.a, min: range.min ?? range.mn, max: range.max ?? range.mx, reach: range.reach, overlap: range.overlap ?? range.o, firingVolume: range.firingVolume ?? range.fv }]
                : [];
        });
        const sameStructureDistance = ranges.find(range => range.type === 'overlap')?.overlap;
        return [asset.id, {
            selectionPolygons: asset.selectionPolygons ?? [],
            lineOfSightPolygons: normalizeFoxholeSceneV2LineOfSightPolygons(asset.lineOfSightPolygons),
            structureVolumes: normalizeFoxholeSceneV2StructureVolumes(asset.structureVolumes, asset.connector?.configs ?? asset.connector?.componentConfigs),
            ...(landscapeHoles.length ? { landscapeHoles } : {}),
            ...(landscapeCullTriangles.length ? { landscapeCullTriangles } : {}),
            ...(waterStencils.length ? { waterStencils } : {}),
            footprintPolygons: asset.footprintPolygons ?? [],
            ...(asset.obstructionOverrideHalfExtentsCm?.length === 3 &&
                asset.obstructionOverrideHalfExtentsCm.every(n => Number.isFinite(n) && n > 0)
                ? { obstructionOverrideHalfExtentsCm: asset.obstructionOverrideHalfExtentsCm } : {}),
            ...(asset.isEmplacedWeapon ? { isEmplacedWeapon: true } : {}),
            ...(asset.requiredResourceFieldCodeName && { requiredResourceFieldCodeName: asset.requiredResourceFieldCodeName }),
            ...(asset.supportsEmplacedStructures && asset.emplacementLocation
                ? { supportsEmplacedStructures: true, emplacementLocation: asset.emplacementLocation } : {}),
            foundationBuildSurfaces: normalizeFoundationBuildSurfaces(asset.foundationBuildSurfaces),
            requiresFoundation,
            bIsBuiltOnFoundation: asset.bIsBuiltOnFoundation,
            minDistanceToSameStructureMetres: typeof sameStructureDistance === 'number' && Number.isFinite(sameStructureDistance)
                && sameStructureDistance > 0 ? sameStructureDistance : undefined,
            selectionDestroyed: relatedDestroyed?.sprite
                ? { ...selectionAlternative(relatedDestroyed, relatedDestroyed.sprite)!, selectionPolygons: relatedDestroyed.selectionPolygons ?? [] }
                : selectionAlternative(asset.destroyed),
            selectionPackaged: selectionAlternative(asset.packaged),
            label: strings[asset.name ?? '']?.trim() || humanizeAssetId(asset.codeName ?? asset.id),
            description: strings[asset.description ?? '']?.trim() || undefined,
            categoryOrder: categoryOrders.get(asset.categoryId ?? '') ?? 0,
            order: assetIndex * 10,
            localizedText: { name: asset.name, description: asset.description, category: manifest.categories?.find(category => category.id === asset.categoryId)?.name },
            browserRenderedIcon: browserImage(renderedIcon),
            browserIcon: browserImage(asset.icons?.default),
            browserPreview: browserImage(renderedIcon),
            browserAttributes: [asset.inventorySlots ? `Slots: ${Math.round(asset.inventorySlots)}` : '',
                // Native's badge uses the explicit blueprint flag. Keep the
                // separate placement-support inference above out of presentation.
                asset.bIsBuiltOnFoundation === true ? 'Requires Foundation' : '', asset.vehicleSeats?.length ? `Seats: ${asset.vehicleSeats.length}` : '',
                asset.decays ? 'Decays' : '', asset.liquidCapacity ? `Liquid: ${asset.liquidCapacity.toLocaleString('en-US')}` : '',
                (() => {
                    const fuel = (asset.fuelTanks ?? []).reduce((total, tank) => total + finiteNumber(tank.capacity ?? tank.q), 0)
                        || (asset.holdProfile?.mode === 'fuel-tank'
                            ? asset.holdProfile.capacity
                            ?? Object.values(asset.holdProfile.itemQuantityLimits ?? {}).reduce((sum, capacity) => sum + capacity, 0)
                            : 0);
                    return fuel ? `Fuel: ${fuel.toLocaleString('en-US')}` : '';
                })(),
                Math.max(asset.stockpile?.totalItemCapacity ?? 0, asset.stockpile?.totalCrateCapacity ?? 0)
                    ? `Stockpile: ${Math.max(asset.stockpile?.totalItemCapacity ?? 0, asset.stockpile?.totalCrateCapacity ?? 0).toLocaleString('en-US')}`
                    : '',
                asset.powerGridInfo?.powerDelta
                    ? `${asset.powerGridInfo.powerDelta > 0 ? '+' : ''}${Number.isInteger(asset.powerGridInfo.powerDelta / 1000)
                        ? asset.powerGridInfo.powerDelta / 1000
                        : (asset.powerGridInfo.powerDelta / 1000).toFixed(1)} MW`
                    : '',
            ].flatMap((label, index) => label
                ? [{ label, icon: ['ph:grid-nine-fill', 'ph:buildings-fill', 'ph:seat-fill',
                    'ph:shield-warning-fill', 'ph:drop-fill', 'ph:gas-pump-fill', 'ph:archive-box-fill', 'nx:lightning'][index]!,
                tone: index === 7 ? 'warning' as const : 'accent' as const }]
                : []),
            codeName: asset.codeName?.trim() || asset.id,
            category: asset.categoryId?.trim() || 'uncategorized',
            categoryLabel: categoryLabels.get(asset.categoryId ?? '') || humanizeAssetId(asset.categoryId || 'Uncategorized'),
            keywords: [...new Set([
                ...resolveFoxholeCatalogSearchAliases(asset.id, asset.codeName, asset.legacyKey),
                ...[asset.isBunker ? 'bunkers' : '', asset.isFacility ? 'facilities' : '', asset.isVehicle ? 'vehicles' : '', asset.isWorldStructure ? 'world' : '', asset.isItem ? 'items' : ''],
                asset.legacyKey ?? '',
                asset.id,
                asset.codeName?.trim() ?? '',
                humanizeAssetId(asset.codeName ?? asset.id),
                asset.categoryId?.trim() ?? '',
            ].filter(Boolean))],
            isItem: asset.isItem === true,
            supportsProduction,
            ...(asset.faction === 'c' || asset.faction === 'w' ? { faction: asset.faction } : {}),
            tier: publishedTier(asset, strings),
            techId: asset.techId ?? '',
            parentStructureId: asset.parentStructureId ?? null,
            downgradeStructureId: lowerTierById.get(asset.id) ?? null,
            upgradeStructureId: asset.upgradeStructureId,
            conversionStructureIds: [...new Set([...(asset.conversionStructureIds ?? []), ...(asset.conversionCodeNames ?? [])])],
            isVehicle: asset.isVehicle === true || asset.profileType?.trim().toLowerCase() === 'vehicleproxy',
            isBunker: asset.isBunker === true,
            isFacility: asset.isFacility === true,
            isWorldStructure: asset.isWorldStructure === true,
            isUpgrade: asset.isUpgrade === true || conversionTargets.has((asset.codeName ?? asset.id).toLowerCase()),
            hasHigherTierSibling: asset.isUpgrade !== true && (() => {
                const target = assetsById.get(asset.upgradeStructureId ?? '')
                    ?? assetsByCodeName.get((asset.upgradeStructureCodeName ?? '').toLowerCase());
                if (target && target.id !== asset.id && target.isUpgrade !== true) {
                    return true;
                }
                const tier = publishedTier(asset, strings);
                const family = (asset.codeName ?? '').replace(/T\d+$/iu, '').toLowerCase();
                const nameFamily = (strings[asset.name ?? ''] ?? '').replace(/\s*\(Tier\s+\d+\)$/iu, '').toLowerCase();
                return tier !== null && publishedAssets.some(candidate => candidate.id !== asset.id && candidate.isUpgrade !== true
                    && candidate.categoryId === asset.categoryId && (candidate.faction ?? null) === (asset.faction ?? null)
                    && (publishedTier(candidate, strings) ?? -1) > tier
                    && (family
                        ? (candidate.codeName ?? '').replace(/T\d+$/iu, '').toLowerCase() === family
                        : Boolean(nameFamily) && (strings[candidate.name ?? ''] ?? '').replace(/\s*\(Tier\s+\d+\)$/iu, '').toLowerCase() === nameFamily));
            })(),
            implicitUpgradeTier: (() => {
                const match = (asset.upgradeStructureCodeName ?? asset.upgradeStructureId ?? '').match(/T(\d+)$/iu);
                return match ? Number(match[1]) : null;
            })(),
            profileType: asset.profileType,
            production: { maxOrders: asset.maxOrders ?? null, parentStructureId: asset.parentStructureId ?? null, powerDelta: asset.powerGridInfo?.powerDelta ?? null },
            statistics: { cost: normalizeFoxholeStatisticsCost(asset.cost),
                modificationCosts: Object.fromEntries(eligibleModificationSlots.map((slot, slotIndex) => [String(slot.name ?? slotIndex),
                    Object.fromEntries(Object.entries(slot.variants ?? {}).map(([variantId, variant]) => {
                        const shared = variant.sharedModificationId ? sharedModifications[variant.sharedModificationId] : null;
                        const cost = variant.cost && Object.keys(variant.cost).length ? variant.cost : shared?.cost ?? variant.cost;
                        return [variantId, normalizeFoxholeStatisticsCost(cost)];
                    }))])), parentId: asset.parentStructureId ?? null, upgradeCodeName: asset.upgradeStructureCodeName,
                canBackfillUpgrade: asset.isUpgrade !== true && asset.isDestroyed !== true && asset.isBreached !== true,
                legacyKey: asset.legacyKey, liquidCapacity: asset.liquidCapacity, powerDelta: asset.powerGridInfo?.powerDelta,
                decays: asset.decays, decaySupplyDrain: asset.decaySupplyDrain, repairCost: asset.repairCost, inventorySlots: asset.inventorySlots,
                fuelCapacity: (asset.fuelTanks ?? []).reduce((total, tank) => total + finiteNumber(tank.capacity), 0), structuralIntegrity: asset.structuralIntegrity },
            ranges,
            overlaySockets: overlaySocketMetadata(asset.buildSockets),
            overlayRailCouplers: (asset.railCouplers ?? []).flatMap(value => {
                if (!value || typeof value !== 'object' || Array.isArray(value)) {
                    return [];
                }
                const coupler = value as Record<string, unknown>;
                const name = String(coupler.name ?? coupler.n ?? '').trim();
                return name
                    ? [{ name, componentType: 'RailCouplerUseComponent', socketTags: [],
                        x: finiteNumber(coupler.x), y: finiteNumber(coupler.y), z: finiteNumber(coupler.z),
                        rotation: finiteNumber(coupler.rotation ?? coupler.r, name === 'RearCoupler' ? 180 : 0) }]
                    : [];
            }),
            bunker: { codeName: asset.codeName?.trim() || asset.id, profileType: asset.profileType, isDestroyed: asset.isDestroyed, isBreached: asset.isBreached,
                breachable: asset.breachable, structuralGarrison: asset.structuralGarrison, maxHealth: asset.maxHealth, repairCost: asset.repairCost,
                structuralIntegrity: asset.structuralIntegrity, sockets: (asset.buildSockets ?? []).flatMap(socket => {
                    const name = String(socket.name ?? socket.n ?? '').trim();
                    return name
                        ? [{ name, x: socket.x ?? 0, y: socket.y ?? 0, z: socket.z ?? 0, rotation: socket.rotation ?? socket.r ?? 0,
                            ...socketOrientation(socket),
                            componentType: socket.componentType ?? socket.c, pipeType: socket.pipeType, integrityBonus: socket.integrityBonus ?? socket.ib,
                            breachFace: socket.breachFace ?? socket.bf, socketTags: (socket.socketTags ?? socket.t ?? []).map(tag => ({
                                mask: tag.mask ?? tag.m ?? 0, category: tag.category ?? tag.c ?? 0, ...socketTagOffset(tag), tag: tag.tag ?? tag.g,
                            })) }]
                        : [];
                }) },
            isRailVehicle: Number(asset.wheelBase ?? 0) > 0 || (asset.railCouplers?.length ?? 0) > 0,
            ...(Number.isFinite(asset.powerGridInfo?.maxConnections)
                ? { powerSocketMaxConnections: Math.max(1, Math.trunc(Number(asset.powerGridInfo!.maxConnections))) }
                : {}),
            width: sprite.width * FOXHOLE_BOARD_SPRITE_SCALE,
            height: sprite.height * FOXHOLE_BOARD_SPRITE_SCALE,
            x: finiteNumber(sprite.offsetX) * FOXHOLE_BOARD_SPRITE_SCALE,
            y: finiteNumber(sprite.offsetY) * FOXHOLE_BOARD_SPRITE_SCALE,
            canBlueprint: asset.canBlueprint === true,
            breachable: asset.breachable === true,
            structuralGarrison: asset.structuralGarrison === true,
            isDestroyed: asset.isDestroyed === true,
            isBreached: asset.isBreached === true,
            factionVariants,
            ...(primaryColor ? { defaultColorHex: primaryColor.hex } : {}),
            colorVariants,
            ...(destroyed ? { destroyed } : {}),
            ...(destroyedAsset
                ? { destroyedAssetId: destroyedAsset.id }
                : {}),
            ...(packagedStructure || packagedPallet
                ? {
                    packaged: {
                        ...(packagedStructure ? { structure: packagedStructure } : {}),
                        ...(packagedPallet ? { pallet: packagedPallet } : {}),
                    },
                }
                : {}),
            ...(cargo ? { cargo } : {}),
            ...(connector ? { connector } : {}),
            buildSockets: (asset.buildSockets ?? []).flatMap(socketMetadata),
            ...(asset.buildGhostSockets?.length ? { buildGhostSockets: asset.buildGhostSockets.flatMap(socketMetadata) } : {}),
            ...(asset.landscapeProbes?.length ? { landscapeProbes: asset.landscapeProbes } : {}),
            vehicleSeats: (asset.vehicleSeats ?? []).slice(0, 128).flatMap(value => {
                if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
                const seat = value as Record<string, unknown>;
                // Published FoxWatch seat coordinates use centimetres; omitted compact fields are zero.
                const x = Number(seat.x ?? 0) * 0.32, y = Number(seat.y ?? 0) * 0.32;
                const rotation = Number(seat.rotation ?? seat.r ?? 0) * Math.PI / 180;
                if (![x, y, rotation].every(Number.isFinite) || Math.abs(x) > 1_000_000 || Math.abs(y) > 1_000_000) return [];
                const field = (input: unknown) => typeof input === 'string' ? input.trim().slice(0, 128) : '';
                const name = field(seat.name ?? seat.n), seatType = field(seat.seatType ?? seat.t), seatDirection = field(seat.seatDirection ?? seat.d);
                return [{ ...(name ? { name } : {}), ...(seatType ? { seatType } : {}),
                    ...(seatDirection ? { seatDirection } : {}), x, y, rotation }];
            }),
            spotlights: (asset.spotlights ?? []).flatMap(value => {
                const light = readFoxholeAuthoredSpotlight(value);
                return light ? [light] : [];
            }),
            renderLayers,
            modifications,
        } satisfies FoxholeSceneV2AssetMetadata];
    }));
    resolveFoxholeStatisticsCosts(assets, productionRecipesById);
    return {
        assets,
        productionOutputsByRecipeId,
        productionRecipesById,
        bunkerDestructionWeapons: { ...(manifest.shared?.bunkerDestruction?.weapons ?? {}) },
        modificationResources: [...resources].map(([id, sourceUrl]) => ({ id, sourceUrl })),
        browserImageSources: [...browserImages.keys()],
        visualResources: [...visualResources].map(([id, sourceUrl]) => ({ id, sourceUrl })),
    };
}
