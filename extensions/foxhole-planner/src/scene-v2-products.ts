import { defaultFoxholeColor } from './default-color.ts';
import { browserAssetOrder } from './browser-asset-order.ts';
import { spreadsheetFields } from './spreadsheet-fields.ts';
import { resolveFoxholeCatalogSearchAliases } from './catalog-search-aliases.ts';
import { localizedFoxholeCatalog, foxholeLocalization } from './catalog-localization.ts';
import { isFoxholeMaintenanceTunnel, normalizeFoxholeMaintenanceFilters } from './maintenance-supply.ts';
import { getFoxholeSceneV2ModelComponentData } from './scene-v2-models.ts';
import type {
    NixieComponentProductTemplateV1,
    NixieProductQueryV1,
    NixieProductResultV1,
    NixieProductPresentationV1,
    NixieProductDetailCellV1,
} from '@nixiejs/extension-sdk/scene-v2';
import { productionRecipesById } from '#foxhole-scene-v2-assets';
import type { FoxholeSceneV2AssetMetadata } from './scene-v2-asset-metadata.ts';
import { createFoxholeSceneV2SplineProductData } from './scene-v2-connector-products.ts';
import { isTrenchConnector } from './trench-connector.ts';

export const FOXHOLE_SCENE_V2_PRODUCT_PROVIDER_SYSTEM_ID = 'products.assets';

interface AssetProductEntry {
    assetId: string;
    metadata: FoxholeSceneV2AssetMetadata;
    productId?: string;
    selections?: Array<{ slotId: string; variantId: string; }>;
}

function catalogEntries(dictionary: Record<string, FoxholeSceneV2AssetMetadata>) {
    const assets: AssetProductEntry[] = browserAssetOrder(dictionary).map(assetId => {
        const metadata = dictionary[assetId]!;
        const aliases = resolveFoxholeCatalogSearchAliases(assetId);
        return { assetId, metadata: aliases.length
            ? { ...metadata, keywords: [...new Set([...metadata.keywords, ...aliases])] }
            : metadata };
    });
    // Keep the physical states of each tier ahead of its optional upgrades.
    const withUpgrades: AssetProductEntry[] = [];
    let pending: AssetProductEntry[] = [];
    for (const entry of assets) {
        if (entry.metadata.isBreached || entry.metadata.isDestroyed) {
            withUpgrades.push(entry);
            continue;
        }
        withUpgrades.push(...pending, entry);
        const { assetId, metadata } = entry;
        pending = Object.entries(metadata.modifications)
            .flatMap(([slotId, slot], slotIndex) => Object.entries(slot.variants).flatMap(([variantId, variant], variantIndex) => variant.isUpgrade
                ? [{ assetId, metadata: { ...metadata, label: `${metadata.label} (${variant.label ?? variantId})`, isUpgrade: true, parentStructureId: assetId,
                    description: variant.description,
                    ...(metadata.statistics
                        ? { statistics: { ...metadata.statistics, cost: Object.fromEntries(
                            [...new Set([...Object.keys(metadata.statistics.cost), ...Object.keys(metadata.statistics.modificationCosts[slotId]?.[variantId] ?? {})])]
                                .map(id => [id, (metadata.statistics!.cost[id] ?? 0) + (metadata.statistics!.modificationCosts[slotId]?.[variantId]?.[id] ?? 0)]),
                        ) } }
                        : {}),
                    browserIcon: variant.browserIcon ?? metadata.browserIcon, browserPreview: variant.browserPreview ?? metadata.browserPreview,
                },
                productId: `upgrade.${assetId}.${slotIndex}.${variantIndex}`, selections: [{ slotId, variantId }] }]
                : []));
    }
    withUpgrades.push(...pending);
    // Use the same absolute rank in category pages, search and direct lookups.
    const ranks = new Map(withUpgrades.map((entry, index) => [entry.productId ?? entry.assetId, index]));

    const resourcesByCode = new Map(Object.values(dictionary).map(asset => [asset.codeName.toLowerCase(), asset]));
    return { assets, withUpgrades, ranks, dictionary, resourcesByCode };
}
const presentationCatalogs = new Map<string, ReturnType<typeof catalogEntries>>();
function catalogForQuery(settings: Readonly<Record<string, boolean | string>> = {}, preference?: string) {
    const locale = foxholeLocalization.resolveLocale(preference ?? settings['foxhole.locale']);
    const rendered = settings['foxhole.assets.browser.iconSet'] === 'rendered';
    const key = `${locale}:${rendered}`;
    let result = presentationCatalogs.get(key);
    if (!result) {
        result = catalogEntries(localizedFoxholeCatalog(locale, rendered));
        presentationCatalogs.set(key, result);
    }
    return result;
}
function formatDuration(seconds: number): string {
    if (!Number.isFinite(seconds) || seconds <= 0) { return '—'; }
    const rounded = Math.round(seconds);
    const days = Math.floor(rounded / 86400);
    const hours = Math.floor(rounded % 86400 / 3600);
    const minutes = Math.floor(rounded % 3600 / 60);
    const remainder = rounded % 60;
    if (days) { return hours ? `${days}d ${hours}h` : `${days}d`; }
    if (hours) { return minutes ? `${hours}h ${minutes}m` : `${hours}h`; }
    return minutes ? `${minutes}m${remainder ? ` ${remainder}s` : ''}` : `${remainder}s`;
}

