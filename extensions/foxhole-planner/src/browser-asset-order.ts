import type { FoxholeSceneV2AssetMetadata as Asset } from './scene-v2-asset-metadata.ts';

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
    for (const id of ids) if (!attached.has(id)) visit(id);
    // A malformed conversion cycle must never hide its products.
    for (const id of ids) visit(id);
    return ordered;
}
