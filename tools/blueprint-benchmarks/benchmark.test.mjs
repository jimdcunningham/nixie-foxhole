import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { archivePath, catalog, digest, readPlan } from './download.mjs';
import { sample } from './sample.mjs';
import { measureInteraction } from './interaction.mjs';

const version = '00000000-0000-0000-0000-000000000000';
const row = n => ({ id: version.slice(0, -1) + n, version, privacy: 'public', approved: true });
function page(rows, count = rows.length) {
    return Response.json(rows, { headers: { 'content-range': '0-0/' + count } });
}
function folder(t) {
    const dir = mkdtempSync(join(tmpdir(), 'blueprint-test-'));
    t.after(() => rmSync(dir, { recursive: true }));
    return dir;
}

test('catalog uses only the approved public versioned list and honors server pagination', async () => {
    const rows = await catalog('https://example.invalid', 'anon', async url => {
        const p = new URL(url).searchParams;
        assert.equal(p.get('game'), 'eq.foxhole');
        assert.equal(p.get('privacy'), 'eq.public');
        assert.equal(p.get('approved'), 'eq.true');
        assert.equal(p.get('deleted_at'), 'is.null');
        assert.equal(p.get('version'), 'not.is.null');
        return page([row(Number(p.get('offset')))], 2);
    });
    assert.deepEqual(rows, [0, 1].map(n => ({ id: row(n).id, version })));
});

test('reject unexpected listing rows, duplicate IDs and path traversal', async () => {
    for (const data of [[{ ...row(0), approved: false }], [{ ...row(0), privacy: 'unlisted' }], [row(0), row(0)]]) {
        await assert.rejects(catalog('https://example.invalid', 'anon', async () => page(data)), /Unexpected/);
    }
    assert.throws(() => archivePath('.', { ...row(0), version: '../other' }), /Invalid/);
});

test('archive identity includes version and verifies bytes every time', t => {
    const dir = folder(t);
    const entry = { ...row(1), sha256: digest('plan') };
    mkdirSync(join(dir, 'raw'));
    const path = archivePath(dir, entry);
    assert.notEqual(path, archivePath(dir, { ...entry, version: row(2).id }));
    writeFileSync(path, 'plan', { flag: 'wx' });
    assert.equal(readPlan(dir, entry).toString(), 'plan');
    writeFileSync(path, 'different');
    assert.throws(() => readPlan(dir, entry), /SHA-256/);
});

test('sample is deterministic and covers unusual plans even if sizes are tied', () => {
    const input = [1, 2, 3].map(n => ({ id: String(n), sourceEntities: 10, pendingImages: n === 2 ? 6 : 0,
        distinctBuildings: n === 3 ? 8 : 1, moveMs: 0 }));
    const selection = sample(input);
    assert.equal(selection.size, 3);
    assert.deepEqual(sample([...input].reverse()), selection);
});

test('browser interactions are refused outside a disposable local project', async () => {
    for (const path of ['https://example.invalid/project/local-1', 'http://localhost:3000/project/cloud-id']) {
        const result = await measureInteraction({ url: () => path });
        assert.match(result.interactionError, /offline/);
    }
});

test('report keeps missing timings separate from zero and omits untrusted error content', t => {
    const dir = folder(t), input = join(dir, 'rows.ndjson'), output = join(dir, 'report.html');
    const records = [
        { ...row(1), importMs: 0, sourceEntities: 7, error: 'scene: user-content-secret' },
        { ...row(2), importMs: 12, sourceEntities: 1, undoMs: null },
    ];
    writeFileSync(input, records.map(r => JSON.stringify(r)).join('\n'));
    execFileSync(process.execPath, [fileURLToPath(new URL('./report.mjs', import.meta.url)), input, output]);
    const html = readFileSync(output, 'utf8');
    assert.doesNotMatch(html, /user-content-secret/);
    assert.match(html, /data-value="0"/);
    assert.match(html, /<td>2<\/td><td>6<\/td>/);
});

test('report distinguishes the direct seed from earlier separate write and save measurements', t => {
    const dir = folder(t), input = join(dir, 'rows.ndjson'), output = join(dir, 'report.html');
    const generate = () => {
        execFileSync(process.execPath, [fileURLToPath(new URL('./report.mjs', import.meta.url)), input, output]);
        return readFileSync(output, 'utf8');
    };
    writeFileSync(input, JSON.stringify({ ...row(1), sourceEntities: 2, firstWriteMs: 7, saveMs: 4 }));
    const previous = generate();
    assert.match(previous, />First write</);
    assert.doesNotMatch(previous, />Initial save</);
    writeFileSync(input, JSON.stringify({ ...row(1), sourceEntities: 2, seedMs: 8 }));
    assert.match(generate(), />Initial save</);
    writeFileSync(input + '.json', JSON.stringify({ config: { sceneFormat: 'direct-scene-v2' } }));
    const current = generate();
    assert.match(current, />Initial save</);
    assert.doesNotMatch(current, />First write</);
});

test('diagnostics require matching scene formats and replay hashes', t => {
    const dir = folder(t), input = join(dir, 'results.ndjson'), output = join(dir, 'report.html');
    const browser = join(dir, 'browser.ndjson'), audit = join(dir, 'audit.ndjson');
    const original = { ...row(1), sourceEntities: 7, seedMs: 1, nativeHash: 'scene', positionHash: 'positions' };
    const meta = JSON.stringify({ config: { sceneFormat: 'direct-scene-v2' } });
    const generate = () => execFileSync(process.execPath, [
        fileURLToPath(new URL('./report.mjs', import.meta.url)), input, output, browser, audit,
    ], { stdio: 'pipe' });
    writeFileSync(browser, '');
    writeFileSync(input, JSON.stringify(original));
    writeFileSync(input + '.json', meta);
    writeFileSync(audit + '.json', meta);
    for (const key of ['nativeHash', 'positionHash']) {
        writeFileSync(audit, JSON.stringify({ ...original, [key]: 'changed' }));
        assert.throws(generate, /Diagnostic scene mismatch/);
    }
    writeFileSync(audit, JSON.stringify({ ...original, renderChecked: 1, renderErrors: 0 }));
    generate();
    writeFileSync(audit + '.json', JSON.stringify({ config: {} }));
    assert.throws(generate, /same snapshot and builds/);
});

test('report refuses browser timings from a different version', t => {
    const dir = folder(t), input = join(dir, 'input.ndjson'), browser = join(dir, 'browser.ndjson');
    writeFileSync(input, JSON.stringify(row(1)));
    writeFileSync(browser, JSON.stringify({ ...row(1), version: row(2).id }));
    assert.throws(() => execFileSync(process.execPath, [
        fileURLToPath(new URL('./report.mjs', import.meta.url)), input, join(dir, 'results.html'), browser,
    ], { stdio: 'pipe' }), /Command failed/);
});
