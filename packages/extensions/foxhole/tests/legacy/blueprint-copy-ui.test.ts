import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test, { after, afterEach, beforeEach } from 'node:test';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import JSZip from 'jszip';
import * as Y from 'yjs';
import { migrateProjectSnapshotToV3 } from '#nixie/utils/nixie-project-files.ts';
import { NixieYjsProjectDocument } from '#nixie/utils/nixie-yjs-document.ts';
import { clearPendingMigratedDefaultSceneOpen, peekPendingMigratedDefaultSceneOpen } from '#nixie/utils/nixie-migrated-scene-open.ts';
import { parseNixieSceneV2DocumentV1 } from '@nixiejs/extension-sdk/scene-v2';
import { prepareNixieImportedFileStorage } from '#nixie-server/utils/nixie-yjs-file-cutover.ts';

// Fixture boundary captures heterogeneous UI/API arguments, including erased host contracts.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const calls: { kind: string; value: any; }[] = [];
const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
let target: { kind: string; workspaceId?: string; workspaceName?: string; setAsDefault?: boolean; } = { kind: 'workspace', workspaceId: 'destination' };
let failPersist = false;
let failCleanup = false;
let failNavigate = false;
let cancel = false;
let whileChoosing: (() => void) | undefined;
const stubUrl = `data:text/javascript,${encodeURIComponent(`
const harness = globalThis.__blueprintCopyHarness;
export const useSupabaseUser = () => ({ value: { id: 'actor' } });
export const useSupabaseClient = () => ({});
export const navigateTo = harness.navigate;
export const requestNewProjectCreation = harness.picker;
export const createProjectRecord = harness.create;
export const loadProjectSummaries = async () => {};
export const buildNixieEditorRoute = id => '/app/' + id;
export const setLastOpenedProjectId = () => {};
export const showNxToast = harness.toast;
export const openLegacyPlanImportReportDialog = report => harness.report(report.toJSON());
export const uploadNixieProjectImageAsset = harness.upload;
export const importNixieOfflineProjectSnapshot = harness.saveOffline;
export const createNixieLocalProject = () => ({ id: 'local-offline' });
export const removeNixieLocalProject = () => {};
export const touchNixieLocalProject = () => {};
export const confirmDiscoveryExtensions = async () => true;
export const captureDiscoveryInsertTarget = () => { throw new Error('Copy must not capture an insertion target'); };
export const commitDiscoveryInsertion = () => { throw new Error('Copy must not insert into a scene'); };
export const paletteBlobDataUrl = async () => { throw new Error('No fixture images expected'); };
`)}`;
const stubs = new Set(['#imports', '#nixie/composables/useNxToast.ts', '#nixie/plugins/nixie/project-create.ts', '#nixie/plugins/nixie/project-home.ts', '#nixie/plugins/nixie/runtime/project-route.ts', '#nixie/plugins/nixie/project-assets.ts', '#nixie/utils/nixie-offline-project-import.ts', '#nixie/utils/nixie-local-projects.ts', '#foxhole/composables/useLegacyPlanImportReportDialog.ts']);
stubs.add('#nixie/plugins/nixie/discovery-extensions.ts');
stubs.add('#nixie/plugins/nixie/discovery-insert.ts');
stubs.add('#nixie/plugins/nixie/palette-content.ts');
const harness = {
    toast: (value: unknown) => calls.push({ kind: 'toast', value }),
    report: (value: unknown) => calls.push({ kind: 'report', value }),
    upload: async ({ projectId, file }: { projectId: string; file: File; }) => {
        const bytes = Buffer.from(await file.arrayBuffer());
        const id = `uploaded-image-${calls.filter(call => call.kind === 'upload').length}`;
        calls.push({ kind: 'upload', value: { projectId, name: file.name, type: file.type, bytes } });
        return { outcome: 'uploaded', asset: {
            projectId, id, assetType: 'image', usageType: 'attachment', folderId: null,
            originalFilename: file.name, displayName: file.name, fileExt: 'gif', mimeType: file.type,
            sizeBytes: file.size, width: 1, height: 1, status: 'ready', bucket: 'fixture', storagePath: file.name,
            contentHash: null, scanStatus: 'skipped', moderationStatus: 'skipped', metadata: {},
            uploadedAt: null, readyAt: null, createdAt: null, updatedAt: null,
        } };
    },
    saveOffline: async (projectId: string, document: unknown) => {
        calls.push({ kind: 'offline', value: { projectId, document } });
    },
    picker: async (value: unknown) => {
        calls.push({ kind: 'picker', value });
        whileChoosing?.();
        return cancel ? null : { target, name: 'Selected Name', enabledExtensionIds: ['other'] };
    },
    create: async (value: unknown, onImportToken?: (token: string) => void) => {
        calls.push({ kind: 'create', value });
        onImportToken?.('prepared-import');
        return 'new-project-only';
    },
    navigate: async () => {
        if (failNavigate) {
            throw new Error('navigation failed');
        }
    },
};
const previousFetch = (globalThis as Record<string, unknown>).$fetch;
const fetchFixture = async (url: string, options: { method: string; body?: unknown; }) => {
    calls.push({ kind: options.method === 'DELETE' ? 'delete' : 'persist', value: { url, ...options } });
    if (failCleanup && options.method === 'DELETE') {
        throw new Error('cleanup failed');
    }
    if (failPersist && options.method !== 'DELETE') {
        throw new Error('snapshot failed');
    }
    return {};
};
Object.assign(globalThis, { __blueprintCopyHarness: harness });
beforeEach(() => Object.assign(globalThis, { $fetch: fetchFixture }));
afterEach(() => {
    if (previousFetch === undefined) {
        delete (globalThis as Record<string, unknown>).$fetch;
    } else {
        Object.assign(globalThis, { $fetch: previousFetch });
    }
});
after(() => {
    delete (globalThis as Record<string, unknown>).__blueprintCopyHarness;
});
const hook = registerHooks({ resolve(specifier, context, next) {
    if (specifier === './nixie-project-members.ts' && context.parentURL?.endsWith('/nixie-yjs-snapshot.ts')) {
        return { url: 'data:text/javascript,export function loadNixieProjectAccessContext(){throw new Error("Unexpected request access")}', shortCircuit: true };
    }
    return stubs.has(specifier) ? { url: stubUrl, shortCircuit: true } : next(specifier, context);
} });
const { importLegacyPlanFile } = await import('../../app/plugins/foxhole/legacy/plan-import-ui.ts');
const { normalizeNixieYjsSnapshotDocument } = await import('#nixie-server/utils/nixie-yjs-snapshot.ts');
hook.deregister();
async function fixture(): Promise<File> {
    const archive = new JSZip();
    archive.file('project.json', readFileSync(new URL('../fixtures/legacy-plans/sample-project.json', import.meta.url)));
    return new File([await archive.generateAsync({ type: 'uint8array' })], 'fixture.plan');
}
const provenance = { sourceKind: 'legacy-foxhole-blueprint' as const, sourceId: 'source', versionId: 'version', archiveSha256: 'hash', converterRevision: 'revision', credits: 'Author', sourceUrl: 'https://foxholeplanner.com/' };
function reset(): void {
    whileChoosing = undefined;
    clearPendingMigratedDefaultSceneOpen('new-project-only');
    clearPendingMigratedDefaultSceneOpen('local-offline');
    calls.length = 0;
    failPersist = false;
    failCleanup = false;
    failNavigate = false;
    cancel = false;
    target = { kind: 'workspace', workspaceId: 'destination' };
}
test('copy forwards the selected target and stores pinned provenance with foxhole enabled', async t => {
    reset();
    assert.equal(await importLegacyPlanFile(await fixture(), { provenance, initialName: 'Copy Suggestion' }), 'new-project-only');
    assert.deepEqual(calls.find(call => call.kind === 'create')!.value.target, target);
    assert.deepEqual(calls.find(call => call.kind === 'create')!.value.enabledExtensionIds, ['other', 'foxhole']);
    const request = calls.find(call => call.kind === 'persist')!.value;
    assert.equal(request.url, '/api/nixie/projects/new-project-only/import-document');
    assert.equal(request.headers['x-nixie-project-import'], 'prepared-import');
    const document = request.body.document;
    assert.equal(document.settings.name, 'Selected Name');
    const pinned = JSON.parse(document.settings.legacyBlueprintSource);
    assert.match(pinned.assetManifestSha256, /^[a-f0-9]{64}$/);
    delete pinned.assetManifestSha256;
    assert.deepEqual(pinned, provenance);
    assert.deepEqual(document.settings.enabledExtensionIds, ['other', 'foxhole']);
    assert.deepEqual(document.roots, []);
    assert.deepEqual(document.assets.map((asset: { assetType: string }) => asset.assetType), ['scene-v2']);
    const sceneId = document.assets[0].id;
    assert.equal(peekPendingMigratedDefaultSceneOpen('new-project-only'), sceneId);
    assert.deepEqual(Object.keys(document.assetContents), [sceneId]);
    assert.equal(document.assets[0].metadata.sceneV1SourceViewId, undefined);
    assert.equal(calls.filter(call => call.kind === 'delete').length, 0);
    // Exercise the real durable schema conversion/reload seam, rather than only the UI payload.
    const stored = migrateProjectSnapshotToV3(JSON.parse(JSON.stringify(document)), 'new-project-only', 3);
    assert.equal(stored.roots.length, 0);
    assert.equal(stored.assets.some(asset => asset.assetType === 'scene'), false);
    const scene = parseNixieSceneV2DocumentV1(stored.assetContents[sceneId]);
    assert.equal(scene.entities.some(entity => entity.components.some(c =>
        c.ownerId === 'nixie.core' && c.componentId.startsWith('legacy-source'))), false);
    const layers = scene.entities.filter(entity => entity.components.some(c => c.ownerId === 'nixie.core' && c.componentId === 'layer'));
    assert.ok(layers.some(layer => layer.components.some(c => c.componentId === 'identity' && c.data.name === 'Base Layer')));
    assert.ok(scene.entities.some(entity => entity.components.some(c => c.componentId === 'hierarchy'
        && layers.some(layer => c.data.parentId === layer.entityId))));
    assert.ok(scene.entities.every(entity => entity.components.some(c => c.componentId === 'transform' && c.version === 2)));
    const reloaded = migrateProjectSnapshotToV3(JSON.parse(JSON.stringify(stored)), 'new-project-only', 3);
    assert.deepEqual(reloaded.assetContents, stored.assetContents);
    const projectId = 'new-project-only';
    const normalized = normalizeNixieYjsSnapshotDocument(document, 'Selected Name', projectId);
    const { seeds } = prepareNixieImportedFileStorage(normalized, projectId, normalized.updatedAt);
    assert.equal(seeds.length, 1);
    const doc = new Y.Doc();
    t.after(() => doc.destroy());
    Y.applyUpdate(doc, Buffer.from(seeds[0]!.state, 'base64'));
    const restored = new NixieYjsProjectDocument({ projectId, doc }).getAssetContents([seeds[0]!.assetId])[seeds[0]!.assetId];
    assert.equal(seeds[0]!.assetId, sceneId);
    assert.deepEqual(restored, scene);
});
test('a copy pins the manifest used to read the plan even if the catalog changes while choosing a project', async () => {
    const { getFoxholeManifest, installFoxholeManifest } = await import('../../app/plugins/foxhole/nixie/manifest.ts');
    const { getFoxholeStructureCatalog } = await import('../../app/plugins/foxhole/nixie/catalog.ts');
    const replacement = JSON.parse(readFileSync(new URL('../../public/foxhole/assets/manifest.v1.json', import.meta.url), 'utf8'));
    replacement.localizationIndex = { availableLocales: ['en', 'fr'], files: { fr: 'localizations/copy-test.json' } };
    const copy = async () => {
        getFoxholeStructureCatalog('/foxhole/assets/');
        const manifest = getFoxholeManifest('/foxhole/assets/');
        const expected = createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
        await importLegacyPlanFile(await fixture(), { provenance });
        const request = calls.find(call => call.kind === 'persist')!.value;
        assert.equal(JSON.parse(request.body.document.settings.legacyBlueprintSource).assetManifestSha256, expected);
        return expected;
    };
    reset();
    try {
        whileChoosing = () => installFoxholeManifest(replacement);
        const first = await copy();
        reset();
        const second = await copy();
        assert.notEqual(first, second);
    } finally {
        reset();
        installFoxholeManifest(null);
    }
});

