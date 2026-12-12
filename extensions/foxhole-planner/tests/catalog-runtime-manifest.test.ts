import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {bindLocalResources} from '../build/local-asset-catalog.ts';
import test from 'node:test';
import {parseNixieExtensionManifestV1} from '@nixiejs/extension-sdk';
import {parseNixieProductCatalogV1} from '@nixiejs/extension-sdk/scene-v2';
import {createCatalogRuntimeManifest} from '../build/catalog-runtime-manifest.ts';
test('preview media can only supply files from the selected catalog', async t => {
    const directory = await mkdtemp(join(tmpdir(), 'planner-preview-'));
    t.after(() => rm(directory, {recursive: true, force: true}));
    const bytes = Buffer.from('model');
    const receipt = {sha256: createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length};
    const authored = parseNixieExtensionManifestV1(JSON.parse(await readFile(new URL('../nixie.extension.json', import.meta.url), 'utf8')));
    const catalog = parseNixieProductCatalogV1({catalogSchemaVersion: 1, resourceDefaults: {}, products: [],
        sharedResources: [{id: 'shared.test', path: 'test.glb', ...receipt, mediaType: 'model/gltf-binary'}]});
    const manifest = createCatalogRuntimeManifest(authored, catalog, {baseUrl: 'https://assets.test/', catalog: receipt});
    const original = structuredClone(manifest.contributes.productCatalogs);
    await writeFile(join(directory, 'catalog.v1.json'), 'stale preview');
    await writeFile(join(directory, 'resources.json'), '["foxhole.model.shared.test"]');
    await mkdir(join(directory, 'resources'));
    const filename = receipt.sha256 + '.glb';
    const file = join(directory, 'resources', filename);
    await writeFile(file, 'wrong');
    await assert.rejects(bindLocalResources(directory, manifest, catalog, () => {}), /integrity/);
    await writeFile(file, bytes);
    const files = await bindLocalResources(directory, manifest, catalog, () => {});
    assert.deepEqual(files.get('local-resources/' + filename), bytes);
    assert.deepEqual(manifest.contributes.productCatalogs, original);
});

test('generated catalogs bind stable base, variant, and shared model IDs without changing authored bytes', async () => {
    const original = await readFile(new URL('../nixie.extension.json', import.meta.url), 'utf8');
    const authored = parseNixieExtensionManifestV1(JSON.parse(original)), before = JSON.stringify(authored);
    const receipt = {sha256: 'a'.repeat(64), byteLength: 123};
    const catalog = parseNixieProductCatalogV1({catalogSchemaVersion: 1, assetRelease: 'v1', releaseRoot: 'planner/releases/v1/',
        resourceDefaults: {model: {pathTemplate: 'types/{assetGroup}/{id}/{id}.{variant}.glb', resourcePathTemplate: 'models/{id}.{variant}.glb', variant: 'base', mediaType: 'model/gltf-binary'}},
        products: [{id: 'powerpole', assetGroup: 'structures', resources: {model: [{...receipt, dependencies: ['shared.connector']}, {...receipt, variant: 'upgrade.coal'}]}}],
        sharedResources: [{id: 'shared.connector', path: 'shared/models/connector.glb', ...receipt, mediaType: 'model/gltf-binary'}]});
    const built = parseNixieExtensionManifestV1(createCatalogRuntimeManifest(authored, catalog, {baseUrl: 'https://assets.test/', catalog: receipt}));
    assert.deepEqual(built.contributes.resources?.filter(row => row.kind === 'model').map(row => [row.id, row.path]), [
        ['foxhole.model.powerpole', 'models/powerpole.base.glb'], ['foxhole.model.powerpole.upgrade.coal', 'models/powerpole.upgrade.coal.glb'],
        ['foxhole.model.shared.connector', 'shared/models/connector.glb'],
    ]);
    const audio = built.contributes.resources?.filter(row => row.kind === 'audio') ?? [];
    assert.deepEqual(audio, authored.contributes.resources?.filter(row => row.kind === 'audio'));
    assert.equal(audio.length, 8);
    assert.equal(audio.find(row => row.id === 'foxhole.audio.coupler-clank')?.path, 'dist/audio/coupler-clank.wav');
    assert.equal(audio.find(row => row.id === 'foxhole.audio.steam-bell')?.path, 'dist/audio/steam-bell.wav');
    assert.equal(audio.find(row => row.id === 'foxhole.audio.steam-bell-loop')?.path, 'dist/audio/steam-bell-loop.wav');
    assert.equal(audio.find(row => row.id === 'foxhole.audio.rail-rolling')?.path, 'dist/audio/rail-rolling.wav');
    assert.equal(built.contributes.assetPacks, undefined);
    assert.equal(built.contributes.productCatalogs?.[0]?.document.path, 'dist/catalog.v1.json');
    assert.ok(built.contributes.resourceTemplates?.every(row => row.assetPack === 'foxhole.catalog'));
    assert.equal(JSON.stringify(authored), before);
    assert.equal(await readFile(new URL('../nixie.extension.json', import.meta.url), 'utf8'), original);
});
