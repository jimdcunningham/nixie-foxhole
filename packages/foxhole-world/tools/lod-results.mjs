import assert from 'node:assert/strict';

export function runOrder(pairs) {
    assert.ok(Number.isSafeInteger(pairs) && pairs > 0, 'Expected a positive --pairs count');
    return Array.from({ length: pairs }, (_, i) =>
        (i % 2 ? ['native', 'full'] : ['full', 'native']).map(mode => ({ pair: i + 1, mode }))).flat();
}

export function verifyRun(mode, row, reference) {
    assert.deepEqual(row.errors, []);
    assert.equal(row.modelLod, mode === 'native', 'Wrong renderer mode');
    assert.ok(row.placements > 0, 'Empty world');
    if (mode === 'native') assert.ok(row.lodParts > 0, 'No LOD geometry loaded');
    if (row.catalog.visible) assert.ok(Object.keys(row.catalogFiles).length, 'Missing catalog downloads');
    for (const key of ['firstSubmitMs', 'prepareMs', 'fps', 'p95FrameMs']) {
        assert.ok(Number.isFinite(row[key]) && row[key] > 0, 'Invalid ' + key);
    }
    assert.ok(row.layers.length && row.layers.every(layer => layer.loaded && !layer.error), 'Incomplete layers');
    assert.ok(row.downloads.length && row.downloads.every(file => file.bytes > 0), 'Invalid asset downloads');
    if (reference) {
        assert.deepEqual(row.layers, reference.layers);
        assert.equal(row.placements, reference.placements);
        assert.deepEqual(row.catalog, reference.catalog);
        assert.deepEqual(row.catalogFiles, reference.catalogFiles);
    }
}

export function summarize(results) {
    const metrics = ['fps', 'p95FrameMs', 'firstSubmitMs', 'prepareMs', 'assetBytes'];
    return Object.fromEntries(metrics.map(key => {
        const deltas = results.filter(row => row.mode === 'full').map(full => {
            const native = results.find(row => row.pair === full.pair && row.mode === 'native');
            return native[key] - full[key];
        }).sort((a, b) => a - b);
        const mid = Math.floor(deltas.length / 2);
        return [key, deltas.length % 2 ? deltas[mid] : (deltas[mid - 1] + deltas[mid]) / 2];
    }));
}
