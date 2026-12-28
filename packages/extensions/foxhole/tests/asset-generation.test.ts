import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import {createFoxholeAssetGenerationSelector, readFoxholeProductCatalog} from '../app/utils/asset-generation.ts';
const generation = (generationHash: string) => ({generationHash, readProductCatalog: async () => ({baseUrl: 'https://assets.example/', sha256: generationHash, text: '{}'})});
test('selected generation stages immutable data, reuses prepared versions, and clears on disable', async () => {
    const prepared: string[] = [], installed: (string | null)[] = [];
    const select = createFoxholeAssetGenerationSelector(async value => {prepared.push(value.generationHash); return value.generationHash;},
        value => {installed.push(value);});
    const a = await select(generation('a'));
    assert.deepEqual(installed, []); a();
    (await select(generation('a')))();
    (await select(generation('b')))();
    (await select(generation('c')))();
    (await select(generation('a')))();
    (await select(null))();
    assert.deepEqual(prepared, ['a', 'b', 'c']);
    assert.deepEqual(installed, ['a', 'b', 'c', 'a', null]);
});
test('a failed generation can retry without changing the installed version', async () => {
    let attempts = 0, installed: string | null = null;
    const select = createFoxholeAssetGenerationSelector(async value => {
        if (++attempts === 1) throw new Error('catalog integrity');
        return value.generationHash;
    }, value => {installed = value;});
    await assert.rejects(select(generation('broken')), /catalog integrity/);
    assert.equal(installed, null);
    (await select(generation('broken')))();
    assert.equal(installed, 'broken'); assert.equal(attempts, 2);
});

test('concurrent preparation shares one catalog read and can retry a rejected generation', async () => {
    const entries = new Map();
    let reads = 0;
    const selected = {generationHash: 'selected', readProductCatalog: async () => {
        if (++reads === 1) throw Error('Catalog unavailable');
        return {baseUrl: 'https://assets.example/', sha256: 'selected', text: '{"products":[]}', entries};
    }};
    const failing = readFoxholeProductCatalog(selected);
    assert.equal(readFoxholeProductCatalog({...selected}), failing);
    await assert.rejects(failing, /unavailable/);
    const [delivery, previews] = await Promise.all([readFoxholeProductCatalog({...selected}), readFoxholeProductCatalog(selected)]);
    assert.equal(delivery, previews);
    assert.equal(delivery.entries, entries);
    assert.deepEqual(previews.catalog.products, []);
    assert.equal(reads, 2);
});

test('Studio can discover installed regions without fetching world metadata until the map loads', async () => {
    const requests: string[] = [];
    const index = {version: 1, regions: {homeregionc: {}, deadlands: {}}};
    let failIndex = true;
    const receipt = (resource: string) => ({url: 'https://assets.example/' + resource, sha256: 'hash', byteLength: 10});
    const library = {
        files: new Map(['manifest.v1.json', 'maps/map-data.v1.json'].map(path => [path, {
            ...receipt(path), entry: {...receipt(path), mediaType: 'application/json'},
        }])),
        worldRegionIds: ['homeregionc', 'deadlands'],
        worldIndex: receipt('world-directory.json'),
        worldOfflineInventory: receipt('world-offline.json'),
        worldBaseUrl: 'https://assets.example/world/',
    };
    class Cache {
        async loadVerified(url: string) {
            requests.push(url);
            if (url === library.worldIndex.url && failIndex) throw Error('World temporarily unavailable');
            return new TextEncoder().encode(JSON.stringify(url === library.worldIndex.url ? index : {}));
        }
    }
    const source = readFileSync(new URL('../app/utils/asset-delivery.ts', import.meta.url), 'utf8')
        .replace(/^import .+$/gm, '').replace(/^export /gm, '').replaceAll('import.meta.dev', 'false');
    const manifestSteps: string[] = [];
    const delivery = runInNewContext(stripTypeScriptTypes(source) + '\n({prepareFoxholeAssetGeneration, hasSelectedFoxholeSpatialRegion, foxholeWorldAssetDelivery})', {
        activateIconMods(id: string) { assert.equal(id, 'modern'); },
        shallowRef: (value: unknown) => ({value}), NixiePersistentExtensionResourceCache: Cache,
        NixieExtensionResourceUsage: class {}, TextEncoder, TextDecoder, crypto,
        createFoxholeAssetGenerationSelector, readFoxholeProductCatalog, createFoxholeCatalogLibrary: () => library,
        configureWorldAssetLocations() {}, installFoxholeAssetLocations() {}, installFoxholeMapData() {}, installFoxholeManifest() {},
        prepareFoxholeManifest() {
            manifestSteps.push('validate');
            return () => manifestSteps.push('activate');
        },
        parseFoxholePublishedMapData: () => ({}),
    });
    const activate = await delivery.prepareFoxholeAssetGeneration(generation('modern'), 'published');
    assert.deepEqual(manifestSteps, ['validate']);
    activate();
    assert.deepEqual(manifestSteps, ['validate', 'activate']);
    assert.equal(delivery.hasSelectedFoxholeSpatialRegion('HomeRegionC'), true);
    assert.deepEqual(requests, ['https://assets.example/manifest.v1.json', 'https://assets.example/maps/map-data.v1.json']);

    const {loadIndex} = delivery.foxholeWorldAssetDelivery();
    await assert.rejects(loadIndex(), /temporarily unavailable/);
    failIndex = false;
    const [first, second] = await Promise.all([loadIndex(), loadIndex()]);
    assert.equal(first, second);
    assert.deepEqual(Object.keys(first.regions), Object.keys(index.regions));
    assert.equal(requests.filter(url => url === library.worldIndex.url).length, 2, 'one failed attempt and one shared retry');
    assert.equal(requests.includes(library.worldOfflineInventory.url), false);
});

