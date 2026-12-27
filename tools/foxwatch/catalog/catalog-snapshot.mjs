import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {fileHash, portablePath, readPublicationMetadata, validateTarget} from '../scripts/asset-pack-publication.mjs';
import {mapWithConcurrency} from '../scripts/publish-concurrency.mjs';

async function contentHashes(root, paths) {
    const base = await fs.realpath(root);
    return mapWithConcurrency([...new Set(paths)].sort(), 8, async name => {
        const file = await fs.realpath(path.join(base, portablePath(name)));
        const relative = path.relative(base, file);
        if (relative.startsWith('..') || path.isAbsolute(relative)) throw Error('Snapshot input escapes source directory: ' + name);
        return [name, (await fileHash(file)).sha256];
    });
}

// Hash the effective catalog, not mtimes or just the eight JSON manifests.
// The world inventory already covers encoded and decoded content. Loose
// files (including atlas inputs) must be checked against their current bytes.
export async function catalogSourceDigest({assetsRoot, sources, encoder}) {
    const repo = path.resolve(import.meta.dirname, '../../..');
    const files = [
        ...sources.assets.flatMap(asset => [asset.icon, asset.texture]),
        ...sources.models.map(model => model.path),
        ...sources.browserImageSources,
        ...[...sources.maps.resources, ...(sources.maps.regionIcons ?? []), ...sources.modifications, ...sources.visuals].map(row => row.sourcePath),
        ...(sources.privateSources ?? []), ...(sources.buildInputs ?? []),
    ];
    const producer = ['package-lock.json','extensions/foxhole-planner/src/catalog-keys.mjs'];
    for (const dir of ['tools/foxwatch/catalog', 'tools/foxwatch/scripts']) {
        for (const name of await fs.readdir(path.join(repo, dir))) {
            if (/\.(mjs|ts)$/.test(name) && !name.includes('.test.')) producer.push(dir + '/' + name);
        }
    }
    const hash = createHash('sha256');
    hash.update(JSON.stringify([process.version, encoder, await contentHashes(repo, producer)]));
    hash.update(JSON.stringify(sources));
    hash.update(JSON.stringify(await contentHashes(assetsRoot, files)));
    return hash.digest('hex');
}

// Only a complete, matching plan is resumable. Callers must still verify every
// payload and query fresh remote receipts for all pinned and prepared objects.
export async function openCatalogSnapshot(output, sourceDigest, target) {
    try { await fs.lstat(output); } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
    }
    const planPath = path.join(output, 'plan.json');
    const {plan, directory} = await readPublicationMetadata(planPath);
    if (!sourceDigest || plan.sourceDigest !== sourceDigest || !isDeepStrictEqual(plan.target, validateTarget(target))) {
        throw Error('FoxWatch inputs, tools or target changed. Use a fresh snapshot directory.');
    }
    const pin = JSON.parse(await fs.readFile(path.join(directory, 'extension-pin.json'), 'utf8'));
    if (pin.baseUrl !== plan.target.publicBaseUrl || !isDeepStrictEqual(pin.completion, plan.release)
        || pin.catalog.sha256 !== plan.inventorySha256 || !plan.objects.some(row => row.phase === 'indexes'
            && new URL(row.key, pin.baseUrl).href === pin.catalog.url && row.decodedSha256 === pin.catalog.sha256
            && row.decodedBytes === pin.catalog.byteLength)) throw Error('Snapshot pin differs from plan');
    return {directory, planPath, pin, keys: plan.objects.map(row => row.key), planSha256: plan.planSha256};
}
