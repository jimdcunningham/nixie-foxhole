import { expandNixieCatalogPathV1, parseNixieComponentContributionV1, parseNixieProductCatalogDeclarationV1 } from '@nixiejs/extension-sdk/scene-v2';
import type { NixieProductCatalogV1, NixieExtensionManifestV1 } from '@nixiejs/extension-sdk';
import { createFoxholeCatalogEntities } from './catalog-entities.ts';

let warnedAboutLegacySdk = false;

/** Bind generated catalog metadata to the runtime manifest for the selected host. */
export function createCatalogRuntimeManifest(authored: NixieExtensionManifestV1, catalog: NixieProductCatalogV1,
    pin: {baseUrl: string; catalog: {sha256: string; byteLength: number}},
    parseComponents = parseNixieComponentContributionV1): NixieExtensionManifestV1 {
    const manifest = structuredClone(authored);
    const components = manifest.contributes.components;
    const catalogEntities = createFoxholeCatalogEntities(catalog);
    if (components && catalogEntities.length) {
        try {
            manifest.contributes.components = parseComponents({ ...components, catalogEntities });
        } catch (error) {
            // Standalone builds still target the published SDK until it supports catalog entities.
            if (!(error instanceof Error) || !error.message.includes('component contribution contains unknown field "catalogEntities"')) throw error;
            if (!warnedAboutLegacySdk) {
                console.warn('Planner: this SDK does not support catalog-backed entities. Using legacy placement templates.');
                warnedAboutLegacySdk = true;
            }
        }
    }
    const declaration = parseNixieProductCatalogDeclarationV1({contractVersion: 1, id: 'foxhole.catalog', baseUrl: pin.baseUrl,
        document: {path: 'dist/catalog.v1.json', sha256: pin.catalog.sha256, byteLength: pin.catalog.byteLength}});
    manifest.capabilities = [...new Set([...manifest.capabilities, 'resources.remote' as const])];
    delete manifest.contributes.assetPacks;
    manifest.contributes.productCatalogs = [declaration];
    manifest.contributes.resources = catalog.products.flatMap(product => (product.resources.model ?? []).map(resource => {
        const defaults = catalog.resourceDefaults.model!;
        const variant = resource.variant ?? defaults.variant;
        const id = variant === 'base' ? product.id : product.id + '.' + variant;
        return {contractVersion: 1 as const, id: 'foxhole.model.' + id, kind: 'model' as const, assetPack: declaration.id,
            path: expandNixieCatalogPathV1(defaults.resourcePathTemplate ?? defaults.pathTemplate,
                {id: product.id, assetGroup: product.assetGroup, variant, sha256: resource.sha256})};
    })).concat(catalog.sharedResources.filter(resource => resource.id.startsWith('shared.') && resource.mediaType === 'model/gltf-binary')
        .map(resource => ({contractVersion: 1 as const, id: 'foxhole.model.' + resource.id, kind: 'model' as const, assetPack: declaration.id, path: resource.path})));
    manifest.contributes.resources.push(...(authored.contributes.resources ?? []).filter(resource => !resource.assetPack));
    const categoryIcons = ['defense', 'bunker', 'general', 'facility', 'mining', 'power', 'liquid', 'foundation', 'shippingcontainer'];
    const privateFiles = (catalog.data as {privateFiles?: Record<string, unknown>} | undefined)?.privateFiles;
    for (const suffix of categoryIcons) {
        const name = 'iconfilter' + suffix;
        const path = privateFiles?.['icons/' + name + '.webp'];
        const image = catalog.sharedResources.find(resource => resource.path === path && resource.mediaType === 'image/webp');
        if (image) {
            manifest.contributes.resources.push({contractVersion: 1, id: 'foxhole.icon.' + name,
                kind: 'texture', assetPack: declaration.id, path: image.path});
        }
    }
    const paths: Record<string, string> = {
        'foxhole.browser.': 'shared/icons/browser-{id}.webp', 'foxhole.map.': 'maps/{id}.webp',
        'foxhole.asset.': 'textures/{id}.webp', 'foxhole.icon.': 'icons/{id}.webp',
        'foxhole.mod.': 'shared/modifications/{id}.webp', 'foxhole.visual.': 'shared/visuals/{id}.webp',
    };
    manifest.contributes.resourceTemplates = (manifest.contributes.resourceTemplates ?? []).map(template => {
        if (!paths[template.idPrefix]) throw new Error('Unexpected Planner resource template: ' + template.idPrefix);
        return {...template, pathTemplate: paths[template.idPrefix]!, assetPack: declaration.id};
    });
    return manifest;
}
