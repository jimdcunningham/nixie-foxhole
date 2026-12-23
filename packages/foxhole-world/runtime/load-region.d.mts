import type { Renderer, TextureSource, Texture } from 'pixi.js';
import type { Container3D, Geometry3D, Pass3D } from '@pixi/3d';
import type { RegionGroundSurfaceSource } from './region-ground-surface.mjs';
export type { RegionGroundSurfaceSource } from './region-ground-surface.mjs';
/** Wire transfer observations for adaptive terrain; missing timing remains unknown. */
export type TerrainTransferObservation = { id: string; kind: 'observed'; bytes: number; } | { id: string; kind: 'http-cache'; bytes: 0; } | { id: string; kind: 'unknown'; };
export interface TerrainTransferMetrics { events: TerrainTransferObservation[]; bytes: number; observed: number; unknown: number; cached: number; }
export interface BakedResource { path: string; hash: string; bytes: number; }
export interface BakedRegionEntry {
    id: string;
    key?: string;
    manifest: BakedResource;
    terrainPreview?: BakedResource;
    terrainPreviewResources?: Record<string, { resource: BakedResource; codec: string }>;
    terrainPreviewResourcesRef?: BakedResource;
    resources?: BakedResource[];
    downloadBytes: number;
}
export interface BakedRegion {
    readonly placementReady?: boolean;
    readonly placementRevision?: number;
    readonly roadRevision?: number | string;
    sampleRoad?(x: number, y: number): number | null;
    intersectsRoad?(polygon: readonly { x: number; y: number }[]): boolean;
    blocksPlacement?(polygon: readonly { x: number; y: number }[], assets?: ReadonlyMap<string, { footprintPolygons?: readonly { shape: readonly number[] }[] }>, subjectKind?: string): boolean;
    root: Container3D;
    refineTerrain?(): Promise<void>;
    passes: Pass3D[];
    sharedPasses?: Record<string, Pass3D>;
    combinedPasses?: Record<string, Pass3D>;
    metrics: { loadProfile?: Record<string, { calls: number; totalMs: number; maxMs: number }>; resident?: boolean; foliageLod?: boolean; waterReflections?: boolean; vegetationShadows?: boolean; vegetationWind?: boolean; ambientOcclusion?: boolean; vegetationDensity?: 'full' | 'reduced' | 'minimal'; adaptiveStreaming?: boolean; modelLod?: boolean; terrainLod?: boolean; adaptiveTextures?: boolean; frustumCulling?: boolean; progressive?: boolean; terrainGeometry?: { step: number; triangles: number; bytes: number; pending: boolean; error: string | null; chunks?: number; visibleChunks?: number; detailChunks?: number; draws?: number; residentTriangles?: number; budget?: { limitBytes: number; baseBytes: number; detailBytes: number; pendingBytes: number; totalBytes: number; evictions: number; denied: number; coarseOverBudget: boolean; }; }; /** Legacy incomplete measurement. */ downloadBytes: number; terrainTransfers?: TerrainTransferMetrics; cacheHits: number; cacheMisses: number; cacheWriteFailures: number; readyMs: number; firstVisibleMs?: number; revealedBatches?: number; layers?: { key: string; loaded: boolean; requested: boolean; loading: boolean; error?: string; }[]; };
    update(options: { wind?: { directionDeg: number; strength: number; }; time?: number; deltaMS?: number; camera?: { position: number[]; height: number; fov: number; orthographicHeight?: number | null; planes?: ArrayLike<number>; }; }): void;
    whenLayersReady?(): Promise<void>;
    setShellEdges?(visible: boolean[]): void;
    setWarState?(state?: { items?: readonly unknown[]; } | null): void;
    setTerrainMapImage?(loader?: () => Promise<Texture | null>): Promise<boolean>;
    setPlanningOverlays?(options: { waterOverlays?: boolean; rdz?: boolean; topo?: boolean; borders?: boolean; divisions?: boolean; faction?: boolean; grid?: boolean; gridCell?: number[] | null; front?: boolean; hotspots?: boolean; baseRings?: number[][]; frontImage?: Uint8Array | Uint8ClampedArray | null; heatImage?: Uint8Array | Uint8ClampedArray | null; heatAlpha?: number; }): void;
    setModelLights?(enabled: boolean): void;
    setWaterReflections?(enabled: boolean): void;
    prepareWaterSurfaceDepth?(view: import('@pixi/3d').View3D): void;
    prepareWindShadows?(view: import('@pixi/3d').View3D): void;
    setVegetationWind?(enabled: boolean): void;
    setVegetationShadows?(enabled: boolean): void;
    setAmbientOcclusion?(enabled: boolean): void;
    setFrustumCulling?(enabled: boolean): void;
    setLayers?(layers?: Partial<Record<'terrain' | 'building' | 'structures' | 'rocks' | 'trees' | 'vegetation' | 'infrastructure' | 'roads' | 'decals' | 'puddles' | 'water' | 'effects' | 'shell', boolean>>): void;
    createRoadTour?(): Promise<{ state: string; speed: number; view: string; viewStyle: string; pose: { position: number[]; target: number[]; }; start(pose: { position: number[]; target: number[]; }): boolean; next(pose: { position: number[]; target: number[]; }): boolean; pause(): void; stop(): void; update(seconds: number): { position: number[]; target: number[]; }; snapshot(): Record<string, unknown>; }>;
    mapAssetsAt?(x: number, y: number): string[];
    sampleGround?(x: number, y: number): number | null;
    sampleWater?(x: number, y: number, minimum?: number): number | null;
    groundHeightRange?(minX: number, minY: number, maxX: number, maxY: number, terrainEnabled?: boolean, waterEnabled?: boolean):
        { min: number; max: number; } | null | undefined;
    setContourLabels?(labels: readonly {x: number; z: number; level: number; radius: number}[]): void;
    contourTiles?(): Iterable<() => readonly { x: number; y: number; z: number; level: number; dx: number; dz: number; }[]> | undefined;
    terrainMarqueeSource?(terrainEnabled: boolean, waterEnabled: boolean): RegionGroundSurfaceSource | null;
    setWaterStencils?(triangles: readonly (readonly (readonly number[])[])[]): void;
    setGroundCutouts?(volumes: readonly (readonly (readonly number[])[])[]): void;
    prepareFirstFrame?(renderer: Renderer): void;
    whenDisposed?(): Promise<void>;
    destroy(): void;
}
export function loadBakedRegion(options: { baseUrl: string; entry: BakedRegionEntry; signal?: AbortSignal; renderer?: Renderer; prepareTerrain?: (source: TextureSource) => void | Promise<void>; frame?: { x: number; y: number; scale: number; }; onProgress?: (state: { phase: string; downloadBytes: number; }) => void; }): Promise<BakedRegion>;

