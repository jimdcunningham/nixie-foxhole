import assert from 'node:assert/strict';
import test from 'node:test';
import { listFoxholeSceneV2Products, matchesFoxholeSceneV2ProductFilters } from '../src/scene-v2-products.ts';
import foxholeSceneV2Assets from '../src/scene-v2-assets-node.ts';
import manifest from '../nixie.extension.json' with { type: 'json' };
import { resolveFoxholeEffectiveStructureSocketSources } from '../src/effective-structure-sockets.ts';
import { matchesNixieTransformFinalizerMatchV1, parseNixieProductResultV1, parseNixieExtensionRenderPlanV1 } from '@nixiejs/extension-sdk/scene-v2';
import { renderFoxholeSceneV2Entity } from '../src/scene-v2-renderers.ts';
import { createFoxholeSceneV2AssetMetadata } from '../src/scene-v2-asset-metadata.ts';
import { sampleFoxholeSceneV2Connector } from '../src/scene-v2-connector-path.ts';
import { resolveFacilityPipeSideSocketsFromPath } from '../src/connector-side-sockets.ts';
import { resolveFoxholeConnectorDisplaySockets } from '../src/scene-v2-connector-socket-overlays.ts';
import type { FoxholeSceneV2SplineConnectorData } from '../src/scene-v2-spline-connectors.ts';
import { inspectFoxholeSceneV2SplineConnector, inspectFoxholeSceneV2Structure } from '../src/scene-v2-inspector.ts';

test('catalog search combines names, aliases and plurals while respecting filters', () => {
    const search = (query: string, settings: Record<string, string | boolean> = {}) =>
        listFoxholeSceneV2Products({ contractVersion: 1, query, settings, offset: 0, limit: 50 })
            .items.map(item => item.product.id).sort();
    const light = ['asset.submarinelightc', 'asset.submarinelightw'];
    for (const query of ['light submarine', 'Light Submarines', 'mini sub', 'mini-subs', 'minisubs']) {
        assert.deepEqual(search(query), light, query);
    }
    assert.deepEqual(search('subs'), ['asset.largeshipsubmarinec', 'asset.largeshipsubmarinew', ...light]);
    assert.deepEqual(search('Hodari submarine'), [light[1]]);
    assert.deepEqual(search('mini subs', { 'foxhole.assets.filter.faction': 'c' }), [light[0]]);
    assert.deepEqual(search('mini subs', { 'foxhole.assets.filter.tier': '1' }), []);
    assert.deepEqual(search('torpedo bombers'), ['asset.aircrafttorpedoc', 'asset.aircrafttorpedow']);
    assert.deepEqual(search('half-track motorcycles'), ['asset.motorcycle2intelc', 'asset.motorcycle2intelw']);
    assert.deepEqual(search('mini torpedoes'), ['asset.minitorpedoammo']);
    assert.ok(search('factories').includes('asset.factory'));
    assert.deepEqual(search('bmats'), ['asset.cloth']);
});

test('searches the full published Foxhole asset catalog through a bounded provider page', () => {
    const firstPage = listFoxholeSceneV2Products({
        contractVersion: 1,
        query: '',
        offset: 0,
        limit: 50,
    });
    assert.equal(firstPage.total, Object.keys(foxholeSceneV2Assets).length);
    assert.equal(firstPage.items.length, 50);
    assert.ok(firstPage.items.every(item => item.product.components.some(component => component.componentId === 'asset')));

    const ammoFactories = listFoxholeSceneV2Products({
        contractVersion: 1,
        query: 'facility factory ammo',
        offset: 0,
        limit: 50,
    });
    assert.ok(ammoFactories.items.some(item => item.product.id === 'asset.facilityfactoryammo'));
    assert.ok(ammoFactories.items.some(item => (
        item.product.id === 'asset.facilityfactoryammo'
        && item.product.components.some(component => component.componentId === 'cargo')
    )));
    assert.ok(ammoFactories.items.some(item => item.label === 'Ammunition Factory' && item.category === 'Facilities'));
});

