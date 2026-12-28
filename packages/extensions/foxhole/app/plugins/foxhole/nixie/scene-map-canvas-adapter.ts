import { readFoxholeMapObstacles } from '../../../utils/scene-v2-preview-assets.ts';
import { RAIL_END_SURFACE_QUERY, railTerrainBlocked } from '../../../../../../../extensions/foxhole-planner/src/connector-surfaces.ts';
import { subscribeSceneViewpointRestore } from '#nixie/plugins/nixie/scene-viewpoints.ts';
import { beginShellProgressJob, finishShellProgressJob, updateShellProgressJob } from '#nixie/utils/nixie-shell-progress-queue.ts';
import { dismissNxToast, showNxToast } from '#nixie/composables/useNxToast.ts';
import { preserveViewpointRegionCamera, consumeViewpointRegionCamera } from './map/viewpoint-region-camera.mjs';
import { createPlannerRoadTour } from './map/planner-road-tour.mjs';
import { plannerRoadTourActions, plannerRoadTourOptions, plannerRoadTourStatus } from './map/road-tour-state.ts';
import { resolveFoxholeMapFitCamera, shouldFitFoxholeSpatialRegion } from './map/camera-fit.ts';
import { foxholeWorldAssetDelivery, hasSelectedFoxholeSpatialRegion } from '#foxhole/utils/asset-delivery.ts';
import { FOXHOLE_MAP_REGIONS, FOXHOLE_REGION_HEIGHT, FOXHOLE_REGION_WIDTH, getFoxholeRegionPosition } from './map/constants.ts';
import { FoxholeRegionSceneController, regionIdForKey } from './map/region-scene-controller.mjs';
import { bakeFoxholeRegion, regionBakeAction, type FoxholeRegionBakeScale } from './map/region-bake.ts';
import { computed, shallowRef } from 'vue';
import type { NixieSceneV2CanvasContributionContext, NixieSceneV2CanvasContribution } from '#nixie/plugins/nixie/scene-v2/canvas-contributions.ts';
import { FOXHOLE_MAP_SETTING_KEYS, readFoxholeMapSettings } from './map-settings.ts';
import { getFoxholeMapRegionBillboardGroups } from './map/region-annotations.ts';
import { useNixieSettingsStore } from '#nixie/stores/settings.ts';
import { getFoxholeMapActiveBounds, FoxholeMapViewportPlugin } from './map/controller.ts';
import { FoxholeTerrainMarquee } from './terrain-marquee.ts';
import { SpatialWireframeCache } from '#nixie/plugins/nixie/scene-v2/spatial-wireframe.ts';

// Authored winter regions. Transient snow, map overlays, and custom artwork do not define climate.
const winterRegions = new Set([
    'BasinSionnachHex', 'CallumsCapeHex', 'ClansheadValleyHex', 'HomeRegionW', 'HowlCountyHex',
    'MorgensCrossingHex', 'NevishLineHex', 'ReachingTrailHex', 'SpeakingWoodsHex', 'WeatheredExpanseHex',
]);

