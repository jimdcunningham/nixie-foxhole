import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import { startWorldBakeServer } from '../bake-service.mjs';
import { runOrder, summarize, verifyRun } from './lod-results.mjs';

const { values } = parseArgs({ options: {
    pairs: { type: 'string', default: '3' },
    region: { type: 'string', default: 'deadlands' },
    backend: { type: 'string', default: 'webgpu' },
    'link-mbps': { type: 'string', default: '0' },
    assets: { type: 'string', default: resolve(import.meta.dirname, '../../extensions/foxhole/public/foxhole/assets') },
} });
const { region, backend } = values;
const mbps = Number(values['link-mbps']);
const runs = runOrder(Number(values.pairs));
assert.ok(Number.isFinite(mbps) && mbps >= 0, 'Invalid --link-mbps');
assert.ok(['webgpu', 'webgl'].includes(backend), 'Invalid --backend');
const viewerAssets = resolve(values.assets);
const output = join(viewerAssets, 'world');
const index = JSON.parse(await readFile(join(output, 'index.json'), 'utf8'));
assert.equal(index.format, 'compact-recipes-v1');
assert.ok(Object.hasOwn(index.regions, region), 'Region missing from compact publication');
const viewport = { width: 1280, height: 720 };
const parent = resolve(import.meta.dirname, '../.tmp/lod');
await mkdir(parent, { recursive: true });
const directory = await mkdtemp(join(parent, 'run-'));
console.log(directory);

const executablePath = [
    process.env.FOXWATCH_CHROMIUM,
    join(process.env.ProgramFiles || '', 'Google/Chrome/Application/chrome.exe'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium', '/usr/bin/google-chrome',
].find(file => file && existsSync(file));
assert.ok(executablePath, 'Set FOXWATCH_CHROMIUM to your Chromium executable');
const service = await startWorldBakeServer({ output, viewerAssets });
try {
    const browser = await chromium.launch({ executablePath, args: ['--enable-gpu', '--enable-unsafe-webgpu'] });
    try {
        const { gpu } = await (await browser.newBrowserCDPSession()).send('SystemInfo.getInfo');
        const report = {
            region, manifest: index.regions[region].manifest.hash, backend, viewport, mbps,
            browser: browser.version(), gpu: gpu.devices[0]?.deviceString, renderer: gpu.auxAttributes?.glRenderer,
            results: [],
        };
        for (const { pair, mode } of runs) {
            console.log('Starting', region, pair, mode);
            const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
            try {
                const result = await measure(context, mode);
                verifyRun(mode, result, report.results[0]);
                report.results.push({ pair, mode, ...result });
                await writeFile(join(directory, 'results.json'), JSON.stringify(report, null, 2));
                console.log(mode, result.fps.toFixed(1), 'FPS,', result.firstSubmitMs.toFixed(), 'ms to first frame');
                if (pair === 1) {
                    const [page] = context.pages();
                    await page.locator('aside').evaluate(aside => { aside.hidden = true; });
                    await page.screenshot({ path: join(directory, mode + '.png') });
                }
            } finally {
                await context.close();
            }
        }
        report.medianNativeMinusFull = summarize(report.results);
        console.log('Median paired differences (native minus full)', report.medianNativeMinusFull);
        await writeFile(join(directory, 'results.json'), JSON.stringify(report, null, 2));
    } finally {
        await browser.close();
    }
} finally {
    await service.close();
}

async function measure(context, mode) {
    const page = await context.newPage();
    const errors = [];
    const downloads = [];
    const catalogRequests = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('requestfailed', request => errors.push(request.url() + ' ' + request.failure()?.errorText));
    page.on('response', response => {
        if (!response.ok()) errors.push(response.status() + ' ' + response.url());
        const path = new URL(response.url()).pathname;
        if (!path.startsWith('/assets/')) return;
        const bytes = Number(response.headers()['content-length']);
        downloads.push({ path, bytes });
        if (/^\/assets\/(types\/|shared\/models\/).*\.glb$/.test(path)) {
            catalogRequests.push({ path, bytes, request: response.request() });
        }
    });
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    if (mbps) {
        await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 15,
            downloadThroughput: mbps * 125000, uploadThroughput: 5_000_000 });
    }
    const query = new URLSearchParams({ assets: '/assets/world/', region, backend, modelLod: mode });
    await page.addInitScript(() => {
        window.addEventListener('error', event => { window.benchmarkFailure = event.message; });
        window.addEventListener('unhandledrejection', event => { window.benchmarkFailure = String(event.reason); });
    });
    await page.goto(service.url + '/ab-built/viewer.html?' + query, { waitUntil: 'commit' });
    await page.waitForFunction(() => {
        const state = window.bakedWorldProbe?.snapshot();
        return (state?.ready && state.firstSubmitMs != null) || window.benchmarkFailure || document.querySelector('#error')?.textContent;
    }, null, { timeout: 180_000 + (mbps ? 2_000_000 / mbps : 0) }).catch(error => {
        throw new Error(errors.slice(0, 5).join('\n') || error.message);
    });
    const failure = await page.evaluate(() => window.benchmarkFailure || document.querySelector('#error').textContent);
    if (failure) throw new Error(failure);
    await page.waitForTimeout(1800);
    const result = await page.evaluate(async () => {
        const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
        const start = await frame();
        let last = start;
        const samples = [];
        while (last - start < 4500) {
            const now = await frame();
            samples.push(now - last);
            last = now;
        }
        samples.sort((a, b) => a - b);
        const { metrics, counts, firstSubmitMs, errors } = window.bakedWorldProbe.snapshot();
        return {
            firstSubmitMs, prepareMs: metrics.readyMs, modelLod: metrics.modelLod,
            fps: 1000 * samples.length / (last - start), p95FrameMs: samples[Math.ceil(samples.length * .95) - 1],
            layers: metrics.layers.filter(layer => layer.requested).map(({ key, loaded, error }) => ({ key, loaded, error })),
            placements: counts.placements, lodParts: counts.lodParts, catalog: counts.catalog, errors: [...errors, ...counts.failed, ...counts.lodFailures],
        };
    });
    // Catalog GLBs are served as raw files. Check completed bodies against the local file lengths.
    result.catalogFiles = {};
    for (const { path, bytes, request } of catalogRequests) {
        const { responseBodySize } = await request.sizes();
        assert.equal(responseBodySize, bytes, path);
        result.catalogFiles[path] = bytes;
    }
    result.errors.push(...errors);
    return { ...result, downloads, assetBytes: downloads.reduce((sum, row) => sum + row.bytes, 0) };
}
