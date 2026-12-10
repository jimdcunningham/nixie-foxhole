import {parseNixieProductCatalogV1, resolveNixieProductCatalogResourcesV1} from '@nixiejs/extension-sdk/scene-v2';
import {foxholeWorldReceiptsUseShortKeys} from './catalog-keys.mjs';

const MAX_DOCUMENT = 16 * 1024 ** 2;
const MAX_RESOURCE = 512 * 1024 ** 2;
const portable = value => typeof value === 'string' && value.length <= 1024 && /^[A-Za-z0-9_./-]+$/.test(value)
    && value.split('/').every(part => part && part !== '.' && part !== '..' && !part.startsWith('.'));
function receipt(value, max = MAX_RESOURCE) {
    if (!value || !/^[a-f0-9]{64}$/.test(value.sha256) || !Number.isSafeInteger(value.byteLength) || value.byteLength < 0 || value.byteLength > max) throw Error('Invalid catalog resource receipt');
    return {sha256: value.sha256, byteLength: value.byteLength};
}
function https(value) {
    const url = new URL(value);
    if (url.href !== value || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || /%/.test(url.pathname)) throw Error('Catalog assets require canonical HTTPS URLs');
    return url;
}
export async function readPinnedCatalogJson(ref, fetcher = fetch) {
    receipt(ref, MAX_DOCUMENT); if (ref.byteLength < 1) throw Error('Invalid catalog document receipt'); https(ref.url);
    const response = await fetcher(ref.url, {credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(60000)});
    if (!response.ok || !response.body) throw Error('Pinned catalog metadata unavailable (' + response.status + ')');
    const output = new Uint8Array(ref.byteLength), reader = response.body.getReader(); let size = 0;
    try {
        while (true) {
            const {done, value} = await reader.read(); if (done) break;
            if (size + value.length > output.length) throw Error('Pinned catalog metadata exceeds receipt');
            output.set(value, size); size += value.length;
        }
    } finally {void reader.cancel().catch(() => {}); reader.releaseLock();}
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', output))].map(n => n.toString(16).padStart(2, '0')).join('');
    if (size !== output.length || hash !== ref.sha256) throw Error('Pinned catalog metadata integrity mismatch');
    return JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(output));
}

/** Private tooling uses the same immutable catalog as Planner, without another mapping publication. */
export async function loadFoxholeCatalogLibrary(pin, read = readPinnedCatalogJson) {
    if (pin.schemaVersion !== 1) throw Error('Unsupported catalog pin');
    const base = https(pin.baseUrl), namespace = new URL('foxhole-planner/', base), catalogUrl = https(pin.catalog.url);
    if (catalogUrl.origin !== namespace.origin || !catalogUrl.pathname.startsWith(namespace.pathname)) throw Error('Catalog pin escapes Foxhole namespace');
    receipt(pin.catalog, MAX_DOCUMENT);
    return createFoxholeCatalogLibrary(pin.baseUrl, await read(pin.catalog));
}

function worldContentFiles(contentResources, worldBaseUrl, shortKeys) {
    if (!contentResources || typeof contentResources !== 'object' || Array.isArray(contentResources)
        || Object.keys(contentResources).length > 65536) throw Error('Invalid world catalog inventory');
    const files = new Map();
    for (const [path, encoded] of Object.entries(contentResources)) {
        const raw = shortKeys ? {sha256: encoded?.a, byteLength: encoded?.b, mediaType: encoded?.c} : encoded;
        if (!/^content\/(br|raw)\/[a-f0-9]{64}\/asset\.[a-z0-9]+$/.test(path) || typeof raw?.mediaType !== 'string') {
            throw Error('Invalid world content identity');
        }
        const entry = {path: 'world/' + path, ...receipt(raw), mediaType: raw.mediaType};
        files.set(entry.path, {url: new URL(path, worldBaseUrl).href, entry});
    }
    return files;
}

/** Used only by explicit offline downloads and publication review. */
export async function readFoxholeWorldOfflineFiles(library, read = readPinnedCatalogJson) {
    if (!library.worldOfflineInventory) return new Map();
    const document = await read(library.worldOfflineInventory);
    if (document?.version !== 1) throw Error('Unsupported world offline inventory');
    return worldContentFiles(document.contentResources, library.worldBaseUrl, true);
}