/** Reuse the complete War map on the ECS-owned viewport; no copied scene graph. */
export function createFoxholeSceneMapCanvas(context: NixieSceneV2CanvasContributionContext): NixieSceneV2CanvasContribution {
    const active = shallowRef(true);
    const terrainMarquee = new FoxholeTerrainMarquee();
    let lastSpatialRegion: string | null = null;
    const settingsStore = useNixieSettingsStore();
    // Frame callbacks share one reactive snapshot; Pinia action reads allocate.
    const mapSettings = computed(() => readFoxholeMapSettings(context.runtime.projectStore.sceneProperties, id => settingsStore.getValueOr(id, undefined)));
    const activeBounds = computed(() => {
        const settings = mapSettings.value;
        if (!settings.enabled) return null;
        const bounds = getFoxholeMapActiveBounds(settings);
        return { minX: bounds.left, minY: bounds.top, maxX: bounds.right, maxY: bounds.bottom };
    });
    const frameBounds = computed(() => {
        const settings = mapSettings.value;
        if (!settings.enabled || !settings.regionKeys.length || !settings.background) return activeBounds.value;
        const bounds = getFoxholeMapActiveBounds({ ...settings, background: false });
        return { minX: bounds.left, minY: bounds.top, maxX: bounds.right, maxY: bounds.bottom };
    });
    // Both orthographic and perspective views use the same spatial map geometry.
    const placementMapVisible = () => context.viewMode() !== 'flat' && mapSettings.value.enabled && mapSettings.value.worldMapVisible;
    const flatWorldBounds = computed(() => {
        const bounds = activeBounds.value;
        const settings = mapSettings.value;
        if (!bounds || !settings.background || !settings.regionKeys.length) return bounds;
        const background = getFoxholeMapActiveBounds({ ...settings, regionKeys: [] });
        return { minX: Math.min(bounds.minX, background.left), minY: Math.min(bounds.minY, background.top),
            maxX: Math.max(bounds.maxX, background.right), maxY: Math.max(bounds.maxY, background.bottom) };
    });
    const spatialRegions = computed(() => {
        const { regionKeys, devMultiRegion3d } = mapSettings.value;
        if (!regionKeys.length || (!devMultiRegion3d && regionKeys.length !== 1)) return [];
        return FOXHOLE_MAP_REGIONS.filter(region => (!region.standalone || hasSelectedFoxholeSpatialRegion(region.key)) && regionKeys.includes(region.key));
    });
    const visibleSpatialRegions = computed(() => mapSettings.value.worldMapVisible ? spatialRegions.value : []);
    const auroraRegions = computed(() => spatialRegions.value
        .filter(region => winterRegions.has(region.key))
        .map(region => ({ id: regionIdForKey(region.key), center: getFoxholeRegionPosition(region) })));
    const standalonePreview = computed(() => FOXHOLE_MAP_REGIONS.some(region => region.standalone && !hasSelectedFoxholeSpatialRegion(region.key) && mapSettings.value.regionKeys.includes(region.key)));
    let worldProgressJobId: string | null = null;
    let worldProgressErrorToastId: string | null = null;
    let worldProgressErrorKey: string | null = null;
    let worldProgressWaitTimer: ReturnType<typeof setTimeout> | null = null;
    let worldProgressWaitToastId: string | null = null;
    let worldProgressWaitToastRetryable: boolean | null = null;
    let worldProgressWaitToastSubject: string | null = null;
    let worldProgressCanRetry = false;
    let worldProgressLoadIdentity: string | null = null;
    let lastProgressDetail: string | null = null;
    let worldProgressSubject = 'World Map';
    let world: FoxholeRegionSceneController;
    let worldRetirement: Promise<unknown> = Promise.resolve();
    let worldRetirementPending = false;
    let worldRetirementStatus: 'waiting' | 'idle' | null = null;
    let destroyed = false;
    const retireWorld = () => {
        const retired = world;
        retired.destroy();
        // All prior controller generations must drain too, even if catalogs
        // change repeatedly before an earlier generation has stopped.
        const barrier = Promise.all([worldRetirement, retired.whenDisposed()]);
        worldRetirement = barrier;
        worldRetirementPending = true;
        worldRetirementStatus = null;
        void barrier.then(() => {
            if (!destroyed && worldRetirement === barrier) worldRetirementPending = false;
        });
    };
    const clearWorldProgressWait = () => {
        if (worldProgressWaitTimer !== null) clearTimeout(worldProgressWaitTimer);
        if (worldProgressWaitToastId) dismissNxToast(worldProgressWaitToastId);
        worldProgressWaitTimer = null;
        worldProgressWaitToastId = null;
        worldProgressWaitToastRetryable = null;
        worldProgressWaitToastSubject = null;
    };
    const showWorldProgressWait = () => {
        if (!worldProgressJobId || worldProgressWaitToastId) return;
        const owner = world, jobId = worldProgressJobId, retryable = worldProgressCanRetry;
        let toastId: string | null = null;
        toastId = showNxToast({
            kind: 'warning', title: 'World Map Still Loading', persistent: true,
            message: retryable
                ? `${worldProgressSubject} is taking longer than expected. Select to retry loading; it may wait for the previous load to stop.`
                : `${worldProgressSubject} is taking longer than expected. The map is still loading.`,
            ...(retryable ? {
                actionLabel: 'Retry Loading',
                onClick: () => {
                    if (!toastId || worldProgressWaitToastId !== toastId || world !== owner || worldProgressJobId !== jobId || !worldProgressCanRetry) return false;
                    worldProgressWaitToastId = null;
                    worldProgressWaitToastRetryable = null;
                    worldProgressWaitToastSubject = null;
                    owner.retryLoading();
                    scheduleWorldProgressWait();
                },
            } : {}),
        });
        worldProgressWaitToastId = toastId || null;
        worldProgressWaitToastRetryable = worldProgressWaitToastId ? retryable : null;
        worldProgressWaitToastSubject = worldProgressWaitToastId ? worldProgressSubject : null;
    };
    const scheduleWorldProgressWait = () => {
        if (!worldProgressJobId || worldProgressWaitTimer !== null || worldProgressWaitToastId) return;
        const owner = world, jobId = worldProgressJobId;
        // Only warn after a full minute without a new phase or progress count.
        worldProgressWaitTimer = setTimeout(() => {
            worldProgressWaitTimer = null;
            if (!worldProgressJobId || worldProgressJobId !== jobId || world !== owner) return;
            showWorldProgressWait();
        }, 60_000);
    };
    const clearWorldProgressError = () => {
        if (worldProgressErrorToastId) dismissNxToast(worldProgressErrorToastId);
        worldProgressErrorToastId = null;
        worldProgressErrorKey = null;
    };
    const reportWorldProgress = (status: { phase?: string; region?: string; error?: string; retryableLoading?: boolean; retryableFailed?: boolean; selectionGeneration?: number; progress?: { completed: number; total: number; unit: string; }; }) => {
        const reportedPhase = status.phase?.trim() ?? '';
        // This initial phase also includes local cache and manifest work.
        const phase = reportedPhase === 'Downloading Region' ? 'Loading region data…' : reportedPhase;
        const region = status.region ? FOXHOLE_MAP_REGIONS.find(item => regionIdForKey(item.key) === status.region) : undefined;
        const subject = region?.name || 'World Map';
        worldProgressSubject = subject;
        worldProgressCanRetry = status.retryableLoading === true;
        if (phase && phase !== 'idle' && phase !== 'Ready' && phase !== 'error') {
            const identity = Number.isSafeInteger(status.selectionGeneration)
                ? `selection:${status.selectionGeneration}` : `region:${status.region || ''}`;
            if (worldProgressLoadIdentity !== null && worldProgressLoadIdentity !== identity) clearWorldProgressWait();
            worldProgressLoadIdentity = identity;
        }
        const reason = typeof status.error === 'string' ? status.error.replace(/\s+/g, ' ').trim().slice(0, 240) : '';
        // A region can fail while another is still loading. Keep both the
        // error and the independent progress visible until recovery.
        const failed = phase === 'error' || (!!phase && phase !== 'idle' && phase !== 'Ready' && !!reason);
        if (failed) {
            const retryable = status.retryableFailed === true;
            const key = `${subject}\0${reason}\0${retryable}`;
            if (!worldProgressErrorToastId || worldProgressErrorKey !== key) {
                clearWorldProgressError();
                const owner = world;
                let toastId: string | null = null;
                toastId = showNxToast({
                    kind: 'error', title: retryable ? 'World Map Load Failed' : 'World Map Content Failed', persistent: true,
                    message: `${retryable ? subject : `Some ${subject} content`} could not load${reason ? `: ${reason.replace(/[.!?]$/, '')}` : ''}.${retryable ? ' Select to retry available regions.' : ''}`,
                    ...(retryable ? {
                        actionLabel: 'Retry',
                        onClick: () => {
                            if (!toastId || worldProgressErrorToastId !== toastId || world !== owner) return false;
                            worldProgressErrorToastId = null;
                            worldProgressErrorKey = null;
                            owner.retryFailed();
                        },
                    } : {}),
                });
                worldProgressErrorToastId = toastId || null;
                worldProgressErrorKey = worldProgressErrorToastId ? key : null;
            }
        } else {
            clearWorldProgressError();
        }
        if (!phase || phase === 'idle' || phase === 'Ready' || phase === 'error') {
            clearWorldProgressWait();
            worldProgressLoadIdentity = null;
            lastProgressDetail = null;
            if (worldProgressJobId) finishShellProgressJob(worldProgressJobId);
            worldProgressJobId = null;
            return;
        }
        const progress = status.progress;
        const measurable = progress && ['asset records', 'layers', 'regions', 'terrain textures', 'surface geometry assets'].includes(progress.unit)
            && Number.isInteger(progress.completed) && Number.isInteger(progress.total)
            && progress.total > 0 && progress.completed >= 0 && progress.completed <= progress.total;
        const title = measurable
            ? progress.unit === 'layers' ? `Loading ${subject} Layers` : progress.unit === 'regions' ? `Loading ${subject} Regions` : progress.unit === 'terrain textures' ? `Loading ${subject} Terrain Textures` : progress.unit === 'surface geometry assets' ? `Preparing ${subject} Surface Geometry` : `Preparing ${subject} Cache`
            : `Loading ${subject}`;
        const currentFile = measurable ? `${phase} · ${progress.completed}/${progress.total} ${progress.unit}` : phase;
        // Layer batches report their within-layer counts in the phase text.
        if (currentFile !== lastProgressDetail) {
            clearWorldProgressWait();
            lastProgressDetail = currentFile;
        }
        const processed = measurable ? progress.completed : 0;
        const total = measurable ? progress.total : 0;
        const percent = measurable ? Math.round(processed / total * 100) : null;
        if (!worldProgressJobId) {
            worldProgressJobId = beginShellProgressJob({
                kind: 'foxhole-world-load', title, currentFile, processed, total, percent, cancellable: false,
            });
        } else {
            updateShellProgressJob(worldProgressJobId, { title, currentFile, processed, total, percent });
        }
        if (worldProgressWaitToastId && (worldProgressWaitToastRetryable !== worldProgressCanRetry || worldProgressWaitToastSubject !== worldProgressSubject)) {
            dismissNxToast(worldProgressWaitToastId);
            worldProgressWaitToastId = null;
            worldProgressWaitToastRetryable = null;
            worldProgressWaitToastSubject = null;
            showWorldProgressWait();
        }
        scheduleWorldProgressWait();
    };
    let delivery = foxholeWorldAssetDelivery();
    const worldOptions = () => ({
        // Scene time of day owns the shared sky; a region must not install Noon Sky.
        manageEnvironment: false,
        onStatus: reportWorldProgress,
        baseUrl: delivery?.baseUrl ?? '',
        indexLoader: delivery?.loadIndex ?? (async () => {throw new Error('No selected world catalog.');}),
        loadRegion: async (options: Parameters<typeof import('@nixiejs/foxhole-world')['loadCompactRegion']>[0]) => {
            const wireframe = options.wireframe ? new SpatialWireframeCache() : undefined;
            const world = await import('@nixiejs/foxhole-world');
            const scene = await world.loadCompactRegion({
                ...options, wireframeGeometry: wireframe ? source => wireframe.get(source) : undefined,
                scheduleModelTask: context.scheduleModelTask, renderer: context.app.renderer,
                prepareTerrain: async source => {
                    if (context.prepareTextureSource) await context.prepareTextureSource(source);
                    else if ('gpu' in context.app.renderer) context.app.renderer.texture.initSource(source);
                },
                onSceneCreated: scene => {
                    if (wireframe) scene.root.once('destroyed', () => wireframe.clear());
                    options.onSceneCreated?.(scene);
                },
            });
            scene.prepareFirstFrame?.(context.app.renderer);
            return scene;
        },
    });
    const createWorld = () => {
        const controller = new FoxholeRegionSceneController({ ...worldOptions(), deferTerrainDetail: true, previewConcurrency: 6 });
        controller.cullOffscreenPasses = true;
        return controller;
    };
    world = createWorld();
    const roadTour = import.meta.dev && context.cameraPose && context.setCameraPose ? createPlannerRoadTour({
        canvas: context.app.canvas,
        getRegions: () => world.tourRegions().map(record => ({ ...record,
            label: FOXHOLE_MAP_REGIONS.find(region => regionIdForKey(region.key) === record.id)?.name ?? record.id })),
        getOptions: () => plannerRoadTourOptions.value,
        readPose: context.cameraPose, writePose: context.setCameraPose, setCameraShake: context.setCameraShake, walkingCamera: context.walkingCamera, setWalkingCamera: context.setWalkingCamera, setWalkingBob: context.setWalkingBob, requestWalkingPointer: context.requestWalkingPointer, releaseWalkingPointer: context.releaseWalkingPointer, viewMode: context.viewMode,
        onStatus: status => { plannerRoadTourStatus.value = status; },
    }) : null;
    if (roadTour) plannerRoadTourActions.value = roadTour;
    const unsubscribeViewpoints = subscribeSceneViewpointRestore(context.runtime, settings => {
        roadTour?.stop();
        if (plannerRoadTourStatus.value.shaking) roadTour?.toggleCameraShake();
        preserveViewpointRegionCamera(context.runtime, String(settings[FOXHOLE_MAP_SETTING_KEYS.regionKeys] ?? ''));
    });
    const plugin = new FoxholeMapViewportPlugin(context.viewport, {
        viewport: context.viewport,
        project: context.runtime.project,
        projectStore: context.runtime.projectStore,
        getSceneNodeCount: context.nodeCount,
        getZoom: context.zoom,
        resolveMapIconAsset: point => world.mapAssetAt(point.x, point.y),
        manualPresentation: true,
        isSpatialView: () => context.viewMode() !== 'flat',
        needsSpatialWorldData: () => context.viewMode() !== 'flat' && visibleSpatialRegions.value.length > 0,
        flatTerrainOverlays: () => context.viewMode() === 'flat' || !mapSettings.value.worldMapVisible,
        session: {
            appRef: shallowRef(context.app),
            sceneLayerRef: shallowRef(context.before),
            sceneViewActive: active,
            federatedHitTestingPaused: computed(context.interacting),
            pointerTrackerRef: { value: { pointer: computed(() => ({ world: context.pointer() })) } },
            setGridOverlayRenderingSuppressed: context.suppressGrid,
            cameraTo: options => {
                if (!options?.position) return;
                const settings = mapSettings.value;
                if (context.viewMode() !== 'flat' && settings.regionKeys.length > 0) {
                    const camera = resolveFoxholeMapFitCamera(getFoxholeMapActiveBounds({ ...settings, background: false }), context.app.screen);
                    context.cameraTo(camera.position, camera.scale);
                } else context.cameraTo(options.position, options.scale);
            },
        },
    });
    let bakeController: AbortController | null = null;
    const bake = async (scale: FoxholeRegionBakeScale, supersample = false, regionKey?: string, signal?: AbortSignal, onStage?: (stage: string) => void) => {
        const preferences = mapSettings.value;
        const settings = regionKey ? { ...preferences, terrainSurface: 'native' as const,
            worldLayers: Object.fromEntries(Object.keys(preferences.worldLayers).map(key => [key, true])) as typeof preferences.worldLayers } : preferences;
        const selectedKey = regionKey ?? (settings.regionKeys.length === 1 ? settings.regionKeys[0] : null);
        const region = FOXHOLE_MAP_REGIONS.find(candidate => candidate.key === selectedKey
            && (regionKey || !candidate.standalone || hasSelectedFoxholeSpatialRegion(candidate.key)));
        if (destroyed || bakeController || !settings.enabled || !region || !foxholeWorldAssetDelivery()) {
            throw new Error('Select one map region with world assets to bake.');
        }
        const controller = new AbortController();
        bakeController = controller;
        try {
            const source = {
                id: regionIdForKey(region.key),
                position: getFoxholeRegionPosition(region),
                terrainMapImage: settings.terrainSurface === 'map' ? plugin.getSpatialMapImage?.(region.key) : null,
                warState: plugin.getSpatialWarState(region.key),
                planningOverlays: { waterOverlays: settings.waterOverlays },
            };
            const selected = foxholeWorldAssetDelivery();
            if (!selected) throw new Error('No selected world catalog.');
            const result = await bakeFoxholeRegion(context.app.renderer, {
                ...worldOptions(), baseUrl: selected.baseUrl, indexLoader: selected.loadIndex,
                // A full bake reads each region once and should not fill the interactive cache.
                loadRegion: options => worldOptions().loadRegion({ ...options, retainCompactAssets: !regionKey }),
            }, settings, source, signal ? AbortSignal.any([signal, controller.signal]) : controller.signal, scale, supersample, onStage);
            controller.signal.throwIfAborted();
            return { ...result, filename: region.textureKey + (scale === 0.5 ? '-1024x888.png' : scale === 2 ? '-4096x3552.png' : '.png') };
        } finally {
            bakeController = null;
        }
    };
    regionBakeAction.value = Object.assign(bake, {
        cacheInputs: (key: string) => JSON.stringify([
            'rock-snow-material-v4',
            mapSettings.value,
            getFoxholeRegionPosition(FOXHOLE_MAP_REGIONS.find(region => region.key === key)!),
            plugin.getSpatialWarState(key),
            context.app.renderer.name,
        ]),
    });
    return {
        documentRendererIds: ['planning-map', 'planning-grid'],
        ownsViewportConstraints: true,
        updatePresentation: () => plugin.updatePresentation(),
        flatGridLayer: () => mapSettings.value.enabled ? plugin.boardGridLayer : null,
        hoverPresentation: (source, point) => plugin.hoverPresentation(source, point),
        get root() { return plugin.presentationRoot; },
        navigationBounds() {
            const settings = mapSettings.value;
            if (context.viewMode() === '3d' || !settings.enabled || !settings.background || !settings.lockCameraToMap) return null;
            return activeBounds.value;
        },
        updateSpatialPresentation({ view, mode, deltaMS }) {
            if (destroyed) return;
            // Planning artwork and region bounds exist before remote world delivery.
            // Handle the region once, before world delivery can change the view.
            const settings = mapSettings.value;
            const regions = visibleSpatialRegions.value;
            const selection = spatialRegions.value.map(region => region.key).sort().join('|');
            const viewpointCamera = consumeViewpointRegionCamera(context.runtime, selection);
            if (settings.enabled && selection && mode !== 'flat' && selection !== lastSpatialRegion) {
                const viewport = context.app.screen;
                if (viewpointCamera) {
                    lastSpatialRegion = selection;
                } else if (viewport?.width >= 2 && viewport.height >= 2) {
                    const orbitTarget = mode === '3d' ? context.cameraPose?.()?.target : null;
                    const cameraCenter = mode === '3d'
                        ? (orbitTarget ? { x: orbitTarget.x, y: -orbitTarget.y } : null)
                        : context.viewport.center;
                    if (shouldFitFoxholeSpatialRegion(context.nodeCount(), cameraCenter,
                        spatialRegions.value.map(getFoxholeRegionPosition), FOXHOLE_REGION_WIDTH, FOXHOLE_REGION_HEIGHT)) {
                        const camera = resolveFoxholeMapFitCamera(getFoxholeMapActiveBounds({ ...settings, background: false }), viewport);
                        context.cameraTo(camera.position, camera.scale);
                    }
                    lastSpatialRegion = selection;
                }
            }
            if (!settings.enabled || !selection) lastSpatialRegion = null;
            // Flat and fixed top-down views share the host's planar camera.
            // Remember the region already being viewed so entering a spatial
            // mode does not replace a user's pan/zoom with another region fit.
            else if (mode === 'flat') lastSpatialRegion = selection;
            const selected = foxholeWorldAssetDelivery();
            if (!selected) {
                if (delivery) {retireWorld(); delivery = null; world = createWorld(); roadTour?.stop();}
                return;
            }
            if (selected.revision !== delivery?.revision) {
                retireWorld();
                delivery = selected;
                world = createWorld();
                roadTour?.stop();
            }
            // Keep the replacement dormant until old scene resources and
            // shared-work reservations are fully retired.
            if (worldRetirementPending) {
                const status = settings.enabled && regions.length && mode !== 'flat' ? 'waiting' : 'idle';
                if (worldRetirementStatus !== status) {
                    worldRetirementStatus = status;
                    reportWorldProgress({ phase: status === 'waiting' ? 'Waiting for the previous map to stop\u2026' : 'idle' });
                }
                return;
            }
            worldRetirementStatus = null;
            world.sync({ view, mode, deltaMS, wind: context.wind?.(), settings: { ...settings, regionKeys: regions.map(region => region.key) }, regions: regions.map(region => ({
                id: regionIdForKey(region.key), position: getFoxholeRegionPosition(region), terrainMapImage: settings.terrainSurface === 'map' ? plugin.getSpatialMapImage?.(region.key) : null, warState: plugin.getSpatialWarState(region.key), planningOverlays: { ...plugin.getSpatialPlanningOverlays?.(region.key), waterOverlays: settings.waterOverlays },
            })) });
            if (settings.enabled && settings.grid) {
                plugin.updateGridCamera(mode === '3d' ? view : null, (x, y) => Math.max(0, world.sampleGround(x, y) ?? 0));
            }
            roadTour?.update(deltaMS);
        },
        spatialGroundVisible() {
            const settings = mapSettings.value;
            // Selected regions own the ground even while loading or hidden.
            // Disabling Terrain must not reveal the editor's camera-following floor.
            return !settings.enabled || context.viewMode() === 'flat' || visibleSpatialRegions.value.length === 0;
        },
        auroraAt(x, y) {
            if (!mapSettings.value.enabled || !mapSettings.value.worldMapVisible || !mapSettings.value.worldLayers.terrain || context.viewMode() !== '3d') return 0;
            let strength = 0;
            for (const { id, center } of auroraRegions.value) {
                if (!world.records.get(id)?.scene) continue;
                const north = Math.abs(y - center.y) / (FOXHOLE_REGION_HEIGHT / 2);
                const east = Math.abs(x - center.x) / (FOXHOLE_REGION_WIDTH / 2);
                const edge = 1 - Math.max(north, east + north / 2);
                strength = Math.max(strength, Math.min(1, edge * 20));
            }
            return strength;
        },
        placementSites: () => mapSettings.value.enabled && mapSettings.value.worldMapVisible ? plugin.getHarvestSites() : [],
        placementRevision() {
            if (!mapSettings.value.enabled || !mapSettings.value.worldMapVisible) return '';
            let revision = plugin.harvestRevision ? 'fields:' + plugin.harvestRevision + ';' : '';
            if (!placementMapVisible()) return revision;
            const ground = world.groundRevision;
            if (ground !== undefined) revision += 'ground:' + ground + ';';
            for (const [id, record] of world.records) {
                if (record.scene?.placementReady) revision += id + (record.scene.placementRevision || '') + ';';
            }
            return revision;
        },
        intersectsRoad(polygon) {
            if (!placementMapVisible()) return false;
            for (const record of world.records.values()) {
                if (record.scene?.intersectsRoad?.(polygon)) return true;
            }
            return false;
        },
        blocksPlacement(polygon, subjectKind?: string) {
            if (!placementMapVisible()) return false;
            if (subjectKind === RAIL_END_SURFACE_QUERY) return railTerrainBlocked(polygon, (x, y) => world.sampleTerrain(x, y));
            for (const record of world.records.values()) {
                if (record.scene?.blocksPlacement?.(polygon, readFoxholeMapObstacles(), subjectKind)) return true;
            }
            return false;
        },
        groundAvailable: () => world.active,
        overlayRevision() {
            let revision = '';
            for (const [id, record] of world.records) revision += id + ':' + (record.scene?.roadRevision ?? 0) + ';';
            return revision;
        },
        overlayElevation(x: number, y: number) {
            for (const record of world.records.values()) {
                const height = record.scene?.sampleRoad?.(x, y);
                if (height != null) return height;
            }
            return null;
        },
        groundElevation: (x, y) => world.sampleGround(x, y),
        selectionGroundElevation: (x, y) => world.sampleGround(x, y, true),
        groundRevision: () => world.groundRevision,
        groundMaximum: () => world.groundMaximum,
        groundHeightRange: (minX, minY, maxX, maxY) => world.groundHeightRange(minX, minY, maxX, maxY),
        terrainMarquee(cutouts, work, signal) {
            const source = world.terrainMarqueeSource();
            const revision = world.groundRevision;
            return source && revision !== undefined ? terrainMarquee.query(source, revision, frameBounds.value, cutouts, work, signal) : null;
        },
        terrainElevation: (x, y) => world.sampleTerrain(x, y),
        waterElevation: (x, y) => world.sampleWater(x, y),
        updateWaterStencils: triangles => world.setWaterStencils(triangles),
        updateGroundCutouts: volumes => world.setGroundCutouts(volumes),
        spatialLayers() {
            const root = plugin.presentationRoot;
            if (!root?.visible || root.destroyed) return [];
            const settings = mapSettings.value;
            const hideMapArt = settings.worldMapVisible && settings.solidMap && !standalonePreview.value && context.viewMode() !== 'flat';
            const showWorld = settings.worldMapVisible && world.active;
            const clip = settings.cropEnabled && settings.cropWidth > 0 && settings.cropHeight > 0
                ? { minX: settings.cropX, minY: settings.cropY, maxX: settings.cropX + settings.cropWidth, maxY: settings.cropY + settings.cropHeight }
                : undefined;
            const billboardLabels = new Set(['foxhole-map-labels', 'foxhole-map-major-labels', 'foxhole-map-minor-labels',
                'foxhole-map-live-icons', 'foxhole-map-victory-base-badges', 'foxhole-map-casualty-labels', 'foxhole-map-grid']);
            const pixelScale = context.zoom();
            const summaries = new Set(['foxhole-map-victory-base-badges', 'foxhole-map-casualty-labels']);
            return root.children.filter(child => child !== root.mask && (!hideMapArt || !['foxhole-map-regions', 'foxhole-map-background'].includes(child.label)) && (context.viewMode() === 'flat' || child.label !== 'foxhole-map-background') && (!showWorld || !['foxhole-map-regions', 'foxhole-map-background', 'foxhole-map-borders', 'foxhole-map-frontlines', 'foxhole-map-subregions'].includes(child.label))).map(content => ({
                content, liveGraphics: content.label === 'foxhole-map-borders', billboard: billboardLabels.has(content.label), billboardElevation: context.viewMode() === '3d' && billboardLabels.has(content.label) ? (x: number, y: number) => Math.max(0, world.sampleGround(x, y) ?? 0) : undefined, screenSizedBillboards: context.viewMode() === '3d' && billboardLabels.has(content.label) && !summaries.has(content.label), hoverable: content.label === 'foxhole-map-live-icons', pixelScale, clip,
                // Warm 2.5D keeps the layout ready for the first 3D display frame.
                billboardGroups: context.viewMode() !== 'flat' && summaries.has(content.label) ? getFoxholeMapRegionBillboardGroups(content) : undefined,
            }));
        },
        frameBounds: () => frameBounds.value,
        worldBounds: () => context.viewMode() === 'flat' ? flatWorldBounds.value : frameBounds.value,
        diagnostics() {
            const cells = world.streamingStats(), terrain = world.terrainStats();
            return [
                ...(world.diagnostics?.() ?? []),
                ...(roadTour?.diagnostics?.() ?? []),
                `map cells:${cells.resident}  loading:${cells.loading}  available:${cells.total}`,
                `terrain chunks:${terrain.visible}/${terrain.chunks}  detail:${terrain.detail}  draws:${terrain.draws}`,
                `terrain:${terrain.triangles.toLocaleString()} tris  geometry:${(terrain.bytes / 1048576).toFixed(1)} MiB (CPU arrays)`,
                `terrain builds:${terrain.pending} pending  errors:${terrain.errors}`,
            ];
        },
        destroy() {
            terrainMarquee.destroy();
            bakeController?.abort();
            if (regionBakeAction.value === bake) regionBakeAction.value = null;
            unsubscribeViewpoints();
            roadTour?.destroy();
            if (plannerRoadTourActions.value === roadTour) {
                plannerRoadTourActions.value = null;
                plannerRoadTourStatus.value = { ...plannerRoadTourStatus.value, attached: false, canRun: false, canShake: false, shaking: false, walking: false, mouseCaptured: false, canWalk: false };
            }
            destroyed = true;
            world.destroy();
            reportWorldProgress({ phase: 'idle' });
            active.value = false;
            plugin.destroy();
            context.suppressGrid(false);
        },
    };
}