test('a development world keeps local terrain URLs and lazily resolves its pinned model plan on the Studio mirror', async () => {
    const origin = 'http://127.0.0.1:3000';
    const prefix = 'https://assets.example/foxhole-planner/objects/';
    const endpoint = '/api/nixie/dev/foxhole-catalog-objects/';
    const path = 'types/structures/refinery/refinery.glb';
    const object = 'a'.repeat(64) + '.json';
    let catalogReads = 0;
    let locations: {resolve(path: string): string; catalogModel?: (path: string, options: {solidMap: boolean}) => {key: string} | undefined} | null = null;
    const source = readFileSync(new URL('../app/utils/asset-delivery.ts', import.meta.url), 'utf8')
        .replace(/^import .+$/gm, '').replace(/^export /gm, '').replaceAll('import.meta.dev', 'true');
    const delivery = runInNewContext(stripTypeScriptTypes(source) + '\n({prepareFoxholeAssetGeneration})', {
        activateIconMods(id: string) { assert.equal(id, 'local'); },
        shallowRef: (value: unknown) => ({value}), URL, window: {location: {origin, href: origin + '/project/test'}},
        NixiePersistentExtensionResourceCache: class {}, NixieExtensionResourceUsage: class {},
        createFoxholeAssetGenerationSelector, readFoxholeProductCatalog,
        createLocalFoxholeAssetDelivery: (base: string) => ({
            resolve: (name: string) => new URL(name, base).href, world: {loadIndex: async () => ({regions: {deadlands: {}}})},
        }),
        createFoxholeCatalogLibrary: () => ({
            modelDelivery: (name: string) => name === path ? {plan: {url: prefix + object, entry: {sha256: 'a'.repeat(64)}}} : undefined,
        }),
        configureWorldAssetLocations: (value: typeof locations) => {locations = value;},
        installFoxholeAssetLocations() {}, installFoxholeMapData() {}, installFoxholeManifest() {},
    });
    const selected = {...generation('local'), distribution: 'development', async readProductCatalog() {
        catalogReads++;
        return {baseUrl: 'https://assets.example/', sha256: 'local', text: '{"data":{"modelDeliveryV1":{"version":1}}}'};
    }};
    const activate = await delivery.prepareFoxholeAssetGeneration(selected, 'local', {sourcePrefix: prefix, endpoint});
    assert.equal(locations, null);
    activate();
    const installed = locations as unknown as NonNullable<typeof locations>;
    assert.equal(catalogReads, 1);
    assert.equal(installed.resolve('world/index.json'), origin + '/foxhole/assets/world/index.json');
    assert.equal(installed.catalogModel?.(path, {solidMap: true})?.key, JSON.stringify([origin + endpoint + object, 'a'.repeat(64), 'solid', undefined]));
    assert.equal(installed.catalogModel?.('unknown.glb', {solidMap: true}), undefined);
});