test('Track foundation finds the two native Foundation rail products with hidden path modes', () => {
    const query = { contractVersion: 1 as const, query: 'Track foundation', offset: 0, limit: 50 };
    const result = parseNixieProductResultV1(listFoxholeSceneV2Products(query));
    assert.deepEqual(new Set(result.items.map(item => item.product.id)),
        new Set(['asset.railtracksplinefoundation', 'asset.smallrailtracksplinefoundation']));
    for (const item of result.items) {
        const lookup = listFoxholeSceneV2Products({ ...query, query: '', scope: { kind: 'product', id: item.product.id } });
        assert.equal(lookup.items[0]?.product.id, item.product.id);
        const components = item.product.components.map(component => ({ ...component, definitionAvailable: true }));
        const subject = { entityId: 'rail', revision: 1, components };
        const request = { contractVersion: 1 as const, subject };
        const inspector = inspectFoxholeSceneV2SplineConnector(request);
        assert.ok(inspector.components.flatMap(component => component.fields ?? [])
            .some(field => field.path[0] === 'railPathMode' && field.hidden));
        assert.equal(inspectFoxholeSceneV2Structure(request).layout?.summary?.title, item.label);
    }
});

test('browse requests list category labels without constructing asset products', () => {
    const query = { contractVersion: 1 as const, query: '', offset: 0, limit: 10 };
    const directory = listFoxholeSceneV2Products({ ...query, scope: { kind: 'categories' } });
    assert.deepEqual(directory.items, []);
    assert.ok(directory.categories?.some(category => category.name === 'Foundations'));
    const foundations = listFoxholeSceneV2Products({ ...query, scope: { kind: 'category', name: 'Foundations' } });
    assert.ok(foundations.total > 0 && foundations.items.every(item => item.category === 'Foundations'));
    const asset = foundations.items[0]!;
    const lookup = listFoxholeSceneV2Products({ ...query, scope: { kind: 'product', id: asset.product.id } });
    assert.deepEqual(lookup.items, [asset]);
    const search = listFoxholeSceneV2Products({ ...query, query: 'facility factory ammo' });
    assert.ok(search.items.some(item => item.category === 'Facilities'));
});

test('catalog spline products use published geometry and socket defaults instead of structure-only templates', () => {
    for (const [assetId, expected] of [
        ['wallsplinet1', { minLength: 96, maxLength: 320, minRadius: 1, maxRadius: 1, maxBuffer: 0.32, endX: 96 }],
        ['facilitypipe', { minLength: 96, maxLength: 640, minRadius: 16, maxRadius: 96, maxBuffer: 96, endX: 96 }],
        ['powerline', { minLength: 3.2, maxLength: 800, minRadius: 16, maxRadius: 800, maxBuffer: 3.2, endX: 96 }],
    ] as const) {
        const product = listFoxholeSceneV2Products({ contractVersion: 1, query: assetId, offset: 0, limit: 100 })
            .items.find(item => item.product.id === `asset.${assetId}`)!.product;
        const spline = product.components.find(component => component.componentId === 'spline-connector')!;
        assert.ok(spline, assetId);
        for (const [field, value] of Object.entries(expected)) {
            assert.equal(spline.data[field], value, `${assetId}.${field}`);
        }
        assert.equal(spline.data.curveT, 0);
        assert.equal(spline.data.endY, 0);
        assert.equal(spline.data.startSocketName, foxholeSceneV2Assets[assetId]!.connector!.backSocketName);
        assert.equal(spline.data.endSocketName, foxholeSceneV2Assets[assetId]!.connector!.frontSocketName);
        assert.equal(product.components.some(component => component.componentId === 'appearance'), false);
        const plan = parseNixieExtensionRenderPlanV1(renderFoxholeSceneV2Entity({ entityId: `fixture-${assetId}`, revision: 1,
            components: product.components.map(component => ({ ...component, definitionAvailable: true })) }));
        assert.ok(plan.root.children.length > 0);
    }
});