test('copy supports the new-workspace target without flattening its fields', async () => {
    reset();
    target = { kind: 'new-workspace', workspaceName: 'Blueprint Workspace', setAsDefault: false };
    await importLegacyPlanFile(await fixture(), { provenance });
    assert.deepEqual(calls.find(call => call.kind === 'create')!.value.target, target);
});
test('failed copy deletes only its newly created destination', async () => {
    reset();
    failPersist = true;
    await assert.rejects(importLegacyPlanFile(await fixture(), { provenance }), /snapshot failed/);
    assert.equal(peekPendingMigratedDefaultSceneOpen('new-project-only'), null);
    assert.deepEqual(calls.filter(call => call.kind === 'delete').map(call => call.value.url), ['/api/nixie/projects/new-project-only']);
});
test('navigation failure preserves the successfully persisted copy', async () => {
    reset();
    failNavigate = true;
    await assert.rejects(importLegacyPlanFile(await fixture(), { provenance }), /navigation failed/);
    assert.equal(calls.filter(call => call.kind === 'delete').length, 0);
});

test('cleanup failure identifies only the new failed project and preserves the original cause', async () => {
    reset();
    failPersist = true;
    failCleanup = true;
    await assert.rejects(importLegacyPlanFile(await fixture(), { provenance }), error => {
        assert.match((error as Error).message, /new-project-only/);
        assert.match(String((error as Error).cause), /snapshot failed/);
        return true;
    });
    assert.deepEqual(calls.filter(call => call.kind === 'delete').map(call => call.value.url), ['/api/nixie/projects/new-project-only']);
});

