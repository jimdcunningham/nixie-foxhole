import type { NixieComponentJsonObjectV1, NixieProductCatalogV1 } from '@nixiejs/extension-sdk/scene-v2';
import { decodeFoxholeCatalogMetadata } from '../src/catalog-keys.mjs';
import { defaultFoxholeColor } from '../src/default-color.ts';
import type { FoxholeSceneV2AssetMetadata } from '../src/scene-v2-asset-metadata.ts';
import { createFoxholeSceneV2SplineProductData } from '../src/scene-v2-connector-products.ts';
import { getFoxholeSceneV2ModelComponentData } from '../src/scene-v2-models.ts';

// Limit the initial migration to these two products and all their upgrades.
// Their component data and socket availability come from the selected catalog.
const migration = new Set(['facilityminewater', 'facilitypipe']);

function component(componentId: string, data: NixieComponentJsonObjectV1, persistence: 'catalog' | 'override' | 'instance') {
    return { componentId, version: 1, data, persistence };
}

function structureComponents(assetId: string, asset: FoxholeSceneV2AssetMetadata) {
    const colorHex = defaultFoxholeColor(assetId, asset);
    const hasSockets = asset.buildSockets.length > 0 || Object.values(asset.modifications)
        .some(slot => Object.values(slot.variants).some(variant => variant.overlaySockets?.length));
    return [
        ...(asset.model ? [component('model', getFoxholeSceneV2ModelComponentData(asset.model), 'catalog')] : []),
        asset.connector?.spline ? {
            ...component('spline-connector', createFoxholeSceneV2SplineProductData(assetId, asset.connector), 'instance'),
            // Actual endpoints, socket names, curvature and connections belong to the placed pipeline.
            properties: {
                foxholeKey: 'catalog', minLength: 'catalog', maxLength: 'catalog', minRadius: 'catalog',
                maxRadius: 'catalog', maxBuffer: 'catalog', maxTargetAngleDeg: 'catalog', maxArcAngleDeg: 'catalog',
            } as const,
        } : component('appearance', colorHex ? { colorHex } : {}, 'override'),
        component('modification', { selections: [] }, 'instance'),
        ...(hasSockets ? [component('socket-attachments', { attachments: [] }, 'instance')] : []),
        ...(asset.cargo ? [component('cargo', { items: [] }, 'instance')] : []),
        ...(asset.supportsProduction ? [component('production-order', { orders: [] }, 'instance')] : []),
    ];
}

export function createFoxholeCatalogEntities(catalog: NixieProductCatalogV1) {
    // Decode only the participating products. The rest of the published catalog stays opaque.
    const products = catalog.products.filter(product => product.assetGroup === 'structures' && migration.has(product.id));
    const compactKeys = (catalog.data as { compactKeys?: unknown } | undefined)?.compactKeys;
    return decodeFoxholeCatalogMetadata({ products, data: { compactKeys } }).products.map(({ id, data }) => ({
        catalogId: 'foxhole.structures', assetId: id, referenceComponentId: 'asset',
        components: structureComponents(id, data as FoxholeSceneV2AssetMetadata),
    }));
}
