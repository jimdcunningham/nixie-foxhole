import { createFixedRailIndex } from '../../../../../extensions/foxhole-planner/src/fixed-rail-index.ts';
import type { FoxholeSceneV2MapMetadata } from '../../../../../extensions/foxhole-planner/src/scene-v2-map-metadata.ts';
import { shallowRef } from 'vue';
import { decodeFoxholeCatalogMetadata } from '../../../../../extensions/foxhole-planner/src/catalog-keys.mjs';
import type { FoxholeSceneV2AssetMetadata } from '../../../../../extensions/foxhole-planner/src/scene-v2-asset-metadata.ts';
import { readFoxholeProductCatalog, type FoxholeAssetGeneration } from './asset-generation.ts';

let rails: ReturnType<typeof createFixedRailIndex> | undefined;
export function readPreviewRailEndpoint(id: unknown) {
    return rails?.readFixedRailEndpoint(id);
}

const assets = shallowRef<ReadonlyMap<string, FoxholeSceneV2AssetMetadata>>(new Map());
export function readFoxholePreviewAsset(id: string): FoxholeSceneV2AssetMetadata | undefined {
    return assets.value.get(id);
}
export async function prepareFoxholePreviewAssets(generation: FoxholeAssetGeneration | null): Promise<() => void> {
    const input = generation ? await readFoxholeProductCatalog(generation) : null;
    const document = input
        ? decodeFoxholeCatalogMetadata(input.catalog) as {
            data?: { maps?: FoxholeSceneV2MapMetadata };
            products: Array<{ id: string; data: FoxholeSceneV2AssetMetadata; }>;
        } : null;
    const prepared = new Map(document?.products.map(product => [product.id, product.data]) ?? []);
    const maps = document?.data?.maps;
    const index = maps ? createFixedRailIndex(maps) : undefined;
    return () => {
        rails = index;
        assets.value = prepared;
    };
}

export function readFoxholePreviewAssetsVersion() {
    return assets.value;
}
