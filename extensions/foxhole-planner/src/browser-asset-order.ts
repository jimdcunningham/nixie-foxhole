import type { FoxholeSceneV2AssetMetadata as Asset } from './scene-v2-asset-metadata.ts';

// Explorer presentation only. Game Kitchen used explicit categoryOrder groups
// for these menus and code order for ties. Prefixes include new variants.
const menuGroups: Record<string, string[]> = {
    trains: ['smalltrainengine', 'smalltrainresource', 'smalltrainmaterial', 'smalltrainliquid', 'smalltrainshipping',
        'smalltrain', 'trainengine', 'traincoal', 'trainflatbed', 'traininfantry', 'traincombatcar', 'trainlrartillery', 'trainhospital', 'traincaboose'],
    shippables: ['materialplatform', 'resourcecontainer', 'shipping', 'liquidcontainer', 'concrete', 'construction', 'emplaced', 'shippart', 'rocketpart', 'fort'],
    vehicles: ['bicycle', 'motorcycle', 'trailer', 'scoutvehicle', 'truck', 'heavytruck', 'ambulance', 'bus', 'flatbed', 'harvester'],
    naval: ['barge', 'freighter', 'scoutvehicle', 'landing', 'lightboat', 'mediumboat', 'mineboat', 'gunboat', 'submarine', 'largeship'],
    fortifications: ['relicbase', 'townbase', 'garrisonstation', 'town', 'hospital', 'keep', 'observationtower', 'borderbase', 'coastalgun', 'aagun'],
    logistics: ['constructionyard', 'factory', 'massproduction', 'refinery', 'seaport', 'storagefacility', 'vehiclefactory',
        'aircraft', 'shipyard', 'engineeringcenter', 'componentmine', 'scrapmine', 'sulfurmine', 'facilitymine'],
};
const codeMenus = new Set(['weaponry', 'armor', 'tank', 'aircraft', 'relics', 'garrisons', 'smallarms', 'heavyarms',
    'heavyammo', 'utility', 'medical', 'supplies', 'parts', 'uniforms', 'deployable']);

function orderedRoots(ids: string[], dictionary: Record<string, Asset>): string[] {
    const categories = new Map<string, string[]>();
    for (const id of ids) {
        const category = dictionary[id]!.category ?? '';
        const roots = categories.get(category) ?? [];
        roots.push(id);
        categories.set(category, roots);
    }
    const compare = new Intl.Collator('en', { numeric: true });
    return [...categories].flatMap(([category, roots]) => {
        const groups = menuGroups[category];
        // Keep native build order for construction menus and unknown categories.
        if (!groups && !codeMenus.has(category)) return roots;
        return roots.map(id => {
            const { codeName, faction } = dictionary[id]!;
            const code = codeName.toLowerCase();
            const group = groups?.findIndex(prefix => code.startsWith(prefix)) ?? -1;
            // Group packed and deployed copies, even when the latter has no faction.
            const deployed = category === 'deployable' && code.startsWith('deployed');
            // The deployed ISG omits the packed item's tripod and faction suffix.
            const key = code === 'deployedisg' ? 'isgtc' : deployed ? code.slice('deployed'.length) : code;
            const side = deployed ? dictionary[key]?.faction : faction;
            const family = (side === 'c' || side === 'w') && key.endsWith(side) ? key.slice(0, -1) : key;
            return { id, group: group < 0 ? groups?.length ?? 0 : group, family, key, deployed };
        }).sort((a, b) => a.group - b.group || compare.compare(a.family, b.family)
            || compare.compare(a.key, b.key) || Number(a.deployed) - Number(b.deployed)).map(entry => entry.id);
    });
}

/** FoxWatch publishes assets in build order. Only the base piece reliably
 * has a menu position. Resolve families before filtering, localization-dependent
 * sorting or pagination can separate the members. */