async function imagePlan(entities: unknown[], archiveImage?: string) {
    const archive = new JSZip();
    archive.file('project.json', JSON.stringify({ version: '1.0.5', entities }));
    if (archiveImage) archive.file(`assets/${archiveImage}`, gif);
    return new File([await archive.generateAsync({ type: 'uint8array' })], 'images.plan');
}

for (const offline of [false, true]) {
    test(`a ${offline ? 'local' : 'cloud'} plan stores image placements in the native scene and counts them once`, async t => {
        reset();
        if (offline) target = { kind: 'offline' };
        const image = { id: 1, type: 'image', textureFile: 'fixture.gif', x: 10, y: 20, width: 228, height: 221,
            rotation: 90, shapeStyle: { alpha: 0.5 } };
        const file = await imagePlan(offline ? [image] : [image, { ...image, id: 2, x: 510 },
            { id: 3, key: 'trencht1', x: 60, y: 20, rotation: 0 },
            { id: 4, type: 'rectangle', x: 60, y: 10, width: 10, height: 20 },
        ], 'fixture.gif');
        const projectId = await importLegacyPlanFile(file);
        assert.ok(projectId);
        assert.deepEqual(calls.filter(call => call.kind === 'upload').map(call => call.value), [
            { projectId, name: 'fixture.gif', type: 'image/gif', bytes: gif },
        ]);
        const document = offline ? calls.find(call => call.kind === 'offline')!.value.document
            : calls.find(call => call.kind === 'persist')!.value.body.document;
        assert.deepEqual(document.assets.map((asset: { assetType: string }) => asset.assetType), ['image', 'scene-v2']);
        assert.deepEqual(document.roots, []);
        const sceneId = document.assets[1].id;
        assert.deepEqual(Object.keys(document.assetContents), [sceneId]);
        const doc = new Y.Doc();
        t.after(() => doc.destroy());
        if (offline) {
            new NixieYjsProjectDocument({ projectId, doc }).replaceSnapshot(document);
        } else {
            const snapshot = normalizeNixieYjsSnapshotDocument(document, 'Selected Name', projectId);
            const { seeds } = prepareNixieImportedFileStorage(snapshot, projectId, snapshot.updatedAt);
            assert.deepEqual(seeds.map(seed => seed.assetId), [sceneId]);
            Y.applyUpdate(doc, Buffer.from(seeds[0]!.state, 'base64'));
        }
        const scene = parseNixieSceneV2DocumentV1(new NixieYjsProjectDocument({ projectId, doc }).getSceneV2Content(sceneId));
        const components = scene.entities.flatMap(entity => entity.components);
        assert.ok(!components.some(c => c.componentId.startsWith('legacy-source')));
        const placements = scene.entities.filter(entity => entity.components.some(c => c.ownerId === 'nixie.core' && c.componentId === 'project-image'));
        assert.equal(placements.length, offline ? 1 : 2);
        for (const [index, entity] of placements.entries()) {
            const { data } = entity.components.find(c => c.componentId === 'project-image')!;
            assert.equal(data.assetId, document.assets[0].id);
            assert.equal(data.sourceProjectId, projectId);
            assert.equal(data.width, image.width);
            assert.equal(data.height, image.height);
            assert.equal(data.alpha, image.shapeStyle.alpha);
            const transform = entity.components.find(c => c.componentId === 'transform')!;
            assert.equal(transform.version, 2);
            assert.deepEqual(transform.data.position, { x: index === 0 ? 10 : 510, y: 20, z: 0 });
            assert.deepEqual(transform.data.rotation, { x: 0, y: 0, z: Math.PI / 2 });
        }
        const toast = calls.find(call => call.kind === 'toast')!.value;
        assert.equal(toast.message, offline ? 'Imported 1 image.' : 'Imported 1 structure, 1 shape, and 2 images.');
        assert.equal(toast.kind, 'success');
        assert.equal(calls.some(call => call.kind === 'report'), false);
    });
}