// A category request renders many cards from the same immutable catalog.
const recipesByStructure = new Map<string, (typeof productionRecipesById)[string][]>();
for (const recipe of Object.values(productionRecipesById)) {
    const group = recipesByStructure.get(recipe.sourceStructureId) ?? [];
    group.push(recipe);
    recipesByStructure.set(recipe.sourceStructureId, group);
}

function productDetails(assetId: string, selections: AssetProductEntry['selections'], dictionary: Record<string, FoxholeSceneV2AssetMetadata>,
    resourcesByCode: ReadonlyMap<string, FoxholeSceneV2AssetMetadata>): Pick<NixieProductPresentationV1, 'details'> {
    const recipes = (recipesByStructure.get(assetId) ?? []).filter(recipe =>
        selections?.length ? selections.some(selection => selection.variantId === recipe.sourceVariantId) : recipe.sourceVariantId === null);
    if (!recipes.length) {
        return {};
    }
    const resources = (items: Record<string, number>, crates: Record<string, number>, liquids: Record<string, number>): NonNullable<NixieProductDetailCellV1['resources']> =>
        [[items, false], [crates, true], [liquids, false]].flatMap(([entries, crate]) =>
            Object.entries(entries as Record<string, number>).map(([id, quantity]) => {
                const asset = resourcesByCode.get(id.toLowerCase()) ?? dictionary[id];
                return { label: `${asset?.label ?? id}${crate ? ' (Crate)' : ''}`,
                    value: `x${quantity.toLocaleString('en-US', { maximumFractionDigits: 1 })}`,
                    ...(asset?.browserIcon ? { icon: asset.browserIcon } : {}) };
            }).sort((a, b) => a.label.localeCompare(b.label)));
    const rows = recipes.map(recipe => {
        const inputs = resources(recipe.itemInput, recipe.crateInput, recipe.liquidInput);
        const outputs = resources(recipe.itemOutput, recipe.crateOutput, recipe.liquidOutput);
        const power = recipe.powerDelta || dictionary[assetId]?.production?.powerDelta || 0;
        return { inputs, outputs: power > 0 ? [...outputs, { label: 'Power', icon: { resourceId: 'foxhole.icon.power-output' } }] : outputs,
            power, duration: recipe.durationSeconds };
    });
    // Like Native, large factories expose an output list rather than hundreds of recipe rows.
    const outputOnly = recipes.length > 12;
    if (outputOnly) {
        return { details: { title: 'Production', columns: ['Outputs'], layout: 'list',
            rows: [...new Set(rows.flatMap(row => row.outputs.map(resource => resource.label)))].sort((a, b) => a.localeCompare(b))
                .map(text => [{ text, tone: 'success' }]) } };
    }
    const hasPower = rows.some(row => row.power !== 0);
    const hasDuration = rows.some(row => row.duration != null && row.duration > 0);
    const resourceCell = (entries: ReturnType<typeof resources>, showLabels: boolean): NixieProductDetailCellV1 => entries.length
        ? { resources: entries, showLabels, tone: showLabels ? 'success' : 'danger' } : { text: '—', tone: 'muted' };
    return { details: { title: 'Production', columns: [{ label: 'Inputs', compact: true }, 'Outputs',
        ...(hasPower ? [{ label: 'Power', compact: true, align: 'center' as const }] : []),
        ...(hasDuration ? [{ label: 'Time', compact: true, align: 'center' as const }] : [])],
    rows: rows.map(row => [resourceCell(row.inputs, false), resourceCell(row.outputs, true),
        ...(hasPower ? [{ text: row.power ? `${row.power > 0 ? '+' : ''}${Number.isInteger(row.power / 1000) ? row.power / 1000 : (row.power / 1000).toFixed(1)} MW` : '—', tone: 'warning' as const }] : []),
        ...(hasDuration ? [{ text: formatDuration(row.duration ?? 0), tone: 'info' as const }] : [])]),
    } };
}