test('barbed wire and sandbag products keep their published endpoint sockets', () => {
    for (const assetId of ['barbedwirespline', 'sandbaghalfspline', 'sandbagfullspline']) {
        const product = listFoxholeSceneV2Products({ contractVersion: 1, query: assetId, offset: 0, limit: 100 })
            .items.find(item => item.product.id === `asset.${assetId}`)!.product;
        const spline = product.components.find(component => component.componentId === 'spline-connector');
        assert.ok(spline, assetId);
        assert.equal(spline.data.startSocketName, 'BackSocket');
        assert.equal(spline.data.endSocketName, 'FrontSocket');
        assert.ok(product.components.some(component => component.componentId === 'socket-attachments'));
        assert.deepEqual(foxholeSceneV2Assets[assetId]!.buildSockets.map(socket => socket.name).sort(),
            ['BackSocket', 'FrontSocket']);
        const legacy = { ...spline.data } as unknown as FoxholeSceneV2SplineConnectorData;
        delete legacy.startSocketName;
        delete legacy.endSocketName;
        assert.deepEqual(resolveFoxholeConnectorDisplaySockets(legacy, foxholeSceneV2Assets[assetId]!)
            .map(socket => socket.socket.name), ['BackSocket', 'FrontSocket']);
    }
});

test('pipe products preserve surface socket-facing and underground tangent-aligned straight defaults', () => {
    for (const assetId of ['facilitypipe', 'facilitypipeunderground']) {
        const product = listFoxholeSceneV2Products({ contractVersion: 1, query: assetId, offset: 0, limit: 100 }).items
            .find(item => item.product.id === `asset.${assetId}`)!.product;
        const data = product.components.find(component => component.componentId === 'spline-connector')!.data as unknown as FoxholeSceneV2SplineConnectorData;
        assert.equal(data.endRotation, assetId === 'facilitypipe' ? Math.PI : 0);
        const path = sampleFoxholeSceneV2Connector(data, foxholeSceneV2Assets[assetId]!);
        assert.ok(Math.abs(path.totalLength - data.endX) < 1e-8);
        const sides = resolveFacilityPipeSideSocketsFromPath(path, foxholeSceneV2Assets[assetId]!.connector?.sideSockets ?? []);
        assert.equal(sides.length, assetId === 'facilitypipe' ? 2 : 0);
        sides.forEach((socket, index) => assert.ok(Math.abs(socket.y - (index ? 4.8 : -4.8)) < 1e-8));
        assert.ok(sides.every(socket => Math.abs(socket.x - data.endX * 0.5) < 1e-8));
    }
});

test('every provider page is bounded and all published items create portable icons rather than structures', () => {
    const items = [];
    let total = 1;
    for (let offset = 0; offset < total; offset += 50) {
        const result = parseNixieProductResultV1(listFoxholeSceneV2Products({
            contractVersion: 1, query: '', offset, limit: 50,
        }));
        total = result.total;
        items.push(...result.items);
    }
    const seen = new Set(items.map(item => item.product.id));
    assert.deepEqual(seen, new Set(Object.keys(foxholeSceneV2Assets).map(id => `asset.${id}`)));
    let iconCount = 0;
    for (const item of items) {
        const asset = item.product.components.find(component => component.componentId === 'asset')!;
        const metadata = foxholeSceneV2Assets[String(asset.data.assetId)]!;
        const spline = item.product.components.find(component => component.componentId === 'spline-connector');
        if (spline) {
            assert.ok(Number(spline.data.minLength) > 0, item.product.id);
            assert.equal(Math.hypot(Number(spline.data.endX) - Number(spline.data.startX),
                Number(spline.data.endY) - Number(spline.data.startY)), item.product.id === "asset.powerline" ? 96 : Number(spline.data.minLength), item.product.id);
        }
        assert.equal(asset.data.catalogId, metadata.isItem ? 'foxhole.icons' : 'foxhole.structures');
        if (metadata.isItem) {
            iconCount += 1;
            const icon = item.product.components.find(component => component.ownerId === 'nixie.core' && component.componentId === 'icon');
            assert.equal(icon?.data.catalogSourceId, 'sdk.nixie.foxhole-planner__assets');
            assert.equal(icon?.data.catalogAssetId, item.product.id);
            assert.equal(item.product.components.some(component => component.componentId === 'appearance'), false);
            const plan = parseNixieExtensionRenderPlanV1(renderFoxholeSceneV2Entity({ entityId: 'provider-item', revision: 1,
                components: item.product.components.map(component => ({ ...component, definitionAvailable: true })) }));
            assert.deepEqual(plan.root.children, []);
        } else {
            assert.equal(item.product.components.some(component => component.componentId === 'production-order'), metadata.supportsProduction === true);
        }
    }
    assert.equal(iconCount, Object.values(foxholeSceneV2Assets).filter(metadata => metadata.isItem).length);
});