for (const archiveName of [undefined, 'inline:1']) {
    test(archiveName ? 'an archive filename cannot alias an inline image' : 'missing filenames do not alias distinct inline images', async () => {
        reset();
        const blueGif = Buffer.from(gif);
        blueGif[15] = 255; // Change the first GIF palette entry from black to blue.
        const image = { type: 'image', x: 0, y: 0, width: 20, height: 20 };
        const file = await imagePlan([
            { ...image, id: 1, textureFile: archiveName ? undefined : 'missing.gif', textureData: `data:image/gif;base64,${blueGif.toString('base64')}` },
            { ...image, id: 2, textureFile: archiveName ?? 'missing.gif', textureData: archiveName ? undefined : `data:image/gif;base64,${gif.toString('base64')}` },
        ], archiveName);
        await importLegacyPlanFile(file);
        assert.deepEqual(calls.filter(call => call.kind === 'upload').map(call => call.value.bytes), [blueGif, gif]);
        const document = calls.find(call => call.kind === 'persist')!.value.body.document;
        const scene = parseNixieSceneV2DocumentV1(document.assetContents[document.assets.at(-1).id]);
        const placements = scene.entities.flatMap(entity => entity.components.filter(c => c.componentId === 'project-image'));
        assert.deepEqual(placements.map(c => c.data.assetId), ['uploaded-image-0', 'uploaded-image-1']);
    });
}

