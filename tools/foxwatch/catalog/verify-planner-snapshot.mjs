import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {brotliDecompressSync, gunzipSync} from 'node:zlib';
import {prepareAuthoringConsumer} from '../../../extensions/foxhole-planner/build/prepare-authoring-consumer.mjs';
import {preparePublicationCatalogInputs} from '../../../extensions/foxhole-planner/build/publication-catalog-inputs.mjs';
import {preparePublicationModels} from '../../../extensions/foxhole-planner/build/prepare-publication-inputs.mjs';
import {hash, portablePath} from '../scripts/asset-pack-publication.mjs';

// Use the same receipt readers as CI, with a local-only transport. No request
// can fall back to a published asset or to the working tree's generated files.
export function snapshotFetcher(directory, plan) {
    const objects = new Map(plan.objects.map(row => [new URL(row.key, plan.target.publicBaseUrl).href, row]));
    return async url => {
        const row = objects.get(url);
        if (!row) throw Error('Missing test fixture in frozen plan: ' + url);
        const file = await fs.realpath(path.join(directory, portablePath(row.file)));
        const relative = path.relative(directory, file);
        if (relative.startsWith('..') || path.isAbsolute(relative)) throw Error('Fixture escapes snapshot');
        const bytes = await fs.readFile(file);
        if (bytes.length !== row.bytes || hash(bytes) !== row.sha256) throw Error('Changed test fixture: ' + row.file);
        const options = {maxOutputLength: 32 * 1024 ** 2};
        const decoded = row.contentEncoding === 'br' ? brotliDecompressSync(bytes, options)
            : row.contentEncoding === 'gzip' ? gunzipSync(bytes, options) : bytes;
        return new Response(decoded);
    };
}

export async function verifyPlannerSnapshot({directory, plan}, repoRoot) {
    const pin = JSON.parse(await fs.readFile(path.join(directory, 'extension-pin.json'), 'utf8'));
    if (pin.baseUrl !== plan.target.publicBaseUrl || pin.catalog.sha256 !== plan.inventorySha256
        || !['url','sha256','byteLength'].every(k => pin.completion[k] === plan.release[k])) throw Error('Test pin differs from frozen plan');
    const extensionSource = path.join(repoRoot, 'extensions/foxhole-planner');
    // Resolve the same SDK and test dependencies as Planner. The repository root
    // can have a different SDK installed for the asset tooling.
    const parent = path.join(extensionSource, '.tmp');
    await fs.mkdir(parent, {recursive: true});
    const scratch = await fs.mkdtemp(path.join(parent, 'catalog-tests-'));
    const fixtureRoot = path.join(scratch, 'extensions/foxhole-planner');
    const output = path.join(scratch, 'packages/extensions/foxhole/public/foxhole/assets');
    const log = path.join(directory, 'planner-tests.log');
    try {
        const fetcher = snapshotFetcher(directory, plan);
        const catalog = await fetcher(pin.catalog.url);
        if (hash(Buffer.from(await catalog.arrayBuffer())) !== pin.catalog.sha256) throw Error('Test catalog differs from payload');
        const {library} = await preparePublicationCatalogInputs({pin, output, fetcher, localFile: path.join(directory, 'catalog.v1.json')});
        const models = await preparePublicationModels({output, library, fetcher});
        await fs.mkdir(fixtureRoot, {recursive: true});
        for (const name of ['src','build','tests','package.json','nixie.extension.json','vite.config.ts','tsconfig.json']) {
            await fs.cp(path.join(extensionSource, name), path.join(fixtureRoot, name), {
                recursive: true, filter: file => path.basename(file) !== '.nixie-build-input',
            });
        }
        await prepareAuthoringConsumer({extensionSource, fixtureRoot});
        const pinFile = path.join(fixtureRoot, 'src/catalog-release-pin.json');
        await fs.writeFile(pinFile, JSON.stringify(pin));
        const env = {...process.env, NIXIE_FOXHOLE_ASSETS_ROOT: output, NIXIE_FOXHOLE_CATALOG_FILE: path.join(output,'catalog.v1.json'),
            NIXIE_FOXHOLE_CATALOG_PIN_FILE: pinFile};
        delete env.NIXIE_FOXHOLE_MODEL_IDS;
        delete env.FOXWATCH_ASSETS_SECRET_ACCESS_KEY;
        delete env.FOXWATCH_ASSETS_ACCESS_KEY_ID;
        if (!(await fs.readdir(path.join(fixtureRoot, 'tests'))).some(name => name.endsWith('.test.ts'))) {
            throw Error('No Planner regression tests found');
        }
        const file = await fs.open(log, 'w');
        try {
            await new Promise((resolve, reject) => {
                const child = spawn(process.execPath, ['--test','--test-reporter=spec','--experimental-strip-types','./tests/*.test.ts'],
                    {cwd: fixtureRoot, env, windowsHide: true, stdio: ['ignore', file.fd, file.fd]});
                child.once('error', reject);
                child.once('close', code => code === 0 ? resolve() : reject(Error('Planner snapshot tests failed. See ' + log)));
            });
        } finally { await file.close(); }
        return {planSha256: plan.planSha256, catalog: pin.catalog.sha256, models: models.files, log};
    } finally { await fs.rm(scratch, {recursive: true, force: true}); }
}
