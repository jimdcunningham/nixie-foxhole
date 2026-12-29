import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parseNixieExtensionManifestV1 } from '@nixiejs/extension-sdk';
import { parseNixieComponentContributionV1 } from '@nixiejs/extension-sdk/scene-v2';
import { createFoxholeCatalogEntities } from '../build/catalog-entities.ts';
import { assets, catalog } from '../build/catalog-node.ts';
import { createCatalogRuntimeManifest } from '../build/catalog-runtime-manifest.ts';
import { loadPlannerCatalog } from '../build/prepare-catalog-input.mjs';
import { buildRuntimeCatalog } from '../build/runtime-catalog.mjs';
import { resolveFoxholeEntityStructureSockets } from '../src/effective-structure-sockets.ts';
import { listFoxholeSceneV2Products } from '../src/scene-v2-products.ts';
import { finalizeFoxholeSceneV2Transform } from '../src/scene-v2-transform-finalizer.ts';

const authored = parseNixieExtensionManifestV1(JSON.parse(await readFile(new URL('../nixie.extension.json', import.meta.url), 'utf8')));
const definitions = createFoxholeCatalogEntities(catalog);

test('rigid construction stays level except for the longitudinal trench families in the pinned catalog', () => {
    const pitch = new Set<string>();
    for (const definition of definitions) {
        const id = definition.assetId, asset = assets[id]!;
        const model = definition.components.find(c => c.componentId === 'model');
        if (!model) continue;
        const mode = model.data.surfaceAlignment;
        if (asset.isVehicle || asset.isWorldStructure || definition.components.some(c => c.componentId === 'spline-connector')) {
            assert.equal(mode, undefined, id);
            continue;
        }
        // Check against the published attachment categories, independently of
        // the build ghost and max-rotation metadata used by placement.
        const tags = asset.buildSockets.flatMap(socket => socket.socketTags?.map(tag => tag.category) ?? []);
        const trench = tags.includes(2) && !asset.isDestroyed && !asset.isBreached;
        if (trench) pitch.add(id);
        if (trench || asset.canBlueprint || tags.includes(4) || tags.includes(34359738368)) {
            assert.equal(mode, trench ? 'longitudinal' : 'upright', id);
        }
    }
    assert.ok(pitch.size >= 8, 'both build sites and all three tiers');
});

test('Planner customization is ordinary instance state, including appearance choices', () => {
    const components = definitions.flatMap(definition => definition.components);
    assert.ok(components.some(c => c.componentId === 'appearance'));
    for (const component of components) {
        assert.equal(component.persistence, component.componentId === 'model' ? 'catalog' : 'instance', component.componentId);
        if ('properties' in component) {
            for (const policy of Object.values(component.properties)) assert.notEqual(policy, 'override');
        }
    }
});

test('the runtime manifest resolves the same definitions from packed and decoded FoxWatch metadata', async () => {
    const { catalog: packed, pin, bytes } = await loadPlannerCatalog();
    const runtime = buildRuntimeCatalog(bytes);
    const packaged = JSON.parse(runtime.bytes.toString()).data.catalogEntities;
    assert.deepEqual(packaged, definitions);
    assert.deepEqual(createFoxholeCatalogEntities(packed), definitions);
    const generated = parseNixieExtensionManifestV1(createCatalogRuntimeManifest(authored, packed, { ...pin, catalog: runtime.receipt }));
    const components = generated.contributes.components!;
    try {
        parseNixieComponentContributionV1({ ...authored.contributes.components, catalogEntitySource: 'foxhole.catalog' });
    } catch (error) {
        assert.match(String(error), /unknown field "catalogEntitySource"/);
        assert.ok(!('catalogEntitySource' in components));
        return;
    }
    assert.ok('catalogEntitySource' in components);
    assert.equal(components.catalogEntitySource, 'foxhole.catalog');
    assert.ok(!('catalogEntities' in components));
    const hydrated = parseNixieComponentContributionV1({ ...components, catalogEntities: packaged });
    assert.ok('catalogEntities' in hydrated);
    assert.deepEqual(hydrated.catalogEntities, definitions);
    assert.ok(!('catalogEntities' in authored.contributes.components!));
});

