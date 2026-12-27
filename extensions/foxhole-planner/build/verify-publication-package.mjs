import {loadPlannerCatalog} from './prepare-catalog-input.mjs';
import {createFoxholeCatalogEntities} from './catalog-entities.ts';
import {isDeepStrictEqual} from 'node:util';
import {buildRuntimeCatalog} from './runtime-catalog.mjs';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {verifyNixieExtensionPackage} from '@nixiejs/extension-package';
import {resolveNixieResourceV1} from '@nixiejs/extension-sdk';
import {decodeFoxholeCatalogMetadata} from '../src/catalog-keys.mjs';

export function verifyPickerResources(catalog, resources, templates) {
    const {maps, compactKeys} = catalog.data;
    const {data} = decodeFoxholeCatalogMetadata({products: [], data: {maps, compactKeys}});
    const atlas = data.maps?.regionAtlas;
    if (!atlas || !data.maps.regions?.length || !Number.isSafeInteger(atlas.width) || !Number.isSafeInteger(atlas.height)) {
        throw Error('Planner requires a published region thumbnail atlas.');
    }
    for (const {key} of data.maps.regions) {
        const frame = atlas.frames?.[key];
        if (!frame || ![frame.x, frame.y, frame.width, frame.height].every(Number.isSafeInteger)
            || frame.x < 0 || frame.y < 0 || frame.width < 1 || frame.height < 1
            || frame.x + frame.width > atlas.width || frame.y + frame.height > atlas.height) {
            throw Error('Invalid or missing region thumbnail for ' + key);
        }
    }
    for (const id of [atlas.resourceId, data.maps.background?.light]) {
        const resource = resolveNixieResourceV1(resources, templates, id);
        if (resource?.kind !== 'texture' || resource.assetPack !== 'foxhole.catalog'
            || !catalog.sharedResources.some(row => 'foxhole.' + row.id === id && row.path === resource.path && row.mediaType === 'image/webp')) {
            throw Error('Missing catalog texture for the region picker: ' + id);
        }
    }
}

export async function verifyRemotePublicationPackage(packageFile) {
    const verified = await verifyNixieExtensionPackage(packageFile);
    const {pin, bytes: source, catalog} = await loadPlannerCatalog();
    const expectedEntities = createFoxholeCatalogEntities(catalog);
    const runtime = buildRuntimeCatalog(source);
    if (verified.manifest.contributes.components?.catalogEntitySource !== 'foxhole.catalog'
        || !expectedEntities.length || !isDeepStrictEqual(JSON.parse(runtime.bytes).data.catalogEntities, expectedEntities)) {
        throw Error('Planner must package the catalog entity definitions from the pinned input. Check the extension SDK and package tooling.');
    }
    const catalogs = verified.manifest.contributes.productCatalogs ?? [];
    const declaration = catalogs.find(catalog => catalog.id === 'foxhole.catalog');
    if (catalogs.length !== 1 || !declaration || declaration.baseUrl !== pin.baseUrl || declaration.document.path !== 'dist/catalog.v1.json'
        || declaration.document.sha256 !== runtime.receipt.sha256 || declaration.document.byteLength !== runtime.receipt.byteLength) {
        throw Error('Planner must package the runtime catalog derived from the pinned input.');
    }
    const localeFiles = verified.metadata.files.filter(file => file.path.startsWith('dist/assets/catalog-locales/'));
    if (localeFiles.length !== runtime.localeModules.size || localeFiles.some(file => {
        const expected = runtime.localeModules.get(file.path.slice('dist/'.length));
        return !expected || file.bytes !== expected.length || file.sha256 !== createHash('sha256').update(expected).digest('hex');
    })) throw Error('Planner locale files differ from the pinned input.');
    if (verified.manifest.contributes.assetPacks?.length) throw Error('Planner must not declare a remote resource index.');
    if (verified.metadata.files.filter(file => file.path.endsWith('/catalog.v1.json')).length !== 1) throw Error('Planner must contain exactly one catalog file.');
    const resources = verified.manifest.contributes.resources ?? [], templates = verified.manifest.contributes.resourceTemplates ?? [];
    const powerIcon = resources.find(resource => resource.id === 'foxhole.icon.power-output' && resource.kind === 'texture'
        && resource.path === 'dist/icons/power-output.png' && !resource.assetPack);
    const powerIconSha256 = powerIcon && createHash('sha256')
        .update(await fs.readFile(new URL('../public/icons/power-output.png', import.meta.url))).digest('hex');
    verifyPickerResources(catalog, resources, templates);
    if (verified.metadata.files.some(file => /\.(?:glb|webp|png|jpe?g|dds|ktx2?)$/i.test(file.path)
        && !(file.path === powerIcon?.path && file.sha256 === powerIconSha256))) {
        throw Error('Planner package must not contain game model or image bytes.');
    }
    const audio = resources.filter(resource => resource.kind === 'audio');
    const remote = resources.filter(resource => resource.kind !== 'audio' && resource !== powerIcon);
    if ([...remote, ...templates].some(resource => resource.assetPack !== declaration.id)) throw Error('Planner models and images must resolve through its packaged catalog.');
    const declaredAudio = new Set(audio.map(resource => resource.path));
    const audioFiles = verified.metadata.files.filter(file => /\.(?:wav|flac)$/i.test(file.path));
    if (audioFiles.length !== declaredAudio.size || audioFiles.some(file =>
        !declaredAudio.has(file.path) || !/^dist\/audio\/[a-z0-9-]+\.(?:wav|flac)$/.test(file.path) || file.bytes > 2 * 1024 * 1024)) {
        throw Error('Planner audio files must be bounded and declared under dist/audio.');
    }
    return {packageSha256: verified.packageHash, archiveBytes: verified.archiveBytes, files: verified.metadata.files.length,
        catalogBytes: declaration.document.byteLength, remoteResources: remote.length, remoteTemplates: templates.length, localAudio: audioFiles.length};
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) console.log(JSON.stringify(await verifyRemotePublicationPackage(path.resolve(process.argv[2] ?? 'artifacts/extension.nxext'))));