test('provider-created production structures expose empty authored orders without copying recipe bodies', () => {
    const result = listFoxholeSceneV2Products({ contractVersion: 1, query: 'facilityfactoryammo', offset: 0, limit: 50 });
    const factory = result.items.find(item => item.product.id === 'asset.facilityfactoryammo')!;
    assert.deepEqual(factory.product.components.find(component => component.componentId === 'production-order')?.data, { orders: [] });
    assert.equal(JSON.stringify(factory.product).includes('conversionEntries'), false);
    const rifle = listFoxholeSceneV2Products({ contractVersion: 1, query: '7.62mm', offset: 0, limit: 50 }).items
        .find(item => item.product.id === 'asset.rifleammo')!;
    assert.equal(rifle.category, 'Small Arms');
    assert.equal(rifle.product.components.some(component => component.componentId === 'production-order'), false);
});

test('published names retain code-name search aliases and production capability includes shared modifications', () => {
    const metadata = createFoxholeSceneV2AssetMetadata({
        categories: [{ id: 'facility', name: 'category-name' }],
        localizations: [{ locale: 'en', strings: { 'asset-name': 'Ammunition Factory', 'category-name': 'Facilities' } }],
        shared: { modifications: { workshop: { sprite: { width: 20, height: 20 }, conversionEntries: [{ id: 7 }] } } },
        assets: [{ id: 'factory', codeName: 'FacilityFactory', name: 'asset-name', categoryId: 'facility',
            sprite: { width: 100, height: 100 },
            modifications: [{ name: 'Upgrade', variants: { workshop: { sharedModificationId: 'workshop' } } }] }],
    }).assets.factory!;
    assert.equal(metadata.label, 'Ammunition Factory');
    assert.equal(metadata.categoryLabel, 'Facilities');
    assert.ok(metadata.keywords.includes('Facility Factory'));
    assert.equal(metadata.supportsProduction, true);
});

test('placement metadata retains authored spacing and slope from compact and expanded manifests', () => {
    const sprite = { width: 128, height: 128 };
    const { assets } = createFoxholeSceneV2AssetMetadata({ assets: [
        { id: 'facilityminewater', sprite, ranges: [{ t: 'overlap', o: 15 }] },
        { id: 'facilitycrane', sprite, ranges: [{ type: 'overlap', overlap: 10 }] },
        { id: 'facilitypipe', sprite, connector: { maxSlope: 30 } },
        { id: 'smallrailtracksplinefoundation', sprite, connector: { maxSlopeAngleDeg: 0, maxSlope: 10 } },
        { id: 'railtrackspline', sprite, connector: { maxLengthCm: 3000 }, ranges: [{ type: 'artillery', overlap: 40 }] },
    ] });

    assert.equal(assets.facilityminewater!.minDistanceToSameStructureMetres, 15);
    assert.equal(assets.facilityminewater!.ranges?.[0]?.overlap, 15);
    assert.equal(assets.facilitycrane!.minDistanceToSameStructureMetres, 10);
    assert.equal(assets.facilitypipe!.connector?.maxSlopeAngleDeg, 30);
    assert.equal(assets.smallrailtracksplinefoundation!.connector?.maxSlopeAngleDeg, 0);
    assert.equal(assets.railtrackspline!.connector?.maxSlopeAngleDeg, undefined);
    assert.equal(assets.railtrackspline!.minDistanceToSameStructureMetres, undefined);
});

