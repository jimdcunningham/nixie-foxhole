import {readFileSync} from 'node:fs';

const root = new URL('../asset-overrides/', import.meta.url);
const categories = JSON.parse(readFileSync(new URL('categories.json', root), 'utf8')).categories;
const modes = new Map(categories.map(category => [category.id, category.browserOrder]));
const compare = new Intl.Collator('en', {numeric: true});

function readBuildOrder(id) {
    if (!/^[a-z0-9_-]+$/i.test(id)) throw Error('Invalid FoxWatch asset ID: ' + id);
    try {
        const {buildOrder} = JSON.parse(readFileSync(new URL(id + '/manifest.json', root), 'utf8'));
        if (buildOrder === undefined) return Infinity;
        if (!Number.isSafeInteger(buildOrder)) throw Error('Invalid buildOrder for ' + id);
        return buildOrder;
    } catch (error) {
        if (error.code === 'ENOENT') return Infinity;
        throw error;
    }
}

// Only reassign existing presentation slots within the same category. Array
// indices also address icon atlases, so never reorder products themselves.
export function applyExplorerOrder(products, dictionary = {}) {
    const aliases = new Map(Object.entries(dictionary).map(([alias, key]) => [key, alias]));
    const field = key => aliases.get(key) ?? key;
    const order = field('order');
    const groups = new Map();
    for (const {id, data} of products) {
        const category = data?.[field('category')];
        const mode = modes.get(category);
        if (!mode || !Number.isFinite(data[order])) continue;
        const code = (data[field('codeName')] || id).toLowerCase();
        const faction = data[field('faction')];
        const family = (faction === 'c' || faction === 'w') && code.endsWith(faction) ? code.slice(0, -1) : code;
        const rank = mode === 'buildOrder' ? readBuildOrder(id) : 0;
        if (!groups.has(category)) groups.set(category, []);
        groups.get(category).push({data, rank, family, code, id});
    }
    let changed = false;
    for (const group of groups.values()) {
        const slots = group.map(entry => entry.data[order]).sort((a, b) => a - b);
        group.sort((a, b) => a.rank - b.rank || compare.compare(a.family, b.family)
            || compare.compare(a.code, b.code) || compare.compare(a.id, b.id));
        group.forEach(({data}, index) => {
            if (data[order] !== slots[index]) changed = true;
            data[order] = slots[index];
        });
    }
    return changed;
}
