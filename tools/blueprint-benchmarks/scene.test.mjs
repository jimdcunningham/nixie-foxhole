import assert from 'node:assert/strict';
import test from 'node:test';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createSceneBenchmark, registerStudioSdk } from './scene.mjs';

const { NIXIE_HOST_ROOT, NIXIE_FOXHOLE_ROOT } = process.env;
test('native benchmark reopens an imported asset and omits edit timings for locked and empty scenes', {
    skip: (!NIXIE_HOST_ROOT || !NIXIE_FOXHOLE_ROOT) && 'Set NIXIE_HOST_ROOT and NIXIE_FOXHOLE_ROOT to the paired builds',
}, async t => {
    const studio = resolve(NIXIE_HOST_ROOT), planner = resolve(NIXIE_FOXHOLE_ROOT);
    const sdk = await registerStudioSdk(studio);
    t.after(() => sdk.deregister());
    const expected = pathToFileURL(join(studio, 'packages/extension-sdk/dist/scene-v2/index.js')).href;
    assert.equal(import.meta.resolve('@nixiejs/extension-sdk/scene-v2'), expected);
    const plugin = path => import(pathToFileURL(join(planner, 'packages/extensions/foxhole', path)).href);
    await plugin('tools/legacy-plans/register-nixie-imports.mjs');
    const { LegacyPlanImporter } = await plugin('app/plugins/foxhole/legacy/plan-importer.ts');
    const benchmark = await createSceneBenchmark({ studio, planner, traceEdits: true, renderCheck: true });
    const { boardSnapshots, upgradedSave } = await new LegacyPlanImporter().importSave({
        version: '1.0.5',
        layers: [{ id: 0, name: 'Base Layer' }],
        entities: [{ id: 1, key: 'fortt3', x: 0, y: 0, rotation: 0, layer: 0 }],
    });
    const result = await benchmark(boardSnapshots, upgradedSave);
    assert.equal(result.layers, 1);
    assert.equal(result.entities, 2);
    assert.equal(result.catalogAssets, 1);
    assert.equal(result.renderChecked, 1);
    assert.equal(result.renderErrors, 0);
    assert.ok(Number.isInteger(result.moveLoadCalls));
    assert.ok(Number.isInteger(result.undoLoadCalls));
    assert.ok(result.savedBytes > result.editedBytes && result.editedBytes > 0);
    assert.equal(result.recoveryComponents, 0);
    assert.match(result.positionHash, /^[a-f0-9]{64}$/);
    assert.match(result.nativeHash, /^[a-f0-9]{64}$/);
    for (const key of ['conversionMs', 'seedMs', 'reloadMs', 'readyMs', 'selectMs', 'moveMs', 'undoMs']) {
        assert.ok(Number.isFinite(result[key]) && result[key] >= 0, key);
    }
    const locked = await benchmark(boardSnapshots, { ...upgradedSave, layers: [{ id: 0, name: 'Base Layer', locked: true }] });
    assert.equal(locked.catalogAssets, 1);
    assert.equal(locked.positionHash, result.positionHash);
    assert.notEqual(locked.nativeHash, result.nativeHash);
    const shifted = await benchmark(boardSnapshots.map(node => ({ ...node, state: { ...node.state, x: node.state.x + 5 } })), upgradedSave);
    assert.notEqual(shifted.positionHash, result.positionHash);
    const empty = await benchmark([], {});
    assert.equal(empty.entities, 1);
    for (const row of [locked, empty]) {
        for (const key of ['selectMs', 'moveMs', 'editedBytes', 'undoMs']) assert.equal(key in row, false);
    }
});