/** Preserve the existing browser's tier/category overrides using immutable catalog signals. */
export function matchesFoxholeSceneV2ProductFilters(metadata: FoxholeSceneV2AssetMetadata,
    settings: Readonly<Record<string, boolean | string>>, assetId?: string): boolean {
    const enabled = (id: string, fallback = false) => typeof settings[`foxhole.assets.filter.${id}`] === 'boolean'
        ? settings[`foxhole.assets.filter.${id}`] === true
        : fallback;
    const faction = settings['foxhole.assets.filter.faction'];
    // Power Line renders as a procedural 3D cable and has no packaged mesh.
    if (enabled('3dReady') && (metadata.isItem || (!metadata.model && assetId !== 'powerline'))) {
        return false;
    }
    if ((faction === 'c' || faction === 'w') && metadata.faction && metadata.faction !== faction) {
        return false;
    }
    const tier = Math.max(1, Math.min(3, Number(settings['foxhole.assets.filter.tier'] ?? 3) || 3));
    const previous = enabled('showPreviousTiers');
    if (metadata.techId && tier < (metadata.techId === 'unlockfacilitytier3' ? 3 : 2)) {
        return false;
    }
    // Structural tiers do not technology-lock standalone facilities in the Native browser.
    const standaloneFacility = metadata.isFacility && !metadata.techId && !metadata.hasHigherTierSibling
        && !metadata.downgradeStructureId && !metadata.parentStructureId;
    if (!standaloneFacility && metadata.tier != null) {
        if (previous ? metadata.tier > tier : metadata.tier !== tier && !(metadata.tier < tier && !metadata.hasHigherTierSibling)) {
            return false;
        }
    } else if (!standaloneFacility && metadata.tier == null && !previous && metadata.hasHigherTierSibling && metadata.implicitUpgradeTier !== tier) {
        return false;
    }
    if (metadata.isUpgrade && !enabled('upgrades')) {
        return false;
    }
    const destroyed = enabled('destroyed');
    const breached = enabled('breached');
    if (metadata.isBreached ? !breached : metadata.isDestroyed && !destroyed) {
        return false;
    }
    // Vehicles and explicitly requested damaged states override category exclusions in the Native browser.
    if ((metadata.isVehicle && enabled('category.vehicles', true))
        || metadata.isDestroyed || metadata.isBreached) {
        return true;
    }
    return !(metadata.isVehicle && !enabled('category.vehicles', true))
        && !(metadata.isBunker && !enabled('category.bunkers', true))
        && !(metadata.isFacility && !enabled('category.facilities', true))
        && !(metadata.isWorldStructure && !enabled('category.world', true))
        && !(metadata.isItem && !enabled('category.items', true));
}

// Optional category fields also compile against the older standalone SDK.
type CatalogQuery = NixieProductQueryV1 & {
    spreadsheet?: true;
    scope?: { kind: 'categories'; } | { kind: 'category'; name: string | null; } | { kind: 'product'; id: string; };
};
type CatalogResult = NixieProductResultV1 & { categories?: { name: string | null; order?: number; }[]; };

