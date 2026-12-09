import {installFoxholeMapData, parseFoxholePublishedMapData} from '../plugins/foxhole/nixie/map/data.ts';
import { shallowRef } from 'vue';
import { NixieExtensionResourceUsage } from '#nixie/utils/nixie-extension-resource-usage.ts';
import { NixiePersistentExtensionResourceCache } from '#nixie-internal/desktop-extensions/persistent-resource-cache.ts';
import { createFoxholeCatalogLibrary, type CatalogReceipt, type FoxholeCatalogLibrary } from '#foxhole-planner-assets/catalog-library.mjs';
import { configureWorldAssetLocations } from '@nixiejs/foxhole-world/asset-locations';
import { installFoxholeAssetLocations } from '../plugins/foxhole/nixie/asset-locations.ts';
import { installFoxholeManifest, foxholeManifestSchema } from '../plugins/foxhole/nixie/manifest.ts';
import { createLocalFoxholeAssetDelivery } from './local-asset-delivery.ts';
import { createFoxholeAssetGenerationSelector, readFoxholeProductCatalog, type FoxholeAssetGeneration } from './asset-generation.ts';
let localDelivery: ReturnType<typeof createLocalFoxholeAssetDelivery> | null = null;
let publishedLibrary: FoxholeCatalogLibrary | null = null;
let publishedCatalogHash: string | undefined;
const revision = shallowRef(0);
type FoxholeWorldIndex = {regions?: Record<string, unknown>};
type WorldIndexLoader = (signal?: AbortSignal) => Promise<FoxholeWorldIndex>;
let loadPublishedWorldIndex: WorldIndexLoader | null = null;
const selectedSpatialRegions = shallowRef<ReadonlySet<string>>(new Set());
const cache = new NixiePersistentExtensionResourceCache();
const residentUsage = new NixieExtensionResourceUsage(async (_owner, _generation, hashes) => {await cache.markUsed(hashes);});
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
const prepareGeneration = createFoxholeAssetGenerationSelector(async (generation: FoxholeAssetGeneration & { useLocal?: boolean }) => {
    if (generation.useLocal) {
        return { local: createLocalFoxholeAssetDelivery(new URL('/foxhole/assets/', window.location.href).href) } as const;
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
    foxholeManifestSchema.parse(manifest);
    const mapData = parseFoxholePublishedMapData(mapSource);
    const loadIndex = library.worldIndex ? worldIndexLoader(library.worldIndex) : null;
    // Older pins only advertise available regions in their index.
    const regionIds = library.worldRegionIds ?? Object.keys((await loadIndex?.())?.regions ?? {});
    return {library, manifest, mapData, catalogHash: document.sha256, loadIndex, regionIds};
}, (prepared, generation) => {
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
    installFoxholeManifest(prepared?.manifest ?? null);
    if (!library || !generation) configureWorldAssetLocations(null);
    else {
        const byUrl = new Map([...library.files.values()].map(location => [location.url, location]));
        configureWorldAssetLocations({resolve: path => library.resolve(path), retain: url => {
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
export async function prepareFoxholeAssetGeneration(generation: FoxholeAssetGeneration | null, assetMode: unknown): Promise<() => void> {
    const useLocal = import.meta.dev && assetMode === 'local' && generation?.distribution === 'development';
    try {
        return await prepareGeneration(generation && { ...generation, useLocal,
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
