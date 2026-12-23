import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import { isFoxholeRegionUnavailable } from '../app/plugins/foxhole/nixie/map/region-availability.ts';

const controller = readFileSync(new URL('../app/plugins/foxhole/nixie/map/controller.ts', import.meta.url), 'utf8');
const renderer = readFileSync(new URL('../app/plugins/foxhole/nixie/map/renderer.ts', import.meta.url), 'utf8');

test('an availability update evicts stale combat data while retaining published region labels', () => {
    const method = controller.match(/    private clearUnavailableRegionCache\([\s\S]*?\n    \}/)![0];
    const clear = runInNewContext(stripTypeScriptTypes(method.replace('private clearUnavailableRegionCache', 'function clearUnavailableRegionCache') + '\nclearUnavailableRegionCache;'), {
        isFoxholeRegionUnavailable,
        publishFoxholeMapSearchCache() {},
    });
    const labels = { items: [{ text: 'Blackwatch' }] };
    const activeData = { icons: { items: [{ iconType: 1 }] } };
    const removed: string[] = [];
    const state = {
        warData: { availableMapKeys: ['DeadLandsHex'] },
        publishedMapFallback: { GodcroftsHex: { labels } },
        cachedMaps: { DeadLandsHex: activeData, GodcroftsHex: { ...activeData, reports: { version: 2 } } },
        warAPIStorage: { removeItem: (key: string) => removed.push(key) },
    };
    clear.call(state);
    assert.equal(state.cachedMaps.DeadLandsHex, activeData);
    assert.equal(state.cachedMaps.GodcroftsHex, state.publishedMapFallback.GodcroftsHex);
    assert.deepEqual(removed, ['GodcroftsHex']);
});

test('an icon texture that finishes after its region closes cannot restore stale icons', async () => {
    const methods = [
        renderer.match(/    private async syncRegionIcons\([\s\S]*?\n    \}/)![0].replace('private async syncRegionIcons', 'async function syncRegionIcons'),
        renderer.match(/    private clearRegionIcons\([\s\S]*?\n    \}/)![0].replace('private clearRegionIcons', 'function clearRegionIcons'),
    ];
    const { syncRegionIcons, clearRegionIcons } = runInNewContext(stripTypeScriptTypes([...methods, '({ syncRegionIcons, clearRegionIcons });'].join('\n')), {
        isFoxholeRegionUnavailable,
        FOXHOLE_MAP_ICONS: { 1: { key: 'base' } },
    });
    let finishTexture!: () => void;
    const texture = new Promise<void>(resolve => { finishTexture = resolve; });
    const war = { availableMapKeys: ['GodcroftsHex'] };
    const state = { context: { getWarData: () => war, readMapSettings: () => ({}) }, loadMapIconTexture: () => texture, clearRegionIcons };
    const view = {
        region: { key: 'GodcroftsHex', staticIcons: [] },
        liveIconsVersion: null,
        liveIconsBuildId: 0,
        liveIcons: { children: [], removeChildren: () => [] },
    };
    const pending = syncRegionIcons.call(state, view, { version: 1, items: [{ iconType: 1 }] });
    war.availableMapKeys = [];
    await syncRegionIcons.call(state, view, undefined);
    finishTexture();
    await pending;
    assert.equal(view.liveIconsVersion, null);
    assert.equal(view.liveIconsBuildId, 2);

    war.availableMapKeys = ['GodcroftsHex'];
    const offline = { ...state, baseSiteIcons: () => [{ iconType: 1 }], loadMapIconTexture: () => texture };
    const building = syncRegionIcons.call(offline, view, undefined);
    assert.equal(view.liveIconsVersion, 'static');
    clearRegionIcons.call(offline, view);
    await building;
});