export function browserAssetOrder(dictionary: Record<string, Asset>): string[] {
    const ids = Object.keys(dictionary).sort((a, b) => (dictionary[a]!.order ?? 0) - (dictionary[b]!.order ?? 0));
    const codes = new Map(ids.map(id => [dictionary[id]!.codeName.toLowerCase(), id]));
    const resolve = (key?: string | null) => key ? codes.get(key.toLowerCase()) ?? (Object.hasOwn(dictionary, key) ? key : undefined) : undefined;
    const children = new Map<string, string[]>();
    const attached = new Set<string>();
    const attach = (parent: string | undefined, child: string | undefined) => {
        if (!parent || !child || parent === child || attached.has(child)
            || dictionary[parent]!.category !== dictionary[child]!.category) return;
        const siblings = children.get(parent) ?? [];
        siblings.push(child);
        children.set(parent, siblings);
        attached.add(child);
    };

    // A dig site upgrades to tier one but shouldn't determine its menu position.
    const sites = new Map<string, string>();
    for (const id of ids) {
        const asset = dictionary[id]!;
        if (asset.isDestroyed || asset.isBreached) continue;
        const lower = resolve(asset.downgradeStructureId ?? asset.parentStructureId);
        const site = lower && dictionary[lower];
        if (lower && site && asset.tier === 1 && site.implicitUpgradeTier === 1
            && !site.isDestroyed && !site.isBreached && site.category === asset.category) {
            sites.set(id, lower);
            attached.add(lower);
        } else attach(lower, id);
    }

    // Collect tier-one conversions first. Higher tiers add more choices,
    // but those should not split the dig site from its completed pieces.
    const family = (id: string) => {
        const seen = new Set<string>();
        while (!seen.has(id)) {
            seen.add(id);
            const asset = dictionary[id]!;
            const lower = resolve(asset.downgradeStructureId);
            if (!lower || !dictionary[lower]!.tier || dictionary[lower]!.category !== asset.category) break;
            id = lower;
        }
        return id;
    };

    // Several rooms share a destroyed bunker. Use the matching base code
    // to disambiguate shared targets and to pair unlinked breached states.
    const damagedParents = new Map<string, string>();
    for (const id of ids) {
        const destroyed = resolve(dictionary[id]!.destroyedAssetId);
        if (destroyed) damagedParents.set(destroyed, id);
    }
    const states = new Map<string, string[]>();
    for (const id of ids) {
        const asset = dictionary[id]!;
        if (!asset.isDestroyed && !asset.isBreached) continue;
        const base = resolve(asset.codeName.replace(/destroyed|breached/ig, '')) ?? damagedParents.get(id)
            ?? resolve(asset.parentStructureId);
        if (!base || base === id || dictionary[base]!.category !== asset.category) continue;
        const variants = states.get(base) ?? [];
        if (asset.isBreached) variants.unshift(id);
        else variants.push(id);
        states.set(base, variants);
        attached.add(id);
    }

    // Preserve native conversion order, including nested large foundations.
    // Production targets in other categories aren't variants of the factory.
    const sources = ids.filter(id => dictionary[id]!.conversionStructureIds?.length)
        .sort((a, b) => (dictionary[a]!.tier ?? 0) - (dictionary[b]!.tier ?? 0));
    for (const id of sources) {
        const base = family(id);
        for (const code of dictionary[id]!.conversionStructureIds ?? []) attach(base, resolve(code));
    }

    const ordered: string[] = [];
    const seen = new Set<string>();
    function visit(id: string) {
        if (seen.has(id)) return;
        seen.add(id);
        const site = sites.get(id);
        if (site) visit(site);
        ordered.push(id);
        for (const state of states.get(id) ?? []) visit(state);
        for (const child of children.get(id) ?? []) visit(child);
    }
    for (const id of orderedRoots(ids.filter(id => !attached.has(id)), dictionary)) visit(id);
    // A malformed conversion cycle must never hide its products.
    for (const id of ids) visit(id);
    return ordered;
}
