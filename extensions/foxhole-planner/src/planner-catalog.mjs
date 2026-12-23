import {decodeFoxholeCatalogMetadata} from './catalog-keys.mjs';
import extracted from './emplacements.generated.json' with {type: 'json'};

// Only the pinned catalog and its locale-split runtime build need the FoxWatch supplement.
export function decodePlannerCatalog(source, digest) {
    const catalog = decodeFoxholeCatalogMetadata(source);
    if (digest !== extracted.sha256 && digest !== extracted.runtimeSha256) return catalog;
    return {...catalog, products: catalog.products.map(product => {
        const placement = extracted.products[product.id];
        return placement ? {...product, data: {...placement, ...product.data}} : product;
    })};
}
