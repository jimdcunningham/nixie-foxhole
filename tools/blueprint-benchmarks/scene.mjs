import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const load = (root, path) => import(pathToFileURL(join(root, path)).href);
const projectId = 'offline-blueprint-benchmark';
const sceneId = 'scene';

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
    const { convertNixieSceneV1ToV2 } = await internal('desktop-extensions/scene-v2-conversion.ts');
    const { readNixieSceneV2UnifiedTransform } = await internal('desktop-extensions/scene-v2-transform-data.ts');
    const { hasNixieSceneV2TransformCapability } = await internal('desktop-extensions/scene-v2-capabilities.ts');
    const { isNixieSceneV2EntityEffectivelyLocked, isNixieSceneV2EntityHiddenByAncestor, isNixieSceneV2LayerRoot,
        readNixieSceneV2Visible } = await internal('desktop-extensions/scene-v2-editing.ts');
    const { buildLegacyPlanLayerRoots } = await foxhole('legacy/plan-layer-roots.ts');
    const { convertFoxholeSceneV1NodeToV2 } = await foxhole('nixie/scene-v2-conversion.ts');
    const Y = await load(studio, 'node_modules/yjs/dist/yjs.mjs');
    const catalog = await loadCatalog(studio, planner);
    const check = renderCheck && await (await import('./render.mjs')).createRenderCheck({ studio, planner, catalog });
    const isAsset = entity => entity.components.some(component =>
        component.ownerId === catalog[0].ownerId && component.componentId === 'asset');

    function createUpdate(roots, metrics) {
        const start = performance.now();
        const { content, report } = convertNixieSceneV1ToV2(roots, {
            transformVersion: 2, catalog, nodeConverters: [convertFoxholeSceneV1NodeToV2],
        });
        metrics.conversionMs += performance.now() - start;
        metrics.entities = content.entities.length;
        metrics.conversionIssues = report.issues.length;
        metrics.catalogAssets = content.entities.filter(isAsset).length;
        const source = new NixieYjsProjectSession({ projectId, settings: { 'nixie.sceneV2.transformVersion': 2 } });
        try {
            const write = performance.now();
            assert.ok(source.createSceneV2View({ id: sceneId, content }));
            metrics.firstWriteMs = performance.now() - write;
            const save = performance.now();
            const update = source.document.encodeStateAsUpdate();
            metrics.saveMs = performance.now() - save;
            metrics.savedBytes = update.byteLength;
            return update;
        } finally {
            source.destroy();
            source.document.doc.destroy();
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
            Y.applyUpdate(doc, update);
            project = new NixieYjsProjectSession({ projectId, doc });
            metrics.reloadMs = performance.now() - reload;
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
            await edit(project, view, metrics);
            if (check) Object.assign(metrics, await check(view.controller.entities));
            return metrics;
        } finally {
            view?.destroy();
            project?.destroy();
            doc.destroy();
        }
    };
}