function catalogSearch(query: string) {
    const needle = query.trim().toLocaleLowerCase();
    const terms = (needle.match(/[\p{L}\p{N}]+/gu) ?? []).map(term => {
        // Only match singular forms as whole words, so "subs" won't find "submachine".
        const singular = /^[a-z]{3,}s$/.test(term) && !term.endsWith('ss') ? term.slice(0, -1) : undefined;
        const alternate = term.endsWith('ies') ? term.slice(0, -3) + 'y'
            : /(?:ch|sh|ss|x|o)es$/.test(term) ? term.slice(0, -2) : undefined;
        return { term, singular, alternate };
    });
    function matches(value: string) {
        const text = value.toLocaleLowerCase();
        if (!terms.length) return text.includes(needle);
        let words: string[] | undefined;
        return terms.every(({ term, singular, alternate }) => {
            // The common abbreviation also prefixes "Unstable Substances".
            if (term === 'subs') return text.includes('submarine');
            if (text.includes(term)) return true;
            if (!singular) return false;
            words ??= text.match(/[\p{L}\p{N}]+/gu) ?? [];
            return words.includes(singular) || (!!alternate && words.includes(alternate));
        });
    }
    return ({ assetId, metadata }: AssetProductEntry) => {
        if (!needle) return true;
        // Category keywords are also baked into the catalog. Keep them separate
        // so "track foundation" doesn't match every track under Foundations.
        const { label, category, categoryLabel, keywords } = metadata;
        return matches([label, assetId, ...keywords.filter(key => key !== category && key !== categoryLabel)].join('\n'))
            || matches(category) || (!!categoryLabel && matches(categoryLabel));
    };
}

