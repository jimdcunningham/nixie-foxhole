import type { NixieComponentJsonObjectV1, NixieProductCatalogV1 } from '@nixiejs/extension-sdk/scene-v2';
import { decodeFoxholeCatalogMetadata } from '../src/catalog-keys.mjs';
import { defaultFoxholeColor } from '../src/default-color.ts';
import type { FoxholeSceneV2AssetMetadata } from '../src/scene-v2-asset-metadata.ts';
import { createFoxholeSceneV2SplineProductData } from '../src/scene-v2-connector-products.ts';
import { getFoxholeSceneV2ModelComponentData } from '../src/scene-v2-models.ts';
import { isFoxholeMaintenanceTunnel, normalizeFoxholeMaintenanceFilters } from '../src/maintenance-supply.ts';
import { isTrenchConnector } from '../src/trench-connector.ts';

// Planner choices belong to the placement, including color and faction selections.
function component(componentId: string, data: NixieComponentJsonObjectV1, persistence: 'catalog' | 'instance') {
    return { componentId, version: 1, data, persistence };
}

function structureComponents(assetId: string, asset: FoxholeSceneV2AssetMetadata) {
    const colorHex = defaultFoxholeColor(assetId, asset);
    const hasSockets = asset.buildSockets.length > 0 || !!asset.overlaySockets?.length || !!asset.overlayRailCouplers?.length
        || Object.values(asset.modifications).some(slot => Object.values(slot.variants).some(variant => variant.overlaySockets?.length));
    return [
        ...(asset.model ? [component('model', getFoxholeSceneV2ModelComponentData(asset.model, asset), 'catalog')] : []),
        asset.connector && (asset.connector.spline || isTrenchConnector(assetId)) ? {
            ...component('spline-connector', createFoxholeSceneV2SplineProductData(assetId, asset.connector), 'instance'),
            // Actual endpoints, socket names, curvature and connections belong to the placed pipeline.
            properties: {
                foxholeKey: 'catalog', minLength: 'catalog', maxLength: 'catalog', minRadius: 'catalog',
                maxRadius: 'catalog', maxBuffer: 'catalog', maxTargetAngleDeg: 'catalog', maxArcAngleDeg: 'catalog',
            } as const,
        } : component('appearance', colorHex ? { colorHex } : {}, 'instance'),
        component('modification', { selections: [] }, 'instance'),
        ...(isFoxholeMaintenanceTunnel(assetId)
            ? [component('maintenance-supply', { ...normalizeFoxholeMaintenanceFilters(undefined) }, 'instance')] : []),
        ...(hasSockets ? [component('socket-attachments', { attachments: [] }, 'instance')] : []),
        ...(asset.cargo ? [component('cargo', { items: [] }, 'instance')] : []),
        ...(asset.supportsProduction ? [component('production-order', { orders: [] }, 'instance')] : []),
    ];
}

export function createFoxholeCatalogEntities(catalog: NixieProductCatalogV1) {
    const products = catalog.products.filter(product => ['structures', 'vehicles', 'items'].includes(product.assetGroup));
    const compactKeys = (catalog.data as { compactKeys?: unknown } | undefined)?.compactKeys;
    return decodeFoxholeCatalogMetadata({ products, data: { compactKeys } }).products.map(({ id, data }) => {
        const asset = data as FoxholeSceneV2AssetMetadata;
        const reference = { assetId: id, referenceComponentId: 'asset' };
        return asset.isItem ? {
            ...reference, catalogId: 'foxhole.icons', components: [],
            icon: { providerId: 'assets', productId: 'asset.' + id, label: asset.label },
        } : {
            ...reference, catalogId: 'foxhole.structures', components: structureComponents(id, asset),
        };
    });
}