export type PreparingRegion = Omit<BakedRegion, 'metrics'> & { metrics: Omit<BakedRegion['metrics'], 'readyMs'> & { readyMs?: number; }; };
/** Progressive publication defaults on. Asset streaming, model LOD, terrain LOD, adaptive terrain textures and frustum culling are independent; all adaptive policies default off. Atomic publication remains an internal viewer/test option. */
export function loadCompactRegion(options: Parameters<typeof loadBakedRegion>[0] & { retainCompactAssets?: boolean; deferTerrainDetail?: boolean; scheduleLayerTask?: <T>(task: () => Promise<T>, signal: AbortSignal) => Promise<T>; scheduleModelTask?: <T>(task: () => Promise<T>) => Promise<T>; solidMap?: boolean; compactModelTextures?: boolean; wireframe?: boolean; wireframeGeometry?: (geometry: Geometry3D) => Geometry3D; terrainSurface?: 'native' | 'map' | 'plain'; terrainMapTexture?: () => Promise<Texture | null>; modelLights?: boolean; waterReflections?: boolean; vegetationShadows?: boolean; vegetationWind?: boolean; ambientOcclusion?: boolean; vegetationDensity?: 'full' | 'reduced' | 'minimal'; progressive?: boolean; adaptiveStreaming?: boolean; modelLod?: boolean; foliageLod?: boolean; terrainLod?: boolean; adaptiveTextures?: boolean; frustumCulling?: boolean; layers?: Parameters<NonNullable<BakedRegion['setLayers']>>[0]; onSceneCreated?: (scene: PreparingRegion) => void; onSceneReady?: (scene: PreparingRegion) => boolean | void; priorityPosition?: number[]; }): Promise<BakedRegion>;
