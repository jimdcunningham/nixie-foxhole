import { createFoxholeAssetsBaseUrl, getFoxholeItemCatalog, getFoxholeStructureCatalog } from './catalog.ts';
import { getFoxholeProductionIndex } from './production/index.ts';
import { resolveFoxholeProductionOverlayOutputs, type FoxholeProductionOverlayOutput } from './production/overlay-outputs.ts';

const assetsBaseUrl = createFoxholeAssetsBaseUrl('/');

/** Resolve at use time so nodes never retain the bootstrap or previous generation. */
export function getFoxholeLegacyStructureCatalog() {
    return getFoxholeStructureCatalog(assetsBaseUrl);
}

export function getFoxholeLegacyItemCatalog() {
    return getFoxholeItemCatalog(assetsBaseUrl);
}

// Recipe sources use structure IDs, while catalog keys include aliases. Keep
// the ID lookup with its owning catalog and never capture a bootstrap generation.
const powerByCatalog = new WeakMap<ReturnType<typeof getFoxholeLegacyStructureCatalog>, Map<string, number | null>>();

export function resolveFoxholeLegacyProductionOutputs(recipeId: string): FoxholeProductionOverlayOutput[] {
    const recipe = getFoxholeProductionIndex(assetsBaseUrl).recipeById[String(recipeId ?? '').trim()];
    if (!recipe) return [];

    const catalog = getFoxholeLegacyStructureCatalog();
    let power = powerByCatalog.get(catalog);
    if (!power) {
        power = new Map();
        for (const structure of Object.values(catalog.structureByKey)) {
            power.set(structure.id, structure.powerGridInfo?.powerDelta ?? null);
        }
        powerByCatalog.set(catalog, power);
    }
    return resolveFoxholeProductionOverlayOutputs(recipe, power.get(recipe.sourceStructureId));
}

export function resolveFoxholeLegacyOverlayIcon(codename: string): string | null {
    const key = String(codename ?? '').trim();
    if (!key) {
        return null;
    }
    const items = getFoxholeLegacyItemCatalog().assetByKey;
    const item = items[key] ?? items[key.toLowerCase()];
    if (item?.iconUrl || item?.previewIconUrl) {
        return item.iconUrl ?? item.previewIconUrl;
    }
    const structures = getFoxholeLegacyStructureCatalog().assetByKey;
    const structure = structures[key] ?? structures[key.toLowerCase()];
    return structure?.iconUrl ?? structure?.previewIconUrl ?? null;
}
