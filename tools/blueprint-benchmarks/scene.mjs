import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const load = (root, path) => import(pathToFileURL(join(root, path)).href);
const projectId = 'offline-blueprint-benchmark';
const sceneId = 'scene';
const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// A worktree can share node_modules with a checkout at a different revision.
// Resolve the importer, renderer and Studio against the same SDK before loading any of them.
export async function registerStudioSdk(studio) {
    const root = join(studio, 'packages/extension-sdk');
    const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
    const aliases = new Map();
    for (const [key, entry] of Object.entries(pkg.exports)) {
        if (typeof entry.import === 'string') {
            aliases.set(pkg.name + key.slice(1), pathToFileURL(join(root, entry.import)).href);
        }
    }
    return registerHooks({
        resolve(specifier, context, nextResolve) {
            const url = aliases.get(specifier);
            return url ? { shortCircuit: true, url } : nextResolve(specifier, context);
        },
    });
}

async function loadCatalog(studio, planner) {
    const root = join(planner, 'extensions/foxhole-planner');
    const internal = join(studio, 'packages/nixie/desktop-extensions');
    const { parseNixieExtensionManifestV1 } = await load(studio, 'packages/extension-sdk/dist/index.js');
    const { NixieRemoteAssetPacks } = await load(internal, 'remote-asset-packs.ts');
    const { NixiePersistentExtensionResourceCache } = await load(internal, 'persistent-resource-cache.ts');
    const { createNixieSceneV2ExtensionCatalogEntries } = await load(internal, 'scene-v2-extension-catalog.ts');
    const manifest = parseNixieExtensionManifestV1(JSON.parse(await readFile(join(root, 'dist/nixie.extension.json'), 'utf8')));
    const packs = new NixieRemoteAssetPacks(new NixiePersistentExtensionResourceCache(async () => null));
    const catalogEntities = await packs.prepareCatalogs(manifest, async path =>
        new Uint8Array(await readFile(join(root, path))).buffer);
    assert.ok(catalogEntities?.length, 'Build Planner with the matching catalog-backed Studio SDK before benchmarking.');
    const catalog = createNixieSceneV2ExtensionCatalogEntries([{
        activeManifest: manifest, runtimeAvailable: true, catalogEntities,
        generationHash: manifest.contributes.productCatalogs[0].document.sha256,
    }]);
    assert.equal(catalog.length, 1);
    return catalog;
}

/** A fresh, scene-only project per plan. The browser pass covers the project picker,
 * media materialization, extension finalizers, rendering and actual disk storage. */
