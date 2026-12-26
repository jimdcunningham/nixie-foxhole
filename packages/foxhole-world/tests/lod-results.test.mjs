import assert from 'node:assert/strict';
import test from 'node:test';
import { runOrder, summarize, verifyRun } from '../tools/lod-results.mjs';

test('LOD benchmark alternates first mode and computes deltas within each pair', () => {
    const order = runOrder(3);
    assert.deepEqual(order.map(run => run.mode), ['full', 'native', 'native', 'full', 'full', 'native']);
    for (const invalid of [0, -1, 1.5, NaN]) assert.throws(() => runOrder(invalid));
    const rows = order.map((run, index) => ({
        ...run, fps: [10, 40, 19, 20, 30, 33][index],
        prepareMs: 20, firstSubmitMs: 25, p95FrameMs: 10, assetBytes: 500,
    }));
    assert.equal(summarize(rows).fps, 3);
    assert.equal(summarize(rows.slice(0, 4)).fps, 14.5);
});

test('the current viewer must load the requested mode, layers and same placements', () => {
    const full = {
        errors: [], modelLod: false, catalogFiles: { 'hut.glb': 10 }, placements: 100, catalog: { visible: 2, byAsset: { hut: 2 } },
        layers: [{ key: 'structures', loaded: true }], downloads: [{ path: '/assets/world/index.json', bytes: 10 }],
        firstSubmitMs: 25, prepareMs: 20, p95FrameMs: 10, fps: 30, assetBytes: 10,
    };
    const native = { ...full, modelLod: true, lodParts: 10 };
    verifyRun('full', full);
    verifyRun('native', native, full);
    for (const mismatch of [
        { modelLod: false }, { errors: ['GPU device lost'] }, { layers: [] },
        { layers: [{ key: 'structures', loaded: false }] }, { layers: [{ key: 'terrain', loaded: true }] },
        { placements: 99 }, { lodParts: 0 }, { catalogFiles: { 'hut.glb': 5 } }, { fps: NaN }, { catalog: { visible: 2, byAsset: { tower: 2 } } },
        { downloads: [] }, { downloads: [{ bytes: 0 }] },
    ]) assert.throws(() => verifyRun('native', { ...native, ...mismatch }, full));
});

test('benchmark asset server serves local files but rejects bake requests', async t => {
    const { startWorldBakeServer } = await import('../bake-service.mjs');
    const server = await startWorldBakeServer({ viewerAssets: import.meta.dirname, output: import.meta.dirname });
    t.after(() => server.close());
    const response = await fetch(server.url + '/assets/lod-results.test.mjs');
    assert.equal(response.status, 200);
    assert.equal((await response.arrayBuffer()).byteLength, Number(response.headers.get('content-length')));
    const bake = await fetch(server.url + '/__bake/status', { method: 'POST', body: '{"region":"deadlands"}' });
    assert.equal(bake.status, 405);
    assert.equal(server.states.size, 0);
});