test('a cache load completing after canvas teardown cannot resume the retired renderer', async () => {
    const method = controller.match(/    private async syncRenderer\([\s\S]*?\n    \}/)![0];
    const sync = runInNewContext(stripTypeScriptTypes(method.replace('private async syncRenderer', 'async function syncRenderer') + '\nsyncRenderer;'));
    let finish: () => void = () => {};
    const cache = new Promise<void>(resolve => { finish = resolve; });
    const state = { isDestroyed: false, syncPending: false, renderer: {},
        readMapSettings: () => ({ enabled: true }), needsLiveData: () => true,
        syncViewportGridSuppression() {}, pluginContext: { session: { sceneViewActive: { value: true } } },
        mountRendererIfNeeded: async () => {}, ensureCacheLoaded: () => cache };
    const pending = sync.call(state);
    await Promise.resolve();
    state.isDestroyed = true;
    state.renderer = null as any;
    finish();
    await pending;
});

test('a destroyed map renderer ignores a late live-data synchronization', () => {
    const method = renderer.match(/    sync\(\): void \{[\s\S]*?\n    \}/)![0];
    const sync = runInNewContext(stripTypeScriptTypes(method.replace('sync(): void', 'function sync(): void') + '\nsync;'));
    sync.call({ root: { destroyed: true }, context: { readMapSettings() { throw new Error('Retired context was used'); } } });
});


test('a late initialization abort cannot tear down an already destroyed map twice', () => {
    const method = renderer.match(/    teardown\(\): void \{[\s\S]*?\n    \}/)![0];
    const teardown = runInNewContext(stripTypeScriptTypes(method.replace('teardown(): void', 'function teardown(): void') + '\nteardown;'));
    teardown.call({ root: { destroyed: true } });
});

test('a region texture finishing after its initialization retires cannot create a detached view', async () => {
    const method = renderer.match(/    private async createRegionView\([\s\S]*?\n    \}/)![0];
    const create = runInNewContext(stripTypeScriptTypes(method.replace('private async createRegionView', 'async function createRegionView') + '\ncreateRegionView;'), {
        getFoxholeRegionPosition: () => ({ x: 0, y: 0 }),
    });
    let finish: (value: unknown) => void = () => {};
    const pending = new Promise(resolve => { finish = resolve; });
    const state = { initializationEpoch: 1, context: { readMapSettings: () => ({ enabled: true }) },
        resolveBaseRegionTexturePath: () => 'base', loadRegionTexture: () => pending,
        isInitializationStillActive(epoch: number) { return epoch === this.initializationEpoch; } };
    const loading = create.call(state, {});
    state.initializationEpoch++;
    finish({});
    await loading;
});

test('retired map initialization cannot replace the accepted generation settings', async () => {
    const method = controller.match(/    private async syncRenderer\([\s\S]*?\n    \}/)![0];
    const sync = runInNewContext(stripTypeScriptTypes(method.replace('private async syncRenderer', 'async function syncRenderer') + '\nsyncRenderer;'));
    let finish!: () => void;
    const initialization = new Promise<void>(resolve => {finish = resolve;});
    let started!: () => void;
    const initializationStarted = new Promise<void>(resolve => {started = resolve;});
    const state = {isDestroyed: false, syncPending: false, mapGeneration: 1,
        renderer: {hasInitialized: false, ensureInitialized: () => {started(); return initialization;}},
        lastSettingsSignature: '', readMapSettings: () => ({enabled: true}), needsLiveData: () => true,
        syncViewportGridSuppression() {}, pluginContext: {session: {sceneViewActive: {value: true}}},
        mountRendererIfNeeded: async () => {}, ensureCacheLoaded: async () => {}};
    const pending = sync.call(state);
    await initializationStarted;
    state.mapGeneration = 2;
    state.renderer = {hasInitialized: true, ensureInitialized: async () => {}};
    state.lastSettingsSignature = 'accepted-generation';
    state.syncPending = true;
    finish(); await pending;
    assert.equal(state.lastSettingsSignature, 'accepted-generation');
    assert.equal(state.syncPending, true, 'the retired initializer does not unlock the accepted initializer');
});