/** When supplied, verifiedEntries must come from the host that verified this exact document. */
export function createFoxholeCatalogLibrary(baseUrl, value, verifiedEntries) {
    const base = https(baseUrl), namespace = new URL('foxhole-planner/', base);
    const location = source => {
        if (!portable(source)) throw Error('Invalid catalog source path');
        const url = https(new URL(source, base).href);
        if (url.origin !== namespace.origin || !url.pathname.startsWith(namespace.pathname)) throw Error('Catalog source escapes Foxhole namespace');
        return url.href;
    };
    const catalog = verifiedEntries ? value : parseNixieProductCatalogV1(value);
    const shortWorldKeys = foxholeWorldReceiptsUseShortKeys(catalog);
    if (catalog.releaseRoot) throw Error('Private tools require the canonical shared-content catalog');
    const byPath = verifiedEntries ?? new Map(resolveNixieProductCatalogResourcesV1(catalog).assets.map(row => [row.path, row]));
    const files = new Map();
    const aliases = catalog.data?.privateFiles;
    if (!aliases || typeof aliases !== 'object' || Array.isArray(aliases) || Object.keys(aliases).length > 65536) throw Error('Missing private catalog file associations');
    for (const [path, logical] of Object.entries(aliases)) {
        const entry = byPath.get(logical);
        if (!portable(path) || !entry) throw Error('Invalid private catalog file association');
        files.set(path, {url: location(entry.sourcePath ?? entry.path), entry});
    }
    const world = catalog.data?.world;
    let worldIndex, worldBaseUrl, worldOfflineInventory, worldRegionIds;
    if (world) {
        if (world.contentRoot !== 'foxhole-planner/world/') throw Error('Invalid world catalog inventory');
        worldBaseUrl = new URL(world.contentRoot, base).href;
        const root = byPath.get(world.indexResourcePath);
        if (!root || root.mediaType !== 'application/json') throw Error('Missing pinned world index');
        worldIndex = {url: location(root.sourcePath ?? root.path), ...receipt(root)};
        if (world.regionIds !== undefined) {
            const ids = world.regionIds;
            if (!Array.isArray(ids) || ids.length > 256 || new Set(ids).size !== ids.length
                || ids.some(id => typeof id !== 'string' || !/^[a-z0-9-]{1,64}$/.test(id))) throw Error('Invalid world region list');
            worldRegionIds = ids;
        }
        if (world.offlineInventoryResourcePath !== undefined) {
            const offline = byPath.get(world.offlineInventoryResourcePath);
            if (!offline || offline.mediaType !== 'application/json' || world.contentResources !== undefined) {
                throw Error('Invalid pinned world offline inventory');
            }
            worldOfflineInventory = {url: location(offline.sourcePath ?? offline.path), ...receipt(offline)};
        } else {
            for (const [path, row] of worldContentFiles(world.contentResources, worldBaseUrl, shortWorldKeys)) {
                if (files.has(path)) throw Error('Conflicting world catalog file');
                files.set(path, row);
            }
        }
    }
    const delivery = catalog.data?.modelDeliveryV1;
    function modelDelivery(path) {
        const original = files.get(path)?.entry.path;
        if (!original || delivery?.version !== 1 || !delivery.models || !Object.hasOwn(delivery.models, original)) return;
        const plan = byPath.get(delivery.models[original]);
        if (plan?.mediaType !== 'application/json') throw Error('Missing pinned world model plan: ' + path);
        const dependencies = new Set(plan.dependencies);
        return {
            plan: {url: location(plan.sourcePath ?? plan.path), entry: plan},
            dependency(logical) {
                const entry = byPath.get(logical);
                if (!dependencies.has(logical) || !entry) throw Error('Unpinned world model dependency: ' + logical);
                return {url: location(entry.sourcePath ?? entry.path), entry};
            },
        };
    }
    return {catalog, files, worldIndex, worldBaseUrl, worldOfflineInventory, worldRegionIds, modelDelivery, resolve(path) {
        const row = files.get(path); if (!row) throw Error('Asset absent from pinned catalog: ' + path);
        return row.url;
    }};
}