test('all products with current or installable build sockets match the Studio snap query', () => {
    const settings = { 'foxhole.assets.filter.upgrades': true, 'foxhole.assets.filter.showPreviousTiers': true,
        'foxhole.assets.filter.destroyed': true, 'foxhole.assets.filter.breached': true };
    const { items } = listFoxholeSceneV2Products({ contractVersion: 1, query: '', settings, offset: 0, limit: Number.MAX_SAFE_INTEGER });
    const query = manifest.contributes.transformFinalizers.find(f => f.id === 'spline-socket-snapping')!.candidateQuery;
    const seen = new Set<string>();
    for (const { product } of items) {
        const id = String(product.components.find(component => component.componentId === 'asset')?.data.assetId);
        seen.add(id);
        const asset = foxholeSceneV2Assets[id]!;
        const variants = Object.values(asset.modifications).flatMap(slot => Object.values(slot.variants));
        // Rail couplers use their own track finalizers, independent of build sockets.
        const ports = resolveFoxholeEffectiveStructureSocketSources({ ...asset, overlayRailCouplers: [] }, variants);
        const entity = { entityId: product.id, revision: 1,
            components: product.components.map(component => ({ ...component, definitionAvailable: true })) };
        assert.equal(matchesNixieTransformFinalizerMatchV1(entity, query!.match), ports.length > 0, product.id);
    }
    assert.deepEqual(seen, new Set(Object.keys(foxholeSceneV2Assets)));
    assert.ok(items.some(item => item.product.id.startsWith('upgrade.facilityminewater.')));
});

test('upgrade filtering exposes owner-local modification products without duplicating recipe bodies', () => {
    const query = { contractVersion: 1 as const, query: 'tripod factory', offset: 0, limit: 50,
        settings: { 'foxhole.assets.filter.upgrades': true, 'foxhole.assets.filter.showPreviousTiers': true } };
    const result = parseNixieProductResultV1(listFoxholeSceneV2Products(query));
    const upgrade = result.items.find(item => item.product.id.startsWith('upgrade.facilityfactoryammo.'));
    assert.ok(upgrade);
    const selections = upgrade.product.components.find(component => component.componentId === 'modification')?.data.selections;
    assert.ok(Array.isArray(selections) && selections.some(selection => typeof selection === 'object' && selection !== null
        && 'variantId' in selection && selection.variantId === 'tripodfactory'));
    assert.equal(JSON.stringify(upgrade.product).includes('conversionEntries'), false);
    assert.equal(listFoxholeSceneV2Products({ ...query, settings: { ...query.settings, 'foxhole.assets.filter.upgrades': false } }).items
        .some(item => item.product.id.startsWith('upgrade.')), false);
});

test('3D-ready filtering includes packaged models and the procedural power line', () => {
    const query = { contractVersion: 1 as const, query: '', offset: 0, limit: 100,
        settings: { 'foxhole.assets.filter.3dReady': true, 'foxhole.assets.filter.showPreviousTiers': true,
            'foxhole.assets.filter.upgrades': true } };
    const first = parseNixieProductResultV1(listFoxholeSceneV2Products(query));
    const items = [...first.items];
    for (let offset = first.items.length; offset < first.total!; offset += query.limit) {
        const page = parseNixieProductResultV1(listFoxholeSceneV2Products({ ...query, offset }));
        assert.ok(page.items.length > 0 && page.items.length <= query.limit);
        items.push(...page.items);
    }
    assert.equal(items.length, first.total);
    assert.equal(new Set(items.map(item => item.product.id)).size, items.length);
    assert.ok(items.filter(item => item.product.id !== 'asset.powerline')
        .every(item => item.product.components.some(component => component.componentId === 'model')));
    const power = listFoxholeSceneV2Products({ ...query, query: 'power line', scope: { kind: 'category', name: 'Power' },
        settings: { ...query.settings, 'foxhole.assets.filter.faction': 'c', 'foxhole.assets.filter.tier': '3' } });
    assert.ok(power.items.find(item => item.product.id === 'asset.powerline')?.product.components
        .some(component => component.componentId === 'spline-connector'));
    assert.ok(items.some(item => item.product.id === 'asset.facilitypowerdiesel'));
    assert.equal(items.some(item => item.product.id === 'asset.crane'), Boolean(foxholeSceneV2Assets.crane?.model));
});

