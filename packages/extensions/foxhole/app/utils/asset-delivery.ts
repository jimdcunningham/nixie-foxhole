import { activateIconMods } from '../plugins/foxhole/nixie/icon-mods/store.ts';
import {installFoxholeMapData, parseFoxholePublishedMapData} from '../plugins/foxhole/nixie/map/data.ts';
import { shallowRef } from 'vue';
import { NixieExtensionResourceUsage } from '#nixie/utils/nixie-extension-resource-usage.ts';
import { NixiePersistentExtensionResourceCache } from '#nixie-internal/desktop-extensions/persistent-resource-cache.ts';
import { readSplitModelDelivery } from '#nixie-internal/app/plugins/nixie/scene-v2/spatial-model-delivery.ts';
import { selectModelBasisTextureFormat } from '#nixie-internal/app/plugins/nixie/scene-v2/spatial-model-ktx2.ts';
import type { NixieModelTexturePool } from '#nixie-internal/app/plugins/nixie/scene-v2/spatial-model-textures.ts';
import { createFoxholeCatalogLibrary, type CatalogReceipt, type FoxholeCatalogLibrary } from '#foxhole-planner-assets/catalog-library.mjs';
import { configureWorldAssetLocations } from '@nixiejs/foxhole-world/asset-locations';
import { installFoxholeAssetLocations } from '../plugins/foxhole/nixie/asset-locations.ts';
import { installFoxholeManifest, prepareFoxholeManifest } from '../plugins/foxhole/nixie/manifest.ts';
import { createLocalFoxholeAssetDelivery } from './local-asset-delivery.ts';
import { createFoxholeAssetGenerationSelector, readFoxholeProductCatalog, type FoxholeAssetGeneration } from './asset-generation.ts';
type WorldAssetLocations = NonNullable<Parameters<typeof configureWorldAssetLocations>[0]>;
type CatalogModelLoader = NonNullable<WorldAssetLocations['catalogModel']>;
type LocalFoxholeAssetDelivery = ReturnType<typeof createLocalFoxholeAssetDelivery> & Pick<WorldAssetLocations, 'catalogModel'>;
type CatalogMirror = {sourcePrefix: string; endpoint: string;};
let localDelivery: LocalFoxholeAssetDelivery | null = null;
let publishedLibrary: FoxholeCatalogLibrary | null = null;
let publishedCatalogHash: string | undefined;
const revision = shallowRef(0);
type FoxholeWorldIndex = {regions?: Record<string, unknown>};
type WorldIndexLoader = (signal?: AbortSignal) => Promise<FoxholeWorldIndex>;
let loadPublishedWorldIndex: WorldIndexLoader | null = null;
const selectedSpatialRegions = shallowRef<ReadonlySet<string>>(new Set());
// Split world models read many small objects. Keep verified cache maintenance
// off the layer loading path while retaining the host's bounded write queue.
const cache = new NixiePersistentExtensionResourceCache(undefined, undefined, undefined, {backgroundMaintenance: true});
const residentUsage = new NixieExtensionResourceUsage(async (_owner, _generation, hashes) => {await cache.markUsed(hashes);});
const worldModelPools = new Map<ReturnType<typeof selectModelBasisTextureFormat>, NixieModelTexturePool>();
const metadataCache = new NixiePersistentExtensionResourceCache(
    async () => typeof caches === 'undefined' ? null : caches.open('nixie.extension-pack-metadata.v1'),
    256 * 1024 * 1024, 128,
);
async function read<T>(receipt: CatalogReceipt): Promise<T> {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await metadataCache.loadVerified(receipt.url, receipt, 16 * 1024 * 1024))) as T;
}
function worldIndexLoader(receipt: CatalogReceipt): WorldIndexLoader {
    let pending: Promise<FoxholeWorldIndex> | undefined;
    return async signal => {
        signal?.throwIfAborted();
        pending ??= read<FoxholeWorldIndex>(receipt).catch(error => {
            pending = undefined;
            throw error;
        });
        const index = await pending;
        signal?.throwIfAborted();
        return index;
    };
}
function createCatalogModelLoader(
    library: FoxholeCatalogLibrary,
    generationHash: string,
    resolveUrl: (url: string) => string = url => url,
): CatalogModelLoader {
    return (path, {renderer, solidMap, onAsset, stripTextures}) => {
        const delivery = library.modelDelivery(path);
        if (!delivery) return;
        const device = (renderer as {gpu?: {device?: GPUDevice;};} | undefined)?.gpu?.device;
        const format = solidMap ? undefined : selectModelBasisTextureFormat(device?.features);
        const policy = solidMap ? 'solid' : format ? 'gpu' : 'raster';
        return {
            key: JSON.stringify([resolveUrl(delivery.plan.url), delivery.plan.entry.sha256, policy, format]),
            async load() {
                const retained = new Map<string, () => void>();
                const releaseObjects = () => {for (const release of retained.values()) release();};
                try {
                    const [{Assets}, {glbToGltf}, {NixieModelTexturePool, releasePooledModel}] = await Promise.all([
                        import('pixi.js'),
                        import('@pixi/3d'),
                        import('#nixie-internal/app/plugins/nixie/scene-v2/spatial-model-textures.ts'),
                    ]);
                    const split = await readSplitModelDelivery(async id => {
                        const {url, entry} = id === undefined ? delivery.plan : delivery.dependency(id);
                        const sourceUrl = resolveUrl(url);
                        if (!retained.has(entry.sha256)) {
                            retained.set(entry.sha256, residentUsage.retain('nixie.foxhole-planner.private', generationHash, entry.sha256));
                            onAsset(sourceUrl);
                        }
                        const bytes = await cache.loadVerified(sourceUrl, entry, id === undefined ? 1024 ** 2 : 32 * 1024 ** 2);
                        return {mimeType: entry.mediaType, bytes: new Uint8Array(bytes)};
                    });
                    if (!split) throw new Error('Missing pinned world model plan: ' + path);
                    const {json, buffers} = glbToGltf(split.bytes.buffer);
                    if (solidMap) stripTextures(json);
                    let texturePool = worldModelPools.get(format);
                    if (!texturePool) {
                        texturePool = new NixieModelTexturePool(() => format);
                        worldModelPools.set(format, texturePool);
                    }
                    // Studio aliases the private integration and host to the same Pixi3D build.
                    const model = json as Parameters<NixieModelTexturePool['loadSeparate']>[0];
                    const source = await texturePool.loadSeparate(model, buffers, Assets.loader, policy, split.textures, split.readImage);
                    return {
                        source,
                        async release() {
                            try {await releasePooledModel(source);}
                            finally {releaseObjects();}
                        },
                    };
                } catch (error) {
                    releaseObjects();
                    throw error;
                }
            },
        };
    };
}
function createCatalogMirror(mirror: CatalogMirror, origin: string): (url: string) => string {
    const endpoint = new URL(mirror.endpoint, origin);
    if (endpoint.origin !== origin || !endpoint.pathname.endsWith('/') || endpoint.search || endpoint.hash) {
        throw new Error('Invalid local Foxhole catalog mirror.');
    }
    return url => {
        const name = url.startsWith(mirror.sourcePrefix) ? url.slice(mirror.sourcePrefix.length) : '';
        if (!/^[a-f0-9]{64}\.(?:webp|png|jpg|glb|json|bin|ktx2)$/.test(name)) {
            throw new Error('Model object is unavailable in the local Foxhole catalog mirror.');
        }
        return new URL(name, endpoint).href;
    };
}
function activateLocalDelivery(delivery: NonNullable<typeof localDelivery>): void {
    if (localDelivery === delivery) return;
    localDelivery = delivery;
    publishedLibrary = null;
    publishedCatalogHash = undefined;
    loadPublishedWorldIndex = null;
    selectedSpatialRegions.value = new Set();
    installFoxholeManifest(null);
    installFoxholeMapData(null);
    installFoxholeAssetLocations(delivery.resolve);
    configureWorldAssetLocations(delivery);
    revision.value++;
    void delivery.world.loadIndex().then(index => {
        if (localDelivery === delivery) {
            selectedSpatialRegions.value = new Set(Object.keys(index.regions ?? {}));
        }
    }).catch(() => {
        // The 2D previews remain available without a local spatial index.
    });
}
const prepareGeneration = createFoxholeAssetGenerationSelector(async (generation: FoxholeAssetGeneration & { useLocal?: boolean; mirror?: CatalogMirror }) => {
    if (generation.useLocal) {
        const local: LocalFoxholeAssetDelivery = createLocalFoxholeAssetDelivery(new URL('/foxhole/assets/', window.location.href).href);
        const document = await readFoxholeProductCatalog(generation);
        if (generation.mirror) {
            const data = document.catalog.data;
            if (data && typeof data === 'object' && 'modelDeliveryV1' in data && data.modelDeliveryV1) {
                const library = createFoxholeCatalogLibrary(document.baseUrl, document.catalog, document.entries);
                local.catalogModel = createCatalogModelLoader(library, generation.generationHash,
                    createCatalogMirror(generation.mirror, window.location.origin));
            }
        }
        return {local, sharedResources: document.catalog.sharedResources} as const;
    }
    const document = await readFoxholeProductCatalog(generation);
    const library = createFoxholeCatalogLibrary(document.baseUrl, document.catalog, document.entries);
    const location = library.files.get('manifest.v1.json');
    if (!location || location.entry.mediaType !== 'application/json') throw new Error('The selected catalog has no Foxhole manifest.');
    const mapLocation = library.files.get('maps/map-data.v1.json');
    if (!mapLocation || mapLocation.entry.mediaType !== 'application/json') throw new Error('The selected catalog has no map metadata.');
    const [manifest, mapSource] = await Promise.all([
        read<unknown>({url: location.url, ...location.entry}),
        read({url: mapLocation.url, ...mapLocation.entry}),
    ]);
    const activateManifest = prepareFoxholeManifest(manifest);
    const mapData = parseFoxholePublishedMapData(mapSource);
    const loadIndex = library.worldIndex ? worldIndexLoader(library.worldIndex) : null;
    // Older pins only advertise available regions in their index.
    const regionIds = library.worldRegionIds ?? Object.keys((await loadIndex?.())?.regions ?? {});
    return {library, activateManifest, mapData, catalogHash: document.sha256, loadIndex, regionIds, sharedResources: document.catalog.sharedResources};
}, (prepared, generation) => {
    activateIconMods(generation?.useLocal ? generation.generationHash.slice('local:'.length) : generation?.generationHash,
        prepared?.sharedResources ?? []);
    if (prepared?.local) {
        activateLocalDelivery(prepared.local);
        return;
    }
    localDelivery = null;
    publishedLibrary = prepared?.library ?? null;
    publishedCatalogHash = prepared?.catalogHash;
    loadPublishedWorldIndex = prepared?.loadIndex ?? null;
    selectedSpatialRegions.value = new Set(prepared?.regionIds ?? []);
    const library = prepared?.library;
    installFoxholeAssetLocations(library ? path => library.resolve(path) : null);
    if (prepared) prepared.activateManifest();
    else installFoxholeManifest(null);
    if (!library || !generation) configureWorldAssetLocations(null);
    else {
        const byUrl = new Map([...library.files.values()].map(location => [location.url, location]));
        configureWorldAssetLocations({resolve: path => library.resolve(path),
            catalogModel: createCatalogModelLoader(library, generation.generationHash), retain: url => {
            const location = byUrl.get(url);
            if (!location) throw new Error('Unpinned world catalog asset: ' + url);
            return residentUsage.retain('nixie.foxhole-planner.private', generation.generationHash, location.entry.sha256);
        }, fetch: async url => {
            const location = byUrl.get(url);
            if (!location) throw new Error('Unpinned world catalog asset: ' + url);
            const bytes = await cache.loadVerified(url, location.entry, 512 * 1024 * 1024);
            return new Response(bytes, {headers: {'Content-Type': location.entry.mediaType}});
        }});
    }
    installFoxholeMapData(prepared?.mapData ?? null);
    revision.value++;
});
export async function prepareFoxholeAssetGeneration(generation: FoxholeAssetGeneration | null, assetMode: unknown, mirror?: CatalogMirror): Promise<() => void> {
    const useLocal = import.meta.dev && assetMode === 'local' && generation?.distribution === 'development';
    try {
        return await prepareGeneration(generation && { ...generation, useLocal, mirror,
            generationHash: useLocal ? 'local:' + generation.generationHash : generation.generationHash });
    } catch (error) {
        // A development catalog can contain local overrides outside the published
        // library namespace. Keep that library disabled while activating the
        // verified Planner catalog metadata used for placement and previews.
        if (!import.meta.dev || generation?.distribution !== 'development' || useLocal
            || !(error instanceof Error) || error.message !== 'Catalog source escapes Foxhole namespace') throw error;
        return prepareGeneration(null);
    }
}
export function resolveSelectedFoxholeAsset(path: string): string | undefined {
    return localDelivery?.resolve(path) ?? publishedLibrary?.resolve(path);
}
export function hasSelectedFoxholeSpatialRegion(key: string): boolean { return selectedSpatialRegions.value.has(key.toLowerCase()); }
export function foxholeWorldAssetDelivery() {
    void revision.value;
    if (localDelivery) return { ...localDelivery.world, revision: revision.value, catalogHash: undefined };
    const library = publishedLibrary;
    if (!library?.worldBaseUrl || !loadPublishedWorldIndex) return null;
    return {baseUrl: library.worldBaseUrl, revision: revision.value, catalogHash: publishedCatalogHash, loadIndex: loadPublishedWorldIndex};
}
