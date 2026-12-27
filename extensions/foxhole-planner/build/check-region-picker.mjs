// Exercise the built Planner with Studio's actual sandbox, resource cache and dialog protocol.
// Supply the Studio checkout and the preview catalog directory. No network or project is needed.
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {decodeFoxholeCatalogMetadata} from '../src/catalog-keys.mjs';

if (!process.argv[2] || !process.argv[3]) throw Error('Expected <studio-checkout> <preview-directory>');
const studio = resolve(process.argv[2]);
const preview = resolve(process.argv[3]);
const load = createRequire(resolve(studio, 'package.json'));
const {chromium} = load('playwright');
const root = fileURLToPath(new URL('../dist/', import.meta.url));
const manifest = JSON.parse(await readFile(resolve(root, 'nixie.extension.json')));
const raw = await readFile(resolve(root, 'catalog.v1.json'));
const catalog = decodeFoxholeCatalogMetadata(JSON.parse(raw));
const regions = catalog.data.maps.regions.map(({key, name, gridCoord}) => ({key, name, ...gridCoord}));
const generationHash = createHash('sha256').update(raw).digest('hex');
const assets = new Map();
for (const id of ['map.world-light', 'map.region-atlas']) {
    const entry = catalog.sharedResources.find(resource => resource.id === id);
    assert.ok(entry, 'Rebuild Planner with the atlas preview pin before checking ' + id);
    const bytes = await readFile(resolve(preview, 'payload', entry.sha256 + '.webp'));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.sha256);
    assets.set(new URL(entry.sourcePath, manifest.contributes.productCatalogs[0].baseUrl).href, bytes);
}
const bundle = await load('esbuild').build({
    absWorkingDir: studio, platform: 'browser', bundle: true, write: false, format: 'iife',
    define: {'import.meta.client':'true'},
    plugins: [{name:'standalone-plugin', setup(build) {
        build.onResolve({filter:/^#app$/}, () => ({path:'plugin', namespace:'fixture'}));
        build.onLoad({filter:/.*/,namespace:'fixture'}, () => ({contents:'export const defineNuxtPlugin = plugin => plugin;'}));
    }}],
    stdin: {resolveDir: resolve(studio, 'packages/nixie/desktop-extensions'), contents: `
        import {NixieServerExtensionDevelopmentApi} from './server-extensions.client.ts';
        import {NIXIE_EXTENSION_SANDBOX_CSP} from './browser-extension-policy.ts';
        window.policy = NIXIE_EXTENSION_SANDBOX_CSP;
        window.start = async descriptor => {
            const api = new NixieServerExtensionDevelopmentApi(null, {
                distribution: 'published', poll: false,
                loadIndex: async () => ({schemaVersion: 1, extensions: [descriptor]}),
                resourceUrl: (id, hash, path) => location.origin + '/' + path,
            });
            const {id} = descriptor.manifest;
            window.dialog = input => api.runDialog(id, descriptor.generationHash, {dialogId:'regions', ...input});
            window.resizeDialog = (instanceId, width) => api.setPanelBounds({
                extensionId: id, panelId: 'dialog:' + instanceId, bounds: {x:0,y:0,width,height:640},
            });
            const state = await api.getState();
            const extension = state.extensions[0];
            if (!extension?.runtimeAvailable) throw Error(extension?.lastError ?? JSON.stringify(extension).slice(-500));
        };
    `},
});
const browser = await chromium.launch(process.env.CHROME_PATH ? {executablePath: process.env.CHROME_PATH} : {});
try {
    const page = await browser.newPage({viewport: {width: 1050,height: 650}});
    const origin = 'http://localhost:3210';
    let policy;
    const calls = [];
    let deliver;
    const gate = new Promise(resolve => { deliver = resolve; });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
        if (['warning','error'].includes(message.type())) console.warn(message.text().slice(0, 400));
    });
    await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.href === origin + '/') return route.fulfill({contentType:'text/html', body:'<!doctype html><body></body>'});
        if (url.origin === origin && url.pathname.startsWith('/dist/')) {
            assert.ok(!url.pathname.startsWith('/dist/region-picker/'), 'Unexpected bundled picker image');
            const path = resolve(root, url.pathname.slice(6));
            assert.ok(path.startsWith(root.endsWith(sep) ? root : root + sep));
            return route.fulfill({path, headers:{'Access-Control-Allow-Origin':'*',
                ...(path.endsWith('.html') ? {'Content-Security-Policy':policy} : {})}});
        }
        if (assets.has(url.href)) {
            calls.push(url.href);
            await gate;
            return route.fulfill({body:assets.get(url.href), contentType:'image/webp', headers:{'Access-Control-Allow-Origin':'*'}});
        }
        errors.push('Unexpected URL ' + url.href);
        return route.abort();
    });
    const start = async () => {
        await page.goto(origin);
        await page.addScriptTag({content: bundle.outputFiles[0].text});
        policy = await page.evaluate(() => window.policy);
        await page.evaluate(descriptor => window.start(descriptor), {manifest, generationHash, source:'fixture'});
    };
    await start();
    const open = async width => {
        const instanceId = randomUUID();
        const started = performance.now();
        await page.evaluate(async ({instanceId, regions, width}) => {
            await window.dialog({instanceId, phase:'open', input:{regions,regionKeys:[]}});
            window.resizeDialog(instanceId, width);
        }, {instanceId,regions,width});
        const frame = page.frames().find(frame => frame.url().endsWith('/dist/index.html'));
        assert.ok(frame);
        const tiles = frame.locator('.foxhole-region-picker__tile');
        assert.equal(await tiles.count(), regions.length);
        return {instanceId, tiles, frame, started};
    };
    const ready = async ({frame,started}, phase) => {
        await frame.waitForFunction(() => [...document.querySelectorAll('.foxhole-region-picker__map,.foxhole-region-picker__tile')]
            .every(node => getComputedStyle(node).backgroundImage.includes('blob:')), null, {timeout:5000});
        const dimensions = await frame.evaluate(async () => {
            const sources = new Set([...document.querySelectorAll('.foxhole-region-picker__map,.foxhole-region-picker__tile')]
                .map(node => getComputedStyle(node).backgroundImage.slice(5,-2)));
            return Promise.all([...sources].map(async src => {
                const image = new Image();
                image.src = src;
                await image.decode();
                return [image.naturalWidth,image.naturalHeight];
            }));
        });
        assert.equal(dimensions.length, 2);
        const {width,height} = catalog.data.maps.regionAtlas;
        assert.deepEqual(dimensions[1], [width,height]);
        await frame.evaluate(async () => {
            await document.fonts.ready;
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        });
        console.log({phase, dimensions, elapsedMs: Math.round(performance.now()-started), totalImageRequests:calls.length});
    };
    const cold = await open(1028);
    await cold.tiles.first().hover();
    await cold.tiles.first().press('Enter');
    assert.equal(await cold.frame.locator('.is-selected').count(), 1);
    deliver();
    // Exclude the synthetic wait for keyboard interaction from image timing.
    await ready({...cold, started: performance.now()}, 'cold after releasing the delayed responses');
    assert.deepEqual(calls.sort(), [...assets.keys()].sort());
    if (process.env.PICKER_SCREENSHOTS) await page.screenshot({path:resolve(preview,'wide.png')});
    const applied = await page.evaluate(instanceId => window.dialog({instanceId,phase:'apply'}),cold.instanceId);
    const first = await cold.tiles.first().getAttribute('aria-label');
    assert.deepEqual(applied.regionKeys, [regions.find(region => region.name === first).key]);
    await page.evaluate(instanceId => window.dialog({instanceId,phase:'close'}),cold.instanceId);
    assert.equal(await cold.tiles.count(),0);
    const warm = await open(470);
    await ready(warm, 'reopen');
    if (process.env.PICKER_SCREENSHOTS) await page.screenshot({path:resolve(preview,'narrow.png')});
    await page.evaluate(instanceId => window.dialog({instanceId,phase:'close'}),warm.instanceId);
    // Destroy the JS runtime and refuse any subsequent remote asset requests.
    // Only the extension files themselves remain available from the local fixture.
    assets.clear();
    await start();
    const offline = await open(1028);
    await ready(offline, 'fresh runtime with cached assets');
    await page.evaluate(instanceId => window.dialog({instanceId,phase:'close'}),offline.instanceId);
    assert.equal(calls.length, 2);
    assert.deepEqual(errors, []);
} finally {
    await browser.close();
}