test('facility structural tiers do not hide standalone assets or bypass technology and lineage gates', () => {
    const assets = createFoxholeSceneV2AssetMetadata({ assets: [
        { id: 'standalone', codeName: 'Standalone', isFacility: true, tier: 3, sprite: { width: 100, height: 100 } },
        { id: 'technology', codeName: 'Technology', isFacility: true, tier: 3, techId: 'unlockfacilitytier3', sprite: { width: 100, height: 100 } },
        { id: 'base', codeName: 'Base', isFacility: true, tier: 1, upgradeStructureCodeName: 'Child', sprite: { width: 100, height: 100 } },
        { id: 'child', codeName: 'Child', isFacility: true, tier: 3, sprite: { width: 100, height: 100 } },
        { id: 'modification', codeName: 'Modification', isFacility: true, tier: 3, parentStructureId: 'base', sprite: { width: 100, height: 100 } },
    ] }).assets;
    const settings = { 'foxhole.assets.filter.tier': '1' };
    assert.equal(matchesFoxholeSceneV2ProductFilters(assets.standalone!, settings), true);
    for (const id of ['technology', 'child', 'modification']) assert.equal(matchesFoxholeSceneV2ProductFilters(assets[id]!, settings), false, id);
    assert.equal(assets.child!.downgradeStructureId, 'base');
    assert.equal(assets.modification!.parentStructureId, 'base');
    assert.equal(matchesFoxholeSceneV2ProductFilters(assets.standalone!, { ...settings, 'foxhole.assets.filter.category.facilities': false }), false);
    assert.ok(listFoxholeSceneV2Products({ contractVersion: 1, query: 'facilitytransfercrate', offset: 0, limit: 50, settings }).items
        .some(item => item.product.id === 'asset.facilitytransfercrate'));
});

test('category pages keep native tier families together and retain ranks when filtered', () => {
    const settings = { 'foxhole.assets.filter.upgrades': true, 'foxhole.assets.filter.showPreviousTiers': true };
    const page = (name: string, offset = 0, limit = 50, previous = true) => listFoxholeSceneV2Products({
        contractVersion: 1, offset, limit, query: '', scope: { kind: 'category', name },
        settings: { ...settings, 'foxhole.assets.filter.showPreviousTiers': previous },
    }).items;
    const defenses = page('Defenses');
    const ids = defenses.map(item => item.product.id);
    const start = ids.indexOf('asset.wallsplinet1');
    assert.ok(start >= 0);
    assert.deepEqual(ids.slice(start, start + 7), ['asset.wallsplinet1', 'asset.wallsplinet2', 'asset.wallsplinet3',
        'asset.gatet1', 'asset.gatet2', 'asset.gatet3', 'asset.watchtower']);
    const ranks = defenses.map(item => item.presentation!.order!);
    assert.ok(ranks.every((rank, i) => !i || rank > ranks[i - 1]!));
    assert.deepEqual(ids.flatMap((_, i) => page('Defenses', i, 1).map(item => item.product.id)), ids);
    const highest = page('Defenses', 0, 50, false);
    assert.deepEqual(highest.map(item => item.product.id), ids.filter(id => highest.some(item => item.product.id === id)));
    assert.equal(highest.find(item => item.product.id === 'asset.gatet3')?.presentation?.order, ranks[start + 5]);
    const rooms = [...page('Entrenchments'), ...page('Entrenchments', 50)].map(item => item.product.id);
    for (const family of ['trench', 'trenchconnector', 'fort', 'fortcorner', 'rifleai', 'mgai', 'atgunai']) {
        const names = [1, 2, 3].map(tier => 'asset.' + family + 't' + tier);
        const index = rooms.indexOf(names[0]!);
        assert.deepEqual(rooms.slice(index, index + 3), names);
    }
    for (const family of ['trench', 'trenchint', 'trenchconnector', 'fort', 'fortcorner', 'trenchemp']) {
        const expected = ['buildsite', 't1', 't2', 't3'].map(suffix => 'asset.' + family + suffix);
        const index = rooms.indexOf(expected[0]!);
        assert.ok(index >= 0, family);
        assert.deepEqual(rooms.slice(index, index + 4), expected);
    }
    const harvesters = page('Harvesters');
    assert.ok(harvesters.some(item => item.product.id.startsWith('upgrade.')));
    let parent = '';
    for (const { product } of harvesters) {
        if (product.id.startsWith('asset.')) parent = product.id.slice(6);
        else assert.ok(product.id.startsWith('upgrade.' + parent + '.'));
    }
});