test('catalog references cover both base products and each selectable upgrade with the same model and defaults', () => {
    const { items } = listFoxholeSceneV2Products({ contractVersion: 1, query: '', offset: 0, limit: Number.MAX_SAFE_INTEGER,
        settings: { 'foxhole.assets.filter.upgrades': true, 'foxhole.assets.filter.showPreviousTiers': true,
            'foxhole.assets.filter.breached': true, 'foxhole.assets.filter.destroyed': true } });
    assert.deepEqual(new Set(definitions.map(d => d.assetId)), new Set(catalog.products.map(p => p.id)));
    const covered = new Set<string>();
    for (const definition of definitions) {
        const asset = assets[definition.assetId]!;
        const variants = Object.values(asset.modifications).flatMap(slot => Object.values(slot.variants)).filter(v => v.isUpgrade);
        const products = items.filter(({ product }) => product.components.some(c => c.ownerId === authored.id
            && c.componentId === definition.referenceComponentId && c.data.catalogId === definition.catalogId && c.data.assetId === definition.assetId));
        assert.equal(products.length, 1 + variants.length, definition.assetId);
        for (const { product } of products) {
            covered.add(product.id);
            if (asset.isItem) {
                assert.ok('icon' in definition);
                const icon = product.components.find(c => c.ownerId === 'nixie.core' && c.componentId === 'icon')!;
                assert.equal(definition.icon?.productId, icon.data.catalogAssetId);
                assert.equal('sdk.' + authored.id + '__' + definition.icon?.providerId, icon.data.catalogSourceId);
                assert.equal(definition.icon?.label, icon.data.label);
                continue;
            }
            const entity = { entityId: product.id, revision: 1,
                components: product.components.map(c => ({ ...c, definitionAvailable: true })) };
            for (const c of entity.components.filter(c => c.componentId !== definition.referenceComponentId)) {
                const template = definition.components.find(candidate => candidate.componentId === c.componentId);
                assert.ok(template, product.id + ': ' + c.componentId);
                if (c.componentId !== 'modification') assert.deepEqual(template.data, c.data);
            }
            const sockets = resolveFoxholeEntityStructureSockets(entity, asset);
            if (sockets.length) assert.ok(definition.components.some(c => c.componentId === 'socket-attachments'), product.id);
            if (product.id === 'asset.facilityminewater') assert.equal(sockets.length, 0);
            if (product.id.startsWith('upgrade.facilityminewater.')) assert.ok(sockets.some(s => s.name === 'PipeOutput0'));
        }
    }
    assert.equal(covered.size, items.length);
});

test('the inherited attachment list lets a piped pump accept a reciprocal pipeline connection', () => {
    const { items } = listFoxholeSceneV2Products({ contractVersion: 1, query: '', offset: 0, limit: Number.MAX_SAFE_INTEGER,
        settings: { 'foxhole.assets.filter.upgrades': true } });
    const pump = items.find(item => item.product.id.startsWith('upgrade.facilityminewater.'))!.product;
    const pipeline = items.find(item => item.product.id === 'asset.facilitypipe')!.product;
    const legacy = pump.components.filter(c => c.componentId !== 'socket-attachments');
    const inherited = definitions.find(d => d.assetId === 'facilityminewater')!.components.find(c => c.componentId === 'socket-attachments')!;
    const entity = (entityId: string, components: typeof legacy) => ({ entityId, revision: 1,
        components: components.map(c => ({ ...c, definitionAvailable: true })) });
    const placed = entity('pump', [...legacy, { ownerId: authored.id, componentId: inherited.componentId,
        version: inherited.version, data: inherited.data }]);
    const outlet = resolveFoxholeEntityStructureSockets(placed, assets.facilityminewater!).find(s => s.name === 'PipeOutput0')!;
    const transform = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 };
    placed.components.push({ ownerId: 'nixie.core', componentId: 'transform', version: 1, definitionAvailable: true,
        data: { ...transform, x: -outlet.x, y: -outlet.y } });
    const pipe = entity('pipe', pipeline.components);
    pipe.components.push({ ownerId: 'nixie.core', componentId: 'transform', version: 1, definitionAvailable: true, data: transform });
    const { transaction } = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: 'pipe', interaction: 'placement', transform,
        context: { contractVersion: 1, entities: [placed, pipe] },
        geometryGesture: { phase: 'commit', handleId: 'start', worldPoint: { x: 1, y: 0 }, hoveredEntityIds: [], snappingEnabled: true } });
    const start = transaction?.operations.find(op => op.entityId === 'pipe' && op.componentId === 'spline-connector');
    assert.ok(start?.op === 'patch');
    assert.equal(start.set?.startAttachmentNodeId, 'pump');
    assert.equal(start.set?.startAttachmentSocketName, outlet.name);
    const link = transaction?.operations.find(op => op.entityId === 'pump' && op.componentId === 'socket-attachments');
    assert.ok(link?.op === 'patch');
    assert.deepEqual(link.set?.attachments, [{ localSocketName: outlet.name, targetEntityId: 'pipe', targetSocketName: 'BackSocket' }]);
});

test('a changed catalog updates mesh and pipe rules without taking ownership of placed geometry', () => {
    const changed = createFoxholeCatalogEntities({ ...catalog, products: catalog.products.map(product => {
        const asset = assets[product.id]!;
        return product.id === 'facilityminewater'
            ? { ...product, data: { ...asset, model: { ...asset.model, offsetX: 12 } } }
            : product.id === 'facilitypipe'
                ? { ...product, data: { ...asset, connector: { ...asset.connector, maxLengthCm: 2500 } } }
                : product;
    }) });
    const model = changed.find(d => d.assetId === 'facilityminewater')!.components.find(c => c.componentId === 'model')!;
    assert.equal(model.persistence, 'catalog');
    assert.equal(model.data.offsetX, 12);
    const pipe = changed.find(d => d.assetId === 'facilitypipe')!.components.find(c => c.componentId === 'spline-connector')!;
    assert.equal(pipe.persistence, 'instance');
    assert.equal(pipe.data.maxLength, 800);
    assert.ok('properties' in pipe && typeof pipe.properties === 'object' && pipe.properties !== null);
    assert.ok('maxLength' in pipe.properties);
    assert.equal(pipe.properties.maxLength, 'catalog');
    for (const field of ['startX', 'endX', 'endRotation', 'curveT', 'startAttachmentNodeId', 'startSocketName']) {
        assert.ok(!(field in pipe.properties), field);
    }
});
