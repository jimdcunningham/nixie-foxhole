import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { brotliDecompressSync } from 'node:zlib';
import { digest, readPlan } from './download.mjs';
import { measureInteraction } from './interaction.mjs';

const { values } = parseArgs({ options: {
    studio: { type: 'string' }, port: { type: 'string', default: '3002' }, corpus: { type: 'string' },
    out: { type: 'string' }, ids: { type: 'string' }, payload: { type: 'string', multiple: true },
    debug: { type: 'boolean' }, screenshots: { type: 'boolean' },
} });
if (!values.studio || !values.ids || !values.corpus || !values.payload?.length || !values.out || !/^\d+$/.test(values.port)) {
    throw new Error('Use --studio <repo> --port <dev port> --corpus <path> --payload <cache> --ids <json> --out <ndjson>');
}
const { chromium } = createRequire(resolve(values.studio, 'package.json'))('playwright');
const origin = 'http://localhost:' + values.port;
const corpus = JSON.parse(readFileSync(join(values.corpus, 'manifest.json')));
const selected = JSON.parse(readFileSync(values.ids));
const entries = new Map(corpus.entries.map(row => [row.id, row]));
const log = (...args) => { if (values.debug) console.log(...args); };
const ms = start => Math.round(performance.now() - start);

function installObserver() {
    const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, data) {
        if (key === 'nixie:local-projects:v1') {
            const id = data.match(/local-[0-9a-f-]{32,}/)?.[0];
            if (id) save.call(this, 'nixie.server-extensions.project-selection.v1', JSON.stringify({ [id]: ['nixie.foxhole-planner'] }));
        }
        return save.call(this, key, data);
    };
    const monitor = window.benchmark = { slowest: 0 };
    new PerformanceObserver(list => {
        for (const task of list.getEntries()) monitor.slowest = Math.max(monitor.slowest, task.duration);
    }).observe({ type: 'longtask' });
    const counts = new MutationObserver(() => {
        const entities = document.body?.textContent?.match(/Entities:\s*([\d,]+)/i);
        if (!entities) return;
        monitor.empty ??= performance.now();
        if (Number(entities[1].replaceAll(',', '')) > 0) {
            monitor.populated = performance.now();
            counts.disconnect();
        }
    });
    counts.observe(document, { subtree: true, childList: true, characterData: true });
    new MutationObserver(list => {
        for (const { target } of list) {
            const prepared = Number(target.dataset.nixieRenderPreparedEntities);
            const materialized = Number(target.dataset.nixieRenderMaterializedEntities);
            if (prepared > 0 && !monitor.render) {
                const retained = Number(target.dataset.nixieRenderRetainedContentEntities) || 0;
                monitor.render = { prepared, materialized, retained, time: performance.now() };
            }
        }
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-nixie-render-sync-count'] });
}

async function offline(route, result, bytes) {
    const url = new URL(route.request().url());
    if (url.href === origin + '/input.plan') return route.fulfill({ body: bytes, contentType: 'application/octet-stream' });
    if (url.origin === origin || url.protocol === 'blob:') return route.continue();
    const hash = url.pathname.match(/[a-f0-9]{64}/)?.[0];
    if (hash && url.hostname === 'assets.nixiejs.com') {
        for (const root of values.payload) {
            for (const [suffix, contentType] of Object.entries({
                json: 'application/json', webp: 'image/webp', glb: 'model/gltf-binary', ktx2: 'image/ktx2',
            })) {
                const file = join(root, hash + '.' + suffix);
                if (!existsSync(file)) continue;
                let body = readFileSync(file);
                if (digest(body) !== hash) continue;
                if (url.pathname.includes('/br/')) {
                    try { body = brotliDecompressSync(body); } catch { /* previously decoded */ }
                }
                result.assetHits++;
                return route.fulfill({ body, contentType, headers: { 'Access-Control-Allow-Origin': '*' } });
            }
        }
        result.assetMisses++;
    }
    return route.abort();
}

async function run(browser, entry) {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, serviceWorkers: 'block' });
    const result = { id: entry.id, version: entry.version, sha256: entry.sha256, assetHits: 0, assetMisses: 0, pageErrors: 0 };
    const p = await ctx.newPage();
    const button = name => p.getByRole('button', { name, exact: true }).first();
    const start = performance.now();
    p.setDefaultTimeout(30_000);
    p.on('pageerror', () => result.pageErrors++);
    const cdp = await ctx.newCDPSession(p);
    result.browserVersion = browser.version();
    let stage = 'open';
    async function rendered(label, since) {
        await p.waitForFunction(() => !!window.benchmark.render, null, { timeout: 100_000 });
        const mark = await p.evaluate(() => ({ ...window.benchmark, now: performance.now() }));
        const { prepared, materialized, retained, time } = mark.render;
        result[label + 'Ms'] = Math.round(performance.now() - since - (mark.now - time));
        if (mark.populated && time >= mark.populated) {
            result[label + 'LoadMs'] = Math.round(mark.populated - mark.empty);
            result[label + 'RenderMs'] = Math.round(time - mark.populated);
        }
        result[label + 'Prepared'] = prepared;
        result[label + 'Rendered'] = materialized + retained;
        result[label + 'LongestTaskMs'] = Math.round(mark.slowest);
        log(label, result[label + 'Ms'], prepared, materialized);
        if (prepared !== materialized + retained) {
            result.error ??= stage + ': Incomplete canvas sync';
            result[label + 'IncompleteMs'] = result[label + 'Ms'];
            delete result[label + 'Ms'];
            delete result[label + 'RenderMs'];
        }
        await p.waitForTimeout(1200);
        await cdp.send('HeapProfiler.collectGarbage');
        result[label + 'HeapMiB'] = Math.round((await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576);
    }
    try {
        const bytes = readPlan(values.corpus, entry);
        await ctx.route('**/*', route => offline(route, result, bytes));
        await p.addInitScript(installObserver);
        await p.goto(origin + '/workspace/offline/projects', { waitUntil: 'domcontentloaded', timeout: 120_000 });
        const picker = p.locator('[aria-label="Import Project"]').first();
        await picker.waitFor({ timeout: 60_000 });
        await p.waitForTimeout(1200);
        await p.evaluate(async () => {
            const file = new File([await (await fetch('/input.plan')).blob()], 'benchmark.plan');
            window.showOpenFilePicker = async () => [{ getFile: async () => file }];
            window.benchmark.slowest = 0;
        });
        stage = 'picker';
        const click = performance.now();
        await picker.click();
        await button('Import').waitFor({ timeout: 60_000 });
        result.browserPickerMs = ms(click);
        await button('Import').click();
        stage = 'project';
        await p.waitForURL('**/project/local-*', { timeout: 90_000 });
        const close = p.getByText('Close', { exact: true }).last();
        // Clean imports go straight to the scene. Only some plans show a report.
        const canvas = p.locator('canvas[data-nixie-render-materialized-entities]:not([data-nixie-render-materialized-entities="0"])');
        const enable = button('Allow and Enable');
        await close.or(enable).or(canvas).filter({ visible: true }).first().waitFor({ timeout: 100_000 });
        if (await enable.isVisible()) await enable.click();
        if (await close.isVisible()) await close.click();
        log('project opened', ms(click));
        stage = 'import';
        await rendered('browserImport', click);
        stage = 'reload';
        const reload = performance.now();
        await p.reload({ waitUntil: 'domcontentloaded', timeout: 120_000 });
        if (await button('Allow and Enable').isVisible()) await button('Allow and Enable').click();
        await rendered('browserReload', reload);
        if (result.browserImportRendered !== result.browserReloadRendered) throw new Error('Visual counts changed after reload');
        stage = 'interaction';
        Object.assign(result, await measureInteraction(p));
        if (values.debug) log('ui', await p.evaluate(() => ({
            rows: [...document.querySelectorAll('.nixie-scene-explorer__tree [role=treeitem]')].slice(0, 6)
                .map(r => [r.ariaLevel, r.draggable, r.ariaSelected, r.ariaExpanded]),
            inputs: [...document.querySelectorAll('input[aria-label]')].map(n => n.ariaLabel).slice(0, 12),
            xy: document.querySelector('input[aria-label="Position X"]')?.value,
            zoom: document.querySelectorAll('.nixie-zoom-controls').length,
        })));
        if (values.screenshots) await p.screenshot({ path: values.out + '-' + entry.id + '.png' });
        stage = 'verify';
        await button('Extensions').click({ timeout: 10000 });
        await button('Manage Extensions').click();
        const source = p.locator('button[aria-label*="release source"]').first();
        result.localBuild = (await source.innerText({ timeout: 8000 })).includes('Local Build');
        if (!result.localBuild) throw new Error('Expected a local Planner build');
    } catch (error) {
        result.error = stage + ': ' + String(error.message).split('\n')[0].slice(0, 140);
        if (values.screenshots) await p.screenshot({ path: values.out + '-' + entry.id + '-error.png', timeout: 5000 }).catch(() => {});
    } finally {
        await ctx.close();
    }
    log('total', ms(start));
    return result;
}

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-precise-memory-info'] });
try {
    for (const id of selected) {
        if (!entries.has(id)) throw new Error('Unknown ID in sample');
        const result = await run(browser, entries.get(id));
        appendFileSync(values.out, JSON.stringify(result) + '\n');
        console.log(id, result.browserImportMs, result.browserReloadMs, result.interactionError ?? result.error ?? 'ok');
        if (result.error || result.interactionError || result.assetMisses || result.pageErrors) process.exitCode = 1;
    }
} finally {
    await browser.close();
}