test('each tier lists breached then destroyed before the next tier or upgrades', () => {
    const page = (name: string, breached = true, destroyed = true) => listFoxholeSceneV2Products({
        contractVersion: 1, query: '', offset: 0, limit: 100, scope: { kind: 'category', name },
        settings: { 'foxhole.assets.filter.showPreviousTiers': true, 'foxhole.assets.filter.upgrades': true,
            'foxhole.assets.filter.destroyed': destroyed, 'foxhole.assets.filter.breached': breached },
    }).items.map(item => item.product.id);
    const ids = page('Entrenchments');
    const start = ids.indexOf('asset.trenchconnectorbuildsite');
    assert.deepEqual(ids.slice(start, start + 7), ['asset.trenchconnectorbuildsite', ...[1, 2, 3].flatMap(tier =>
        ['asset.trenchconnectort' + tier, 'asset.trenchconnectordestroyedt' + tier])]);
    for (const [breached, destroyed] of [[true, true], [false, true], [true, false], [false, false]] as const) {
        const rooms = page('Entrenchments', breached, destroyed);
        const first = rooms.indexOf('asset.rifleait1');
        const expected = [1, 2, 3].flatMap(tier => {
            const base = 'asset.rifleait' + tier;
            return [base, ...(breached ? [base + 'breached'] : []), ...(destroyed ? [base + 'destroyed'] : [])];
        });
        assert.deepEqual(rooms.slice(first, first + expected.length), expected);
    }
    const harvesters = page('Harvesters');
    const mine = harvesters.indexOf('asset.facilitymineresource1');
    assert.equal(harvesters[mine + 1], 'asset.facilitymineresource1destroyed');
});

test('Explorer follows legacy menu groups and pairs variants across categories', () => {
    const page = (name: string) => listFoxholeSceneV2Products({
        contractVersion: 1, query: '', offset: 0, limit: 100, scope: { kind: 'category', name },
        settings: { 'foxhole.assets.filter.showPreviousTiers': true, 'foxhole.assets.filter.category.world': true },
    }).items.map(item => item.product.id.slice('asset.'.length));
    const together = (category: string, ...expected: string[]) => {
        const ids = page(category);
        const start = ids.indexOf(expected[0]!);
        assert.ok(start >= 0, category);
        assert.deepEqual(ids.slice(start, start + expected.length), expected, category);
    };
    together('Locomotives', 'smalltrainengine', 'smalltrainresource', 'smalltrainmaterial', 'smalltrainliquid',
        'smalltrainshipping', 'trainengine', 'traincoal', 'trainflatbed', 'traininfantry', 'traincombatcarc', 'traincombatcarw');
    together('Shippables', 'materialplatform', 'resourcecontainer', 'shippingcontainer', 'liquidcontainer');
    together('Vehicles', 'bicycle', 'motorcyclec', 'motorcyclew');
    together('Aquatic', 'barge', 'freighter', 'freighterlight');
    together('Tanks', 'mediumtankc', 'mediumtankw', 'mediumtank2c', 'mediumtank2w');
    together('Fortifications', 'relicbase1', 'relicbase2', 'relicbase3', 'townbase1', 'townbase2', 'townbase3');
    together('Small Arms', 'riflec', 'riflew', 'rifleammo');
    together('Supplies', 'facilitymaterials9', 'facilitymaterials10', 'facilitymaterials11', 'facilitymaterials12');
    together('Deployables', 'mgtc', 'deployedmgtc', 'mgtw', 'deployedmgtw');
    together('Deployables', 'isgtc', 'deployedisg');
    together('Harvesters', 'facilitymineoil', 'facilitymineresource1', 'facilitymineresource2', 'facilitymineresource4', 'facilitymineresource3');
});
