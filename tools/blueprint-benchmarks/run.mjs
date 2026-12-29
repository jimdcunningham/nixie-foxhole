import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { digest, readPlan } from './download.mjs';
import { createSceneBenchmark, registerStudioSdk } from './scene.mjs';

const { values } = parseArgs({ options: {
    corpus: { type: 'string' }, out: { type: 'string' }, studio: { type: 'string' }, planner: { type: 'string' },
    'import-only': { type: 'boolean' }, 'trace-edits': { type: 'boolean' }, 'render-check': { type: 'boolean' }, ids: { type: 'string' }, resume: { type: 'boolean' },
} });
if (!values.corpus || !values.out || !values.studio || !values.planner) {
    throw new Error('Expected --corpus <path> --out <ndjson> --studio <repo> --planner <repo> [--import-only] [--resume] [--ids <file>]');
}
const root = resolve(values.corpus), studio = resolve(values.studio), planner = resolve(values.planner);
const manifest = readFileSync(join(root, 'manifest.json'));
const { entries } = JSON.parse(manifest);
const ids = values.ids ? JSON.parse(readFileSync(values.ids)) : entries.map(row => row.id);
const lookup = new Map(entries.map(row => [row.id, row]));
if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length || ids.some(id => !lookup.has(id))) throw new Error('Invalid blueprint selection');
const revision = dir => execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const config = {
    sceneFormat: values['import-only'] ? null : 'direct-scene-v2',
    manifest: digest(manifest), studio: revision(studio), planner: revision(planner),
    node: process.version, renderCheck: !!values['render-check'], traceEdits: !!values['trace-edits'], importOnly: !!values['import-only'], selection: digest(JSON.stringify(ids)),
};
const out = values.out, meta = out + '.json';
const done = new Set();
if (existsSync(out)) {
    if (!values.resume || JSON.stringify(JSON.parse(readFileSync(meta)).config) !== JSON.stringify(config)) {
        throw new Error('Use a new output file or --resume with the same configuration');
    }
    for (const line of readFileSync(out, 'utf8').split('\n').filter(Boolean)) done.add(JSON.parse(line).id);
} else {
    writeFileSync(meta, JSON.stringify({ config, started: new Date().toISOString() }, null, 2));
}
process.env.NIXIE_HOST_ROOT = studio;
if (!config.importOnly) await registerStudioSdk(studio);
const foxhole = join(planner, 'packages/extensions/foxhole');
await import(pathToFileURL(join(foxhole, 'tools/legacy-plans/register-nixie-imports.mjs')).href);
const { LegacyPlanImporter } = await import(pathToFileURL(join(foxhole, 'app/plugins/foxhole/legacy/plan-importer.ts')).href);
const importer = new LegacyPlanImporter();
const scene = config.importOnly ? null : await createSceneBenchmark({ studio, planner, traceEdits: config.traceEdits, renderCheck: config.renderCheck });

async function measure(entry) {
    const row = { id: entry.id, version: entry.version, bytes: entry.bytes, sha256: entry.sha256 };
    let stage = 'archive';
    try {
        if (entry.error) throw new Error('Snapshot contains a download error');
        const bytes = readPlan(root, entry);
        stage = 'import';
        const start = performance.now();
        const { report, upgradedSave, boardSnapshots, pendingImages } = await importer.importArchive(bytes);
        const importMs = performance.now() - start;
        const buildings = boardSnapshots.filter(n => n.state?.foxholeKey);
        const connectionEntries = (upgradedSave.entities ?? []).reduce((total, entity) =>
            total + Object.values(entity.connections ?? {}).reduce((count, links) => count + Object.keys(links ?? {}).length, 0), 0);
        Object.assign(row, {
            importMs, sourceVersion: report.fromVersion, sourceEntities: report.entityCount, snapshots: boardSnapshots.length,
            buildings: buildings.length, distinctBuildings: new Set(buildings.map(n => n.state.foxholeKey)).size,
            connectionEntries, pendingImages: pendingImages.length, warnings: report.upgradeWarnings.length,
            skipped: Object.values(report.skippedEntityTypes).reduce((total, n) => total + n, 0),
            unresolvedBuildings: report.unresolvedBuildingKeys.length, unresolvedImages: report.unresolvedImageKeys.length,
            socketFindings: report.unresolvedSocketFindings.length,
        });
        stage = 'scene';
        if (scene) Object.assign(row, await scene(boardSnapshots, upgradedSave));
    } catch (error) {
        row.error = stage + ': ' + String(error.message).slice(0, 240);
    }
    return row;
}

// Keep JIT and catalog initialization out of the first reported plan.
if (ids.some(id => !done.has(id))) {
    const warm = await measure(lookup.get(ids[0]));
    if (warm.error) console.warn('Warmup', warm.id, warm.error);
}
let failed = 0;
for (const id of ids) {
    if (done.has(id)) continue;
    const row = await measure(lookup.get(id));
    if (row.error) {
        failed++;
        if (failed <= 3) console.warn(id, row.error);
    }
    appendFileSync(out, JSON.stringify(row, (_, v) => typeof v === 'number' ? Math.round(v * 1000) / 1000 : v) + '\n');
    done.add(id);
    if (done.size % 25 === 0 || done.size === ids.length) console.log(done.size, '/', ids.length, 'complete,', failed, 'new errors');
}
if (failed) process.exitCode = 1;
