import { placementMetrics } from './placement.mjs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const load = (root, path) => import(pathToFileURL(join(root, path)).href);

// Default viewport. Exercise the Studio request, Planner handler and SDK result
// contract in-process. The browser pass additionally covers Pixi, IPC and media.
export async function createRenderCheck({ studio, planner, catalog }) {
    // The Node build adapter normally reads a separate authoring pin. Only use
    // the local packaged runtime catalog already verified by Studio.
    const adapter = pathToFileURL(join(planner, 'extensions/foxhole-planner/build/catalog-node.ts')).href;
    const hook = registerHooks({
        load(url, context, next) {
            if (url !== adapter) return next(url, context);
            return { format: 'module', shortCircuit: true, source: `
                import metadata from '../dist/catalog.v1.json' with {type:'json'};
                import { decodeFoxholeCatalogMetadata } from '../src/catalog-keys.mjs';
                export const catalog = decodeFoxholeCatalogMetadata(metadata);
                export const data = catalog.data;
                export const assets = Object.fromEntries(catalog.products.map(product => [product.id, product.data]));
            ` };
        },
    });
    const { renderFoxholeSceneV2Entity } = await load(planner, 'extensions/foxhole-planner/src/scene-v2-renderers.ts')
        .finally(() => hook.deregister());
    const { registerFoxholeSceneV2HostPolicy } = await load(planner, 'packages/extensions/foxhole/app/utils/scene-v2-host-policy.ts');
    registerFoxholeSceneV2HostPolicy();
    const { assets } = await load(planner, 'extensions/foxhole-planner/build/catalog-node.ts');
    const metadata = new Map(Object.entries(assets));
    const { createFoxholePlacementSnapshotCache, collectFoxholeInvalidPlacements } =
        await load(planner, 'extensions/foxhole-planner/src/structure-placement.ts');
    const { readPreviewRailEndpoint, readFoxholePreviewAssetsVersion } =
        await load(planner, 'packages/extensions/foxhole/app/utils/scene-v2-preview-assets.ts');
    // Node has no Nuxt catalog lifecycle. Seed the adapter before opening
    // the scene so editable-load repairs see the same products as validation.
    const preview = readFoxholePreviewAssetsVersion();
    for (const [id, asset] of metadata) preview.set(id, asset);
    const prepare = createFoxholePlacementSnapshotCache(readPreviewRailEndpoint);
    const { matchesNixieEntityRendererV1, parseNixieEntityRenderBatchRequestV1, parseNixieExtensionRenderPlanV1 } =
        await load(studio, 'packages/extension-sdk/dist/index.js');
    const { NixieSceneV2RendererContextPreparation, createNixieSceneV2RendererRequestItem } =
        await load(studio, 'packages/nixie/desktop-extensions/scene-v2-renderer-context.ts');
    const [{ ownerId, renderers, settings }] = catalog;
    const { readNixieSceneV2RendererSettings } = await load(studio, 'packages/nixie/desktop-extensions/scene-v2-renderer-settings.ts');
    const registrations = [...renderers].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0) || a.id.localeCompare(b.id));
    return async function check(entities) {
        const placement = placementMetrics(entities, metadata, prepare, collectFoxholeInvalidPlacements);
        const start = performance.now();
        const prep = new NixieSceneV2RendererContextPreparation(entities);
        const failures = new Map();
        let renderChecked = 0, renderErrors = 0;
        for (const entity of entities) {
            const renderer = registrations.find(item => matchesNixieEntityRendererV1(entity, item));
            if (!renderer) continue;
            renderChecked++;
            let failure = 'invalid_request';
            try {
                const flags = readNixieSceneV2RendererSettings(renderer.settingIds ?? [], settings, (_, fallback) => fallback);
                // The canvas adds these capability hints inline. Mirror its current
                // order and 64-key limit until the host exposes a shared builder.
                for (const key of ['pathPlacement', 'selectionOutline', 'modelNodeTransforms', 'modelTint', 'modelTintMode',
                    'modelBrightness', 'modelSolidColor', 'productPlacementPorts', 'planarModelMotion', 'spatialBillboards',
                    'distanceSoundPlayback', 'loopedSimulationCue', 'effectCues', 'timedParticleCues', 'styledParticleCues',
                    'particleCueStreaks', 'motionSoundMix', 'simulationModelAttachments', 'runningSimulationSound', 'driveSound']) {
                    if (Object.keys(flags).length >= 64) break;
                    flags['nixie.scene.' + key] = key === 'simulationModelAttachments' ? '2' : true;
                }
                const context = prep.prepare(ownerId, entity.entityId, { settings: flags, locale: 'en',
                    ...(renderer.viewportDependent ? { renderScale: 1 } : {}) });
                const request = createNixieSceneV2RendererRequestItem(entity, ownerId, context);
                const [item] = parseNixieEntityRenderBatchRequestV1({ contractVersion: 1, items: [request] }).items;
                failure = 'handler_failed';
                const plan = await renderFoxholeSceneV2Entity(item.entity, item.context);
                parseNixieExtensionRenderPlanV1(plan);
            } catch (error) {
                // Match the SDK protocol, including generic errors from nested spatial parsing.
                if (error instanceof Error && error.name === 'NixieExtensionRenderPlanError') failure = 'invalid_result';
                const assetId = entity.components.find(c => c.ownerId === ownerId && c.componentId === 'asset')?.data.assetId ?? renderer.id;
                renderErrors++;
                const key = JSON.stringify([assetId, failure]);
                if (!failures.has(key)) failures.set(key, { assetId, failure, count: 0 });
                failures.get(key).count++;
            }
        }
        return { ...placement, renderChecked, renderErrors, renderFailures: [...failures.values()], renderCheckMs: performance.now() - start };
    };
}