export function listFoxholeSceneV2Products(query: CatalogQuery): CatalogResult {
    const { assets, withUpgrades, ranks, dictionary, resourcesByCode } = catalogForQuery(query.settings, query.locale);
    const scope = query.scope;
    const candidates = query.settings?.['foxhole.assets.filter.upgrades'] === true ? withUpgrades : assets;
    const filtered = candidates.filter(({ assetId, metadata }) => !query.settings || matchesFoxholeSceneV2ProductFilters(metadata, query.settings, assetId))
        .filter(({ metadata }) => scope?.kind !== 'category' || (metadata.categoryLabel ?? metadata.category) === scope.name)
        .filter(({ assetId, productId }) => scope?.kind !== 'product' || (productId ?? `asset.${assetId}`) === scope.id)
        .filter(catalogSearch(query.query));
    if (scope?.kind === 'categories') {
        const categories = new Map<string, number>();
        for (const { metadata } of filtered) {
            const name = metadata.categoryLabel ?? metadata.category;
            const order = metadata.categoryOrder ?? 0;
            if (!categories.has(name) || order < categories.get(name)!) categories.set(name, order);
        }
        return { contractVersion: 1, total: 0, items: [], categories: [...categories].map(([name, order]) => ({ name, order })) };
    }
    if (query.query?.trim()) filtered.sort((left, right) => left.metadata.label.localeCompare(right.metadata.label));
    return {
        contractVersion: 1,
        total: filtered.length,
        items: filtered.slice(query.offset, query.offset + query.limit).map(({ assetId, metadata, productId, selections }) => {
            // Existing catalogs predate the FoxWatch trench spline classification.
            const colorHex = defaultFoxholeColor(assetId, metadata);
            const connector = metadata.connector;
            const spline = connector && (connector.spline || isTrenchConnector(assetId));
            // Studio filters snap candidates by component, even for upgrades installed after placement.
            const hasSockets = metadata.buildSockets.length > 0 || Object.values(metadata.modifications)
                .some(slot => Object.values(slot.variants).some(variant => variant.overlaySockets?.length));
            const product: NixieProductResultV1['items'][number]['product'] = metadata.isItem
                ? {
                    contractVersion: 1,
                    id: productId ?? `asset.${assetId}`,
                    components: [{
                        ownerId: 'nixie.foxhole-planner', componentId: 'asset', version: 1,
                        data: { catalogId: 'foxhole.icons', assetId },
                    }, {
                        ownerId: 'nixie.core', componentId: 'icon', version: 1,
                        // Match the ordinary Native item-icon defaults; textures remain owner-qualified resources.
                        data: {
                            catalogSourceId: 'sdk.nixie.foxhole-planner__assets',
                            catalogAssetId: productId ?? `asset.${assetId}`,
                            label: metadata.label, frameWidth: 128, frameHeight: 128, padding: 20,
                            backgroundColor: 0x0B0B0B, borderColor: 0x00FF00, borderWidth: 3, cornerRadius: 0,
                            iconTint: 0xFFFFFF, labelPosition: 'bottom', labelColor: 0xFFFFFF,
                            labelSize: 28, labelGap: 5, labelWrapWidth: 220, showFrame: true,
                            textureSourcePreserved: false,
                        },
                    }],
                }
                : {
                    contractVersion: 1,
                    id: productId ?? `asset.${assetId}`,
                    components: [{
                        ownerId: 'nixie.foxhole-planner',
                        componentId: 'asset',
                        version: 1,
                        data: { catalogId: 'foxhole.structures', assetId },
                    }, ...(metadata.model
                        ? [{ ownerId: 'nixie.foxhole-planner', componentId: 'model', version: 1, data: getFoxholeSceneV2ModelComponentData(metadata.model, metadata) }]
                        : []), ...(spline
                        ? [{ ownerId: 'nixie.foxhole-planner', componentId: 'spline-connector', version: 1,
                            data: createFoxholeSceneV2SplineProductData(assetId, connector) }]
                        : [{ ownerId: 'nixie.foxhole-planner', componentId: 'appearance', version: 1, data: colorHex ? { colorHex } : {} }]), {
                        ownerId: 'nixie.foxhole-planner',
                        componentId: 'modification',
                        version: 1,
                        data: { selections: selections ?? [] },
                    }, ...(isFoxholeMaintenanceTunnel(assetId)
                        ? [{
                            ownerId: 'nixie.foxhole-planner',
                            componentId: 'maintenance-supply',
                            version: 1,
                            data: { ...normalizeFoxholeMaintenanceFilters(undefined) },
                        } satisfies NixieComponentProductTemplateV1]
                        : []), ...(hasSockets
                        ? [{
                            ownerId: 'nixie.foxhole-planner',
                            componentId: 'socket-attachments',
                            version: 1,
                            data: { attachments: [] },
                        } satisfies NixieComponentProductTemplateV1]
                        : []), ...(metadata.cargo
                        ? [{
                            ownerId: 'nixie.foxhole-planner',
                            componentId: 'cargo',
                            version: 1,
                            data: { items: [] },
                        } satisfies NixieComponentProductTemplateV1]
                        : []), ...(metadata.supportsProduction
                        ? [{
                            ownerId: 'nixie.foxhole-planner',
                            componentId: 'production-order',
                            version: 1,
                            data: { orders: [] },
                        } satisfies NixieComponentProductTemplateV1]
                        : [])],
                };
            product.exchange = { ownerId: 'nixie.foxhole-planner', componentId: 'asset',
                match: { catalogId: metadata.isItem ? 'foxhole.icons' : 'foxhole.structures' },
                ...(!metadata.isItem ? { preserve: [
                    { componentId: 'socket-attachments' },
                    ...(spline ? [{ componentId: 'spline-connector', propertyIds: [
                        'startX', 'startY', 'startRotation', 'startHandleLength', 'endX', 'endY', 'endRotation', 'endHandleLength',
                        // Track sockets come from the replacement catalog product.
                        ...(metadata.connector?.behavior?.railTrack
                            ? ['startZ', 'endZ', 'startFixedRailEnd', 'endFixedRailEnd']
                            : ['startSocketName', 'endSocketName']),
                        'startAttachmentNodeId', 'startAttachmentSocketName', 'endAttachmentNodeId', 'endAttachmentSocketName',
                    ] }] : []),
                ] } : {}) };
            product.interactionProfile = { move: true, rotate: true };
            return {
                label: metadata.label,
                category: metadata.categoryLabel ?? metadata.category,
                keywords: metadata.keywords,
                ...(query.spreadsheet && scope?.kind === 'product'
                    ? { fields: spreadsheetFields(assetId, metadata, selections?.map(s=>s.variantId) ?? [], resourcesByCode) } : {}),
                ...(metadata.browserIcon
                    ? { presentation: {
                        icon: metadata.browserIcon, preview: metadata.browserPreview,
                        description: metadata.description, categoryOrder: metadata.categoryOrder, order: ranks.get(productId ?? assetId),
                        attributes: metadata.browserAttributes ?? [],
                        costs: Object.entries(metadata.statistics?.cost ?? {}).map(([id, quantity]) => {
                            const resource = resourcesByCode.get(id.toLowerCase());
                            return { label: resource?.label ?? id, value: `x${quantity.toLocaleString('en-US', { maximumFractionDigits: 2 })}`,
                                ...(resource?.browserIcon ? { icon: resource.browserIcon } : {}) };
                        }),
                        ...productDetails(assetId, selections, dictionary, resourcesByCode),
                    } }
                    : {}),
                product,
            };
        }),
    };
}