test('two placements of one missing image give one report entry and no duplicate issue count', async () => {
    reset();
    const image = { type: 'image', textureFile: 'wall', x: 0, y: 0, width: 20, height: 20 };
    await importLegacyPlanFile(await imagePlan([
        { id: 1, key: 'trencht1', x: 0, y: 0, rotation: 0 },
        { ...image, id: 2 }, { ...image, id: 3 },
    ]));
    assert.deepEqual(calls.find(call => call.kind === 'report')!.value.unresolvedImageKeys, ['wall']);
    const toast = calls.find(call => call.kind === 'toast')!.value;
    assert.equal(toast.kind, 'warning');
    assert.equal(toast.message, 'Imported 1 structure. 2 images could not be imported. Check the original plan for missing image data.');
});

test('a missing image stays in the report without hiding another warning or reviving the base upgrade notice', async () => {
    reset();
    await importLegacyPlanFile(await imagePlan([
        { id: 612, key: 'ammunition_factory', x: 0, y: 0, rotation: 0, baseUpgrades: { upgrade: 'legacy' },
            maintenanceFilters: { categories: ['defenses'] } },
        { id: 1628, type: 'image', textureFile: 'wall', x: 0, y: 0, width: 20, height: 20 },
    ]));
    assert.equal(calls.some(call => call.kind === 'upload'), false);
    const report = calls.find(call => call.kind === 'report')!.value;
    assert.deepEqual(report.unresolvedImageKeys, ['wall']);
    assert.equal(report.upgradeWarnings.length, 1);
    assert.match(report.upgradeWarnings[0].message, /legacy-612.*maintenance filters.*original plan/i);
    assert.doesNotMatch(report.upgradeWarnings[0].message, /legacy source data/i);
    const toast = calls.find(call => call.kind === 'toast')!.value;
    assert.equal(toast.kind, 'warning');
    assert.match(toast.message, /^Imported 1 structure\. 1 image could not be imported\./);
    assert.match(toast.message, /1 other issue/);
});