export async function createSceneBenchmark({ studio, planner, traceEdits = false, renderCheck = false }) {
    const internal = path => load(join(studio, 'packages/nixie'), path);
    const foxhole = path => load(join(planner, 'packages/extensions/foxhole/app/plugins/foxhole'), path);
    await internal('tests/nixie/node-test-hooks.mjs');
    const { NixieYjsProjectSession } = await internal('app/utils/nixie-yjs-session.ts');
    const { NixieSceneV2ViewSession } = await internal('app/utils/nixie-scene-v2-view-session.ts');
    const { upgradeNixieSceneV2TransformsWithCheckpoint } = await internal('app/utils/nixie-scene-v2-transform-checkpoints.ts');
    const { createNixieSceneV2Asset } = await internal('app/utils/nixie-project-files.ts');
    const { NixieYjsProjectDocument } = await internal('app/utils/nixie-yjs-document.ts');
    const { readNixieSceneV2UnifiedTransform } = await internal('desktop-extensions/scene-v2-transform-data.ts');
    const { hasNixieSceneV2TransformCapability } = await internal('desktop-extensions/scene-v2-capabilities.ts');
    const { isNixieSceneV2EntityEffectivelyLocked, isNixieSceneV2EntityHiddenByAncestor, isNixieSceneV2LayerRoot,
        readNixieSceneV2Visible } = await internal('desktop-extensions/scene-v2-editing.ts');
    const { buildLegacyPlanLayerRoots } = await foxhole('legacy/plan-layer-roots.ts');
    const { convertLegacyPlanScene } = await foxhole('legacy/plan-scene-v2.ts');
    const Y = await load(studio, 'node_modules/yjs/dist/yjs.mjs');
    const catalog = await loadCatalog(studio, planner);
    const check = renderCheck && await (await import('./render.mjs')).createRenderCheck({ studio, planner, catalog });
    const isAsset = entity => entity.components.some(component =>
        component.ownerId === catalog[0].ownerId && component.componentId === 'asset');

    function createUpdate(roots, metrics) {
        const start = performance.now();
        const { content, issues } = convertLegacyPlanScene(roots);
        metrics.conversionMs += performance.now() - start;
        metrics.entities = content.entities.length;
        metrics.conversionIssues = issues.length;
        metrics.catalogAssets = content.entities.filter(isAsset).length;
        metrics.recoveryComponents = content.entities.reduce((sum, entity) => sum + entity.components.filter(component =>
            component.ownerId === 'nixie.core' && component.componentId.startsWith('legacy-source')).length, 0);
        assert.equal(metrics.recoveryComponents, 0, 'Unexpected legacy recovery component in a new plan');
        metrics.nativeHash = fingerprint(content.entities);
        const source = new NixieYjsProjectDocument({ projectId });
        try {
            const write = performance.now();
            const scene = createNixieSceneV2Asset({ id: sceneId, projectId });
            const update = source.createInitialSnapshotUpdate({
                id: projectId, settings: { enabledExtensionIds: ['foxhole'] }, roots: [], folders: [],
                assets: [scene], assetContents: { [sceneId]: content }, updatedAt: scene.updatedAt,
            });
            metrics.seedMs = performance.now() - write;
            assert.ok(update, 'Missing initial Scene V2 update');
            metrics.savedBytes = update.byteLength;
            return update;
        } finally {
            source.doc.destroy();
        }
    }

    async function edit(project, view, metrics) {
        const editor = view.controller;
        const { entities, entitiesById } = editor;
        const movable = entity => !isNixieSceneV2LayerRoot(entity) && readNixieSceneV2Visible(entity)
            && hasNixieSceneV2TransformCapability(entity, 'move')
            && !isNixieSceneV2EntityEffectivelyLocked(entities, entity.entityId, entitiesById)
            && !isNixieSceneV2EntityHiddenByAncestor(entities, entity.entityId, entitiesById)
            && readNixieSceneV2UnifiedTransform(entity);
        const target = entities.find(entity => isAsset(entity) && movable(entity)) ?? entities.find(movable);
        if (!target) return;
        const { entityId } = target;
        const position = () => readNixieSceneV2UnifiedTransform(editor.entitiesById.get(entityId)).position;
        const original = { ...position() };
        const vector = project.document.encodeStateVector();
        let phase = 'move';
        if (traceEdits) {
            // Count only calls on this disposable session. Full scene reads
            // and editor loads are synchronous, even when initiated by undo.
            for (const [owner, method, name] of [[project, 'getSceneV2Content', 'Read'], [editor, 'load', 'Load']]) {
                const originalMethod = owner[method];
                for (const op of ['move', 'undo']) {
                    metrics[op + name + 'Calls'] = metrics[op + name + 'Ms'] = 0;
                }
                owner[method] = function (...args) {
                    const start = performance.now();
                    try { return originalMethod.apply(this, args); }
                    finally {
                        metrics[phase + name + 'Calls']++;
                        metrics[phase + name + 'Ms'] += performance.now() - start;
                    }
                };
            }
        }
        const select = performance.now();
        editor.selection.set([entityId]);
        metrics.selectMs = performance.now() - select;
        assert.deepEqual(editor.selection.ids, [entityId]);
        const move = performance.now();
        const result = await editor.moveEntities({ entityId, positions: [{ entityId, x: original.x + 1, y: original.y }] });
        await view.ready();
        metrics.moveMs = performance.now() - move;
        assert.ok(result.ok, result.error);
        assert.equal(position().x, original.x + 1);
        metrics.editedBytes = project.document.encodeStateAsUpdate(vector).byteLength;
        phase = 'undo';
        const undo = performance.now();
        assert.ok(editor.undo(), 'No undo step produced by move');
        await view.ready();
        metrics.undoMs = performance.now() - undo;
        assert.deepEqual(position(), original);
    }

    return async function benchmark(boardSnapshots, upgradedSave) {
        const start = performance.now();
        const roots = buildLegacyPlanLayerRoots(upgradedSave, boardSnapshots);
        const metrics = { conversionMs: performance.now() - start, layers: roots.length };
        const update = createUpdate(roots, metrics);
        const reload = performance.now();
        const doc = new Y.Doc();
        let project, view;
        try {
            // Match local project startup. The session observes hydration without duplicating asset bodies.
            project = new NixieYjsProjectSession({ projectId, doc, cacheSceneContents: false, cacheSpreadsheetContents: false });
            Y.applyUpdate(doc, update);
            metrics.reloadMs = performance.now() - reload;
            assert.deepEqual(project.assets.value.map(asset => asset.assetType), ['scene-v2']);
            assert.equal(project.document.getDefaultSceneId(), null);
            assert.equal(project.assets.value[0].metadata?.sceneV1SourceViewId, undefined);
            assert.equal(project.settings.value['nixie.sceneV2.transformVersion'], 2);
            assert.equal(fingerprint(project.getSceneV2Content(sceneId).entities), metrics.nativeHash, 'Scene changed on replay');
            const ready = performance.now();
            view = new NixieSceneV2ViewSession();
            view.open({
                transformVersion: 2,
                readContent: id => project.getSceneV2Content(id),
                prepareTransforms: (viewId, canEdit) => upgradeNixieSceneV2TransformsWithCheckpoint({ project, viewId, canEdit }),
                openPersistence: id => project.createSceneV2EditorSession(id).asPersistencePort(),
                subscribe: listener => {
                    const changed = () => queueMicrotask(listener);
                    doc.on('update', changed);
                    return () => doc.off('update', changed);
                },
            }, sceneId, catalog, true);
            await view.ready();
            metrics.readyMs = performance.now() - ready;
            assert.ok(!view.error, view.error);
            assert.ok(view.controller.persistenceAvailable);
            assert.equal(view.controller.entities.length, metrics.entities);
            assert.equal(view.controller.entities.filter(isAsset).length, metrics.catalogAssets);
            const positions = () => fingerprint(view.controller.entities.map(entity => [
                entity.entityId, readNixieSceneV2UnifiedTransform(entity),
            ]));
            metrics.positionHash = positions();
            await edit(project, view, metrics);
            assert.equal(positions(), metrics.positionHash, 'Undo changed scene transforms');
            if (check) Object.assign(metrics, await check(view.controller.entities));
            return metrics;
        } finally {
            view?.destroy();
            project?.destroy();
            doc.destroy();
        }
    };
}