test('missing image bytes cannot persist a partial Blueprint copy', async () => {
    reset();
    const archive = new JSZip();
    archive.file('project.json', JSON.stringify({ version: '1.0.5', entities: [{ id: 1, type: 'image', textureFile: 'missing.png', x: 0, y: 0, width: 20, height: 20 }] }));
    const file = new File([await archive.generateAsync({ type: 'uint8array' })], 'missing.plan');
    await assert.rejects(importLegacyPlanFile(file, { provenance }), /missing image data/);
    assert.equal(calls.filter(call => call.kind === 'persist').length, 0);
    assert.deepEqual(calls.filter(call => call.kind === 'delete').map(call => call.value.url), ['/api/nixie/projects/new-project-only']);
});
test('cancel creates nothing and offline destination avoids cloud creation', async () => {
    reset();
    cancel = true;
    assert.equal(await importLegacyPlanFile(await fixture(), { provenance }), null);
    assert.equal(calls.filter(call => call.kind === 'create').length, 0);
    reset();
    target = { kind: 'offline' };
    assert.equal(await importLegacyPlanFile(await fixture(), { provenance }), 'local-offline');
    const { document, projectId } = calls.find(call => call.kind === 'offline')!.value;
    const sceneId = document.assets[0].id;
    assert.equal(peekPendingMigratedDefaultSceneOpen(projectId), sceneId);
    assert.deepEqual(document.roots, []);
    assert.equal(document.assets.length, 1);
    assert.equal(document.assets[0].assetType, 'scene-v2');
    assert.doesNotMatch(JSON.stringify(document.assetContents), /"legacy-source/);
    const offline = new NixieYjsProjectDocument({ projectId });
    try {
        offline.replaceSnapshot(document);
        assert.deepEqual(offline.getSceneV2Content(sceneId), document.assetContents[sceneId]);
        assert.equal(offline.getDefaultSceneId(), null);
    } finally {
        offline.doc.destroy();
    }
    assert.equal(calls.filter(call => call.kind === 'create').length, 0);
    assert.equal(calls.filter(call => call.kind === 'persist').length, 0);
});
