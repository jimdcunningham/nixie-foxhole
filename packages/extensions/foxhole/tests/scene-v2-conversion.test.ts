import assert from 'node:assert/strict';
import test from 'node:test';
import { registerFoxholeSceneV2HostPolicy } from '../app/utils/scene-v2-host-policy.ts';
import { prepareNixieSceneV1Import, prepareNixieSceneV2Snapshots } from '../../../nixie/app/utils/nixie-scene-v2-create-snapshots.ts';
import { registerNixieSceneV1NodeConverter } from '../../../nixie/app/utils/nixie-scene-v2-converter-registry.ts';
import { hydrateNixieSceneV2Capabilities } from '../../../nixie/desktop-extensions/scene-v2-capabilities.ts';
import { convertNixieSceneV1ToV2 } from '../../../nixie/desktop-extensions/scene-v2-conversion.ts';
import { convertFoxholePlanNodeToV2, convertFoxholeSceneV1NodeToV2 } from '../app/plugins/foxhole/nixie/scene-v2-conversion.ts';
import { mapLegacyPlanIconEntity } from '../app/plugins/foxhole/legacy/plan-icon-mapper.ts';
import { createFoxholeCatalogEntities } from '../../../../extensions/foxhole-planner/build/catalog-entities.ts';
import { loadPlannerCatalog } from '../../../../extensions/foxhole-planner/build/prepare-catalog-input.mjs';
import { createFoxholeSplineConnectorSnapshot } from '../app/plugins/foxhole/nixie/spline-connector-snapshot.ts';
import { readFileSync } from 'node:fs';
import { parseNixieExtensionManifestV1 } from '@nixiejs/extension-sdk';
import { getFoxholeManifest } from '../app/plugins/foxhole/nixie/manifest.ts';
import { isFoxholeBuildSiteKey } from '../app/plugins/foxhole/nixie/hold-profile.ts';
import { readNixieSceneV2EditableSpline } from '../../../nixie/desktop-extensions/scene-v2-spline-editing.ts';
import { LegacyPlanImporter } from '../app/plugins/foxhole/legacy/plan-importer.ts';
import { buildFoxholeItemCatalog, buildFoxholeStructureCatalog } from '../app/plugins/foxhole/nixie/catalog.ts';
import { catalog } from '../../../../extensions/foxhole-planner/build/catalog-node.ts';

registerFoxholeSceneV2HostPolicy();
const manifest = parseNixieExtensionManifestV1(JSON.parse(readFileSync(new URL('../../../../extensions/foxhole-planner/nixie.extension.json', import.meta.url), 'utf8')));

test('direct plan conversion matches the pinned catalog for structures, splines and styled plan icons', async () => {
    const assets = getFoxholeManifest('/foxhole/assets/');
    const declarations = createFoxholeCatalogEntities((await loadPlannerCatalog()).catalog);
    const catalog = [{ ownerId: manifest.id, contribution: { ...manifest.contributes.components!,
        catalogEntitySource: 'foxhole.catalog', catalogEntities: declarations } }];
    const roots: unknown[] = assets.assets.map(asset => ({
        id: `structure-${asset.id}`, type: 'foxholeAsset', state: { foxholeKey: asset.id, x: 12, y: -5 }, children: [],
    }));
    for (const structure of assets.assets.filter(asset => asset.connector)) {
        roots.push(createFoxholeSplineConnectorSnapshot({ id: `spline-${structure.id}`, structure,
            foxholeKey: structure.id, start: { x: 7, y: 15, rotation: 1 }, end: { x: 176, y: -2, rotation: 2 }, curveT: 0.4 }));
    }
    roots.push(createFoxholeSplineConnectorSnapshot({ id: 'missing', foxholeKey: 'missing-connector' }));
    const items = buildFoxholeItemCatalog(assets);
    const structures = buildFoxholeStructureCatalog(assets);
    for (const [index, source] of [items, structures].entries()) {
        const key = Object.keys(source.assetByKey).find(id => source.assetByKey[id]?.iconUrl);
        const { snapshot } = mapLegacyPlanIconEntity({ id: index, type: 'icon', key,
            ...(index && { width: 87, height: 96, shapeStyle: { label: true, lineWidth: 5 } }) }, items, structures);
        assert.ok(snapshot);
        roots.push(snapshot);
    }
    const expected = convertNixieSceneV1ToV2(roots, { transformVersion: 2, catalog, nodeConverters: [convertFoxholeSceneV1NodeToV2] });
    const actual = convertNixieSceneV1ToV2(roots, { transformVersion: 2, nodeConverters: [convertFoxholePlanNodeToV2] });
    assert.deepEqual(actual.report, expected.report);
    assert.equal(actual.content.entities.length, roots.length);
    const cargoAssets = new Set(declarations.filter(definition => definition.components.some(component => component.componentId === 'cargo'))
        .map(definition => definition.assetId));
    assert.ok(cargoAssets.size > 0 && cargoAssets.size < assets.assets.length);
    for (const [index, entity] of actual.content.entities.entries()) {
        const migrated = expected.content.entities[index]!;
        const asset = assets.assets[index]; // The remaining roots are splines and icons.
        if (asset) {
            assert.equal(entity.components.some(component => component.componentId === 'cargo'), cargoAssets.has(asset.id), asset.id);
        }
        if (asset && !cargoAssets.has(asset.id)) {
            assert.deepEqual(migrated.components.find(component => component.componentId === 'cargo')?.data, { items: [] }, asset.id);
            assert.deepEqual(entity, { ...migrated, components: migrated.components.filter(component => component.componentId !== 'cargo') }, asset.id);
        } else {
            assert.deepEqual(entity, migrated, entity.entityId);
        }
    }
    const components = actual.content.entities.flatMap(entity => entity.components);
    assert.equal(components.filter(component => component.componentId === 'icon').length, 2);
    const icons = new Set(declarations.filter(definition => definition.icon).map(definition => definition.assetId));
    const models = components.filter(component => component.componentId === 'model');
    assert.ok(models.length > 0);
    assert.ok(models.every(model => icons.has(String(model.data.resourceId).slice('foxhole.model.'.length))));
    const splines = components.filter(component => component.componentId === 'spline-connector');
    assert.ok(splines.some(component => !Object.hasOwn(component.data, 'foxholeKey')));
    assert.ok(splines.some(component => component.data.foxholeKey === 'missing-connector' && 'minLength' in component.data));
});

test('new plans keep marked cargo without a hold and the power-only production toggle', () => {
    const assets = getFoxholeManifest('/foxhole/assets/').assets;
    const noHold = assets.find(asset => !asset.isItem && !asset.holdProfile && !asset.stockpiles?.length
        && !asset.connector && !isFoxholeBuildSiteKey(asset.id));
    assert.ok(noHold);
    const roots = [
        { id: 'legacy-cargo', type: 'foxholeAsset', state: { foxholeKey: noHold.id, markedItemCodenames: ['Diesel'] }, children: [] },
        { id: 'power', type: 'foxholeAsset', state: { foxholeKey: 'facilitycrane' }, children: [] },
        { id: 'disabled', type: 'foxholeAsset', state: { foxholeKey: 'facilitycrane', disableProduction: true }, children: [] },
    ];
    const { content } = convertNixieSceneV1ToV2(roots, { nodeConverters: [convertFoxholePlanNodeToV2] });
    const [cargo, power, disabled] = content.entities;
    assert.deepEqual(cargo!.components.find(component => component.componentId === 'cargo')?.data, { items: ['Diesel'] });
    assert.deepEqual(power!.components.find(component => component.componentId === 'production-order')?.data, { orders: [] });
    assert.deepEqual(disabled!.components.find(component => component.componentId === 'production-order')?.data, { orders: [], disabled: true });
});

test('new plans omit only the legacy base upgrade warning and keep unrelated conversion issues', () => {
    const node = attachmentTarget();
    const roots = [{ ...node, state: { ...node.state, baseUpgrades: ['legacy-upgrade'],
        maintenanceFilters: { categories: ['defenses'] }, socketAttachments: [] } }];
    const previous = convertNixieSceneV1ToV2(roots, { nodeConverters: [convertFoxholeSceneV1NodeToV2] });
    const next = convertNixieSceneV1ToV2(roots, { nodeConverters: [convertFoxholePlanNodeToV2] });
    assert.ok(previous.report.issues.some(issue => issue.message.includes('legacy base upgrades')));
    assert.ok(next.report.issues.some(issue => issue.message.includes('maintenance filters')));
    assert.ok(next.report.issues.some(issue => issue.message.includes('socket attachments')));
    assert.deepEqual(next.report.issues, previous.report.issues.filter(issue => !issue.message.includes('legacy base upgrades')));
});

test('production opt-outs survive import and conversion only for assets with production or power', async () => {
    const manifest = getFoxholeManifest('/foxhole/assets/');
    const importer = new LegacyPlanImporter({
        structureCatalog: buildFoxholeStructureCatalog(manifest),
        itemCatalog: buildFoxholeItemCatalog(manifest),
    });
    const cases = [
        { key: 'motorboat', keepFlag: false },
        { key: 'trencht1', keepFlag: false },
        { key: 'fortt3', keepFlag: false },
        { key: 'ammunition_factory', keepFlag: true },
        { key: 'bms_foreman_stacker', keepFlag: true },
    ];
    const { boardSnapshots } = await importer.importSave({
        version: '1.0.5',
        entities: cases.map(({ key }, i) => ({
            id: i + 1, key, x: i * 2000, y: 0, rotation: 0, layer: 0, disableProduction: true,
        })),
    });
    for (const [i, { key, keepFlag }] of cases.entries()) {
        const node = boardSnapshots.find(node => node.id === `legacy-${i + 1}`);
        assert.ok(node, key);
        assert.equal(node.state.disableProduction, keepFlag ? true : undefined, key);

        // A previously imported V1 asset may still carry the stale flag.
        const result = convertNixieSceneV1ToV2([{
            ...node,
            state: { ...node.state, disableProduction: true,
                ...(key === 'fortt3' ? { productionOrders: [{ recipeId: 'stale-order' }] } : {}) },
        }], { nodeConverters: [convertFoxholeSceneV1NodeToV2] });
        const imported = result.content.entities[0]!;
        assert.ok(capabilityIds(imported).includes('capability-move'), key);
        assert.ok(capabilityIds(imported).includes('capability-rotate'), key);
        const order = imported.components.find(component => component.componentId === 'production-order');
        assert.equal(Boolean(order), keepFlag, key);
        assert.equal(order?.data.disabled, keepFlag ? true : undefined, key);
    }
});

test('authored Wall Tier 1 remains insertable with the implemented spline handles and finalizer', () => {
    const structure = getFoxholeManifest('/foxhole/assets/').assets.find(asset => asset.id === 'wallsplinet1')!;
    const snapshot = createFoxholeSplineConnectorSnapshot({ id: 'wall', foxholeKey: structure.id, structure,
        start: { x: 0, y: 0, rotation: 0 }, end: { x: 160, y: 0, rotation: 0 } });
    const original = structuredClone(snapshot);
    const converted = convertNixieSceneV1ToV2([snapshot], { nodeConverters: [convertFoxholeSceneV1NodeToV2] });
    assert.equal(converted.report.preservedOnlyNodeCount, 0);
    assert.deepEqual(converted.report.issues.filter(issue => issue.code !== 'unmapped-state'), []);
    const entity = converted.content.entities[0]!;
    const definitions = new Map(manifest.contributes.components!.components.map(component => [manifest.id + '\0' + component.id, component]));
    const spline = readNixieSceneV2EditableSpline({ ...entity,
        components: entity.components.map(component => ({ ...component, definitionAvailable: true })) }, definitions);
    assert.ok(capabilityIds(entity).includes('capability-geometry-reshape'));
    const older = { ...entity, components: entity.components.flatMap(component => {
        if (component.componentId === 'capability-geometry-reshape') return [];
        return [component.componentId === 'capability-model' ? { ...component, data: {} } : component];
    }) };
    const reopened = hydrateNixieSceneV2Capabilities({ ...converted.content, entities: [older] }).entities[0]!;
    assert.ok(capabilityIds(reopened).includes('capability-geometry-reshape'));
    assert.equal(spline?.componentId, 'spline-connector');
    assert.equal(entity.components.find(component => component.componentId === 'spline-connector')?.data.foxholeKey, 'wallsplinet1');
    assert.deepEqual(snapshot, original);
});

test('old defense splines gain their published endpoint names during conversion', () => {
    for (const id of ['barbedwirespline', 'sandbaghalfspline', 'sandbagfullspline', 'waterwallsplinet1']) {
        const converted = convertNixieSceneV1ToV2([{ id, type: 'foxholeSplineConnector', state: {
            foxholeKey: id, start: { x: 0, y: 0, rotation: 0 }, end: { x: 160, y: 0, rotation: 0 },
        }, children: [] }], { nodeConverters: [convertFoxholeSceneV1NodeToV2] });
        const spline = converted.content.entities[0]!.components.find(component => component.componentId === 'spline-connector');
        assert.equal(spline?.data.startSocketName, 'BackSocket', id);
        assert.equal(spline?.data.endSocketName, 'FrontSocket', id);
    }
});

test('spline conversion ignores redundant endpoints and defaults while reporting unsupported state', () => {
    const state = {
        foxholeKey: 'barbedwirespline',
        start: { x: 10, y: 20, rotation: 0 }, end: { x: 160, y: 20, rotation: 1 },
        startX: 0, startY: 0, startRotation: 0, endX: 96, endY: 0, endRotation: 0,
        destroyed: false, packaged: false, anchorX: 0.5, anchorY: 0.5, faction: null, colorHex: null,
        markedItemCodenames: [], productionOrders: [],
    };
    const convert = (overrides = {}) => convertNixieSceneV1ToV2([{
        id: 'wire', type: 'foxholeSplineConnector', state: { ...state, ...overrides }, children: [],
    }], { nodeConverters: [convertFoxholeSceneV1NodeToV2] });
    assert.deepEqual(convert().report.issues, []);
    const result = convert({ destroyed: true, endX: 200 });
    assert.deepEqual(result.report.issues.map(issue => [issue.code, issue.message]), [[
        'unmapped-state', 'Retained 1 unmapped state field in legacy source data: destroyed.',
    ]]);
    const components = result.content.entities[0]!.components;
    assert.equal(components.find(component => component.componentId === 'spline-connector')?.data.endX, 160);
    assert.equal(JSON.parse(String(components.find(component => component.componentId === 'legacy-source')?.data.snapshotJson)).state.endX, 200);
});

function capabilityIds(entity: { components: Array<{ ownerId: string; componentId: string; }>; }): string[] {
    return entity.components
        .filter(component => (
            component.ownerId === 'nixie.core'
            && component.componentId.startsWith('capability-')
            && component.componentId !== 'capability-model'
        ))
        .map(component => component.componentId);
}

function attachmentTarget() {
    return {
        id: 'factory-1',
        type: 'foxholeAsset',
        key: 'Ammo Factory',
        state: {
            foxholeKey: 'facilityfactoryammo',
            x: 0,
            y: 0,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
            visible: true,
        },
        children: [],
    };
}

test('spline conversion preserves the disabled arc constraint sentinel without a validation issue', () => {
    const converted = convertNixieSceneV1ToV2([{ id: 'pipe', type: 'foxholeSplineConnector', state: {
        foxholeKey: 'facilitypipeoverhead', maxArcAngleDeg: -1,
        start: { x: 0, y: 0, rotation: 0 }, end: { x: 200, y: 0, rotation: 0 },
    }, children: [] }], { nodeConverters: [convertFoxholeSceneV1NodeToV2] });
    assert.equal(converted.report.issues.some(issue => issue.message.includes('maxArcAngleDeg')), false);
    const splineComponent = converted.content.entities[0]!.components.find(component => component.componentId === 'spline-connector')!;
    assert.equal(splineComponent.data.maxArcAngleDeg, undefined);
    const preserved = converted.content.entities[0]!.components.find(component => component.componentId === 'legacy-source')!.data.snapshotJson;
    assert.equal(JSON.parse(String(preserved)).state.maxArcAngleDeg, -1);
});

test('Foxhole Ammo Factory converts to renderable Scene V2 components', () => {
    const result = convertNixieSceneV1ToV2([{
        id: 'factory-1',
        type: 'foxholeAsset',
        key: 'Ammo Factory',
        state: {
            foxholeKey: 'facilityfactoryammo',
            x: 100,
            y: 200,
            rotation: 0.25,
            scaleX: 1,
            scaleY: 1,
            visible: true,
            locked: false,
            anchorX: 0.5,
            anchorY: 0.5,
            modificationVariantIds: { upgrade: 'shell' },
            productionOrders: [{ recipeId: '120mm', parent: false, cycles: 2, label: 'Shells' }],
        },
        children: [],
    }], { nodeConverters: [convertFoxholeSceneV1NodeToV2] });

    assert.equal(result.report.supportedNodeCount, 1);
    assert.equal(result.report.preservedOnlyNodeCount, 0);
    assert.equal(result.report.visualParity, false);
    assert.ok(result.report.issues.some(issue => issue.message.includes('modification visuals')));
    const entity = result.content.entities[0]!;
    assert.deepEqual(entity.components.find(component => component.componentId === 'asset')?.data, {
        catalogId: 'foxhole.structures',
        assetId: 'facilityfactoryammo',
    });
    assert.deepEqual(entity.components.find(component => component.componentId === 'modification')?.data, {
        selections: [{ slotId: 'upgrade', variantId: 'shell' }],
    });
    assert.deepEqual(entity.components.find(component => component.componentId === 'production-order')?.data, {
        orders: [{ id: 'v1-1.order.1', recipeId: '120mm', cycles: 2, label: 'Shells' }],
    });
    assert.deepEqual(entity.components.find(component => component.componentId === 'socket-attachments')?.data, {
        attachments: [],
    });
    assert.deepEqual(capabilityIds(entity), ['capability-move', 'capability-rotate']);
});

test('Foxhole production orders preserve parent and unlimited-cycle semantics', () => {
    const result = convertNixieSceneV1ToV2([{
        id: 'factory-parent-order',
        type: 'foxholeAsset',
        key: 'Ammo Factory',
        state: {
            foxholeKey: 'facilityfactoryammo',
            x: 0,
            y: 0,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
            visible: true,
            productionOrders: [{
                recipeId: 'structure:facilityfactoryammo:recipe:0',
                parent: true,
                cycles: null,
            }],
        },
        children: [],
    }], { nodeConverters: [convertFoxholeSceneV1NodeToV2] });

    assert.equal(result.report.visualParity, true);
    assert.deepEqual(result.content.entities[0]?.components.find(component => (
        component.componentId === 'production-order'
    ))?.data, {
        orders: [{
            id: 'v1-1.order.1',
            recipeId: 'structure:facilityfactoryammo:recipe:0',
            parent: true,
        }],
    });
    assert.ok(!result.report.issues.some(issue => issue.message.includes('parent recipe')));
    assert.ok(!result.report.issues.some(issue => issue.message.includes('unlimited cycles')));
});

function artilleryBunkbedSnapshot(tier: 1 | 2 | 3) {
    return {
        id: `artillery-${tier}`,
        type: 'foxholeAsset',
        key: 'Artillery Garrison',
        state: {
            foxholeKey: `artilleryait${tier}`,
            x: 0,
            y: 0,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
            visible: true,
            modificationVariantIds: { BackInfraModSlot: 'bunkbed' },
        },
        children: [],
    };
}

// Native infrastructure starts at T2; T3 reuses the published T2 bunk visual.
for (const tier of [2, 3] as const) {
    test(`published Tier ${tier} bunkbed selections retain visual parity in Scene V2`, () => {
        const source = artilleryBunkbedSnapshot(tier);
        const structure = getFoxholeManifest('/foxhole/assets/').assets.find(asset => asset.id === source.state.foxholeKey)!;
        assert.ok(structure.modificationSlots.find(slot => slot.name === 'BackInfraModSlot')?.variants.bunkbed);

        const result = convertNixieSceneV1ToV2([source], { nodeConverters: [convertFoxholeSceneV1NodeToV2] });

        assert.equal(result.report.visualParity, true);
        assert.deepEqual(result.report.issues, []);
        assert.deepEqual(result.content.entities[0]?.components.find(component => component.componentId === 'modification')?.data, {
            selections: [{ slotId: 'BackInfraModSlot', variantId: 'bunkbed' }],
        });
    });
}

test('Tier 1 bunkbed conversion reports unavailable infrastructure and preserves the saved selection', () => {
    const source = artilleryBunkbedSnapshot(1);
    const before = structuredClone(source);
    const structure = getFoxholeManifest('/foxhole/assets/').assets.find(asset => asset.id === source.state.foxholeKey)!;
    assert.equal(structure.modificationSlots.some(slot => slot.name === 'BackInfraModSlot'), false);

    const result = convertNixieSceneV1ToV2([source], { nodeConverters: [convertFoxholeSceneV1NodeToV2] });

    assert.equal(result.report.supportedNodeCount, 1);
    assert.equal(result.report.dataPreserved, true);
    assert.equal(result.report.visualParity, false);
    assert.ok(result.report.issues.some(issue => issue.code === 'unsupported-state'
        && issue.message.includes('BackInfraModSlot/bunkbed')));
    const preserved = result.content.entities[0]?.components.find(component => component.componentId === 'legacy-source')?.data.snapshotJson;
    assert.equal(typeof preserved, 'string');
    assert.deepEqual(JSON.parse(String(preserved)).state, source.state);
    assert.deepEqual(source, before, 'conversion must not rewrite the original Tier 1 scene node');
});

test('Foxhole icon conversion composes a manifest-owned texture with the Nixie icon frame', () => {
    const result = convertNixieSceneV1ToV2([{
        id: 'factory-icon-1',
        type: 'nixieIcon',
        key: 'Ammo Factory',
        state: {
            x: 10,
            y: 20,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
            visible: true,
            textureUrl: '/foxhole/assets/types/structures/facilityfactoryammo/facilityfactoryammo.icon.default.webp?v=1',
            label: 'Ammo Factory',
            frameWidth: 96,
            frameHeight: 96,
            padding: 14,
            backgroundColor: 0x0B0B0B,
            borderColor: 0x14B4EE,
            borderWidth: 3,
            iconTint: 0xFFFFFF,
            labelPosition: 'bottom',
            showFrame: true,
        },
        children: [],
    }], { nodeConverters: [convertFoxholeSceneV1NodeToV2] });

    assert.equal(result.report.visualParity, true);
    assert.ok(!result.report.issues.some(issue => issue.message.includes('arbitrary URL texture')));
    const entity = result.content.entities[0]!;
    assert.equal(entity.components.find(component => component.componentId === 'icon')?.ownerId, 'nixie.core');
    assert.deepEqual(entity.components.find(component => component.componentId === 'asset')?.data, {
        catalogId: 'foxhole.icons',
        assetId: 'facilityfactoryammo',
    });
});

test('published Foxhole assets and icons convert through the manifest-wide renderer', () => {
    const result = convertNixieSceneV1ToV2([{
        id: 'container-1',
        type: 'foxholeAsset',
        key: 'Shipping Container',
        state: {
            foxholeKey: 'shippingcontainer',
            x: 0,
            y: 0,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
            visible: true,
        },
        children: [],
    }, {
        id: 'container-icon-1',
        type: 'nixieIcon',
        key: 'Shipping Container',
        state: {
            x: 100,
            y: 0,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
            visible: true,
            textureUrl: '/foxhole/assets/types/structures/shippingcontainer/shippingcontainer.icon.default.webp?cache=1',
        },
        children: [],
    }], { nodeConverters: [convertFoxholeSceneV1NodeToV2] });

    assert.equal(result.report.supportedNodeCount, 2);
    assert.equal(result.report.visualParity, true);
    assert.equal(result.content.entities[0]?.components.find(component => component.componentId === 'asset')?.data.assetId, 'shippingcontainer');
    assert.deepEqual(result.content.entities[1]?.components.find(component => component.componentId === 'asset')?.data, {
        catalogId: 'foxhole.icons',
        assetId: 'shippingcontainer',
    });
});

test('Foxhole conversion reports unimplemented visuals while preserving their source state', () => {
    const result = convertNixieSceneV1ToV2([{
        id: 'bunker-1',
        type: 'foxholeAsset',
        state: {
            foxholeKey: 'shippingcontainer',
            x: 0,
            y: 0,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
            visible: true,
            destroyed: true,
        },
        children: [],
    }], { nodeConverters: [convertFoxholeSceneV1NodeToV2] });

    assert.equal(result.report.supportedNodeCount, 1);
    assert.equal(result.report.preservedOnlyNodeCount, 0);
    assert.equal(result.report.dataPreserved, true);
    assert.equal(result.report.visualParity, false);
    assert.ok(result.report.issues.some(issue => issue.message.includes('destroyed appearance')));
    assert.ok(!result.report.issues.some(issue => issue.message.includes('no Scene V2 product renderer')));
    assert.ok(result.content.entities[0]?.components.some(component => component.componentId === 'legacy-source'));
});

test('Foxhole conversion maps supported appearance state into editable Scene V2 components', () => {
    const node = (id: string, foxholeKey: string, appearance: Record<string, unknown>) => ({
        id,
        type: 'foxholeAsset',
        state: {
            foxholeKey,
            x: 0,
            y: 0,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
            visible: true,
            ...appearance,
        },
        children: [],
    });
    const result = convertNixieSceneV1ToV2([
        node('faction-1', 'engineeringcenter', { faction: 'w' }),
        node('color-1', 'liquidcontainer', { colorHex: '#FD9D06' }),
        node('destroyed-1', 'observationbunkert1', { destroyed: true }),
        node('packaged-1', 'motorcycleoffensivec', { packaged: true }),
        node('blueprint-1', 'observationbunkert1', {
            blueprint: true,
            tint: 0xDDEEFF,
            brightness: 1.5,
            anchorX: 0.25,
            anchorY: 0.75,
        }),
    ], { nodeConverters: [convertFoxholeSceneV1NodeToV2] });

    assert.equal(result.report.supportedNodeCount, 5);
    assert.equal(result.report.visualParity, true);
    assert.deepEqual(result.content.entities.map(entity => (
        entity.components.find(component => component.componentId === 'appearance')?.data
    )), [
        { faction: 'w' },
        { colorHex: 'fd9d06' },
        { destroyed: true },
        { packaged: true },
        { blueprint: true, tint: 0xDDEEFF, brightness: 1.5, anchorX: 0.25, anchorY: 0.75 },
    ]);
    assert.equal(result.report.issues.length, 0);
    assert.ok(result.content.entities.every(entity => (
        entity.components.some(component => component.componentId === 'legacy-source')
    )), 'the duplicate keeps its non-destructive V1 recovery snapshot');
});

test('Foxhole conversion maps marked cargo into a bounded editable component', () => {
    const result = convertNixieSceneV1ToV2([{
        id: 'cargo-1',
        type: 'foxholeAsset',
        state: {
            foxholeKey: 'artilleryait1',
            x: 0,
            y: 0,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
            visible: true,
            markedItemCodenames: ['Diesel', 'Petrol', 'Diesel'],
        },
        children: [],
    }], { nodeConverters: [convertFoxholeSceneV1NodeToV2] });

    assert.equal(result.report.visualParity, true);
    assert.deepEqual(
        result.content.entities[0]?.components.find(component => component.componentId === 'cargo')?.data,
        { items: ['Diesel', 'Petrol'] },
    );
    assert.ok(!result.report.issues.some(issue => issue.message.includes('marked cargo')));
});

test('Foxhole conversion drops stale cargo selections on build sites', () => {
    const result = convertNixieSceneV1ToV2([{
        id: 'buildsite-cargo',
        type: 'foxholeAsset',
        state: {
            foxholeKey: 'fortbuildsite',
            x: 0,
            y: 0,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
            visible: true,
            markedItemCodenames: ['Diesel'],
        },
        children: [],
    }], { nodeConverters: [convertFoxholeSceneV1NodeToV2] });

    assert.deepEqual(
        result.content.entities[0]?.components.find(component => component.componentId === 'cargo')?.data,
        { items: [] },
    );
});

test('Foxhole conversion keeps unknown cargo in legacy source and reports the parity gap', () => {
    const result = convertNixieSceneV1ToV2([{
        id: 'cargo-unknown',
        type: 'foxholeAsset',
        state: {
            foxholeKey: 'artilleryait1',
            x: 0,
            y: 0,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
            visible: true,
            markedItemCodenames: ['NotARealFoxholeItem'],
        },
        children: [],
    }], { nodeConverters: [convertFoxholeSceneV1NodeToV2] });

    assert.equal(result.report.visualParity, false);
    assert.ok(result.report.issues.some(issue => issue.message.includes('has no published Scene V2 icon')));
    assert.deepEqual(
        result.content.entities[0]?.components.find(component => component.componentId === 'cargo')?.data,
        { items: [] },
    );
    assert.ok(result.content.entities[0]?.components.some(component => component.componentId === 'legacy-source'));
});

test('Foxhole tactical lines convert to editable renderer data without losing their style', () => {
    const result = convertNixieSceneV1ToV2([{
        id: 'line-1',
        type: 'foxholeTacticalLine',
        key: 'Advance Route',
        state: {
            x: 10,
            y: 20,
            rotation: 0.4,
            scaleX: 1,
            scaleY: 1,
            visible: true,
            locked: false,
            id: 'advance',
            label: 'Advance',
            description: 'Offensive movement line.',
            points: [0, 0, 80, 20, 160, 0],
            scaleWithZoom: true,
            curveMode: 'smooth',
            strokeColor: 0x5BCB77,
            strokeWidth: 8,
            strokeAlpha: 1,
            strokeStyle: 'solid',
            strokeDashLength: 20,
            strokeDashGap: 12,
            startCap: 'none',
            endCap: 'arrow',
            decoratorMode: 'triangle',
            decoratorSide: 'left',
            decoratorSize: 14,
            decoratorSpacing: 26,
            decoratorFill: true,
            decoratorColor: 0xDDF7D5,
            decoratorAlpha: 1,
            presetId: 'advance',
        },
        children: [],
    }], { nodeConverters: [convertFoxholeSceneV1NodeToV2] });

    assert.equal(result.report.supportedNodeCount, 1);
    assert.equal(result.report.visualParity, true);
    const line = result.content.entities[0]?.components.find(component => component.componentId === 'tactical-line');
    assert.deepEqual(line?.data.points, [0, 0, 80, 20, 160, 0]);
    assert.equal(line?.data.curveMode, 'smooth');
    assert.equal(line?.data.endCap, 'arrow');
    assert.equal(line?.data.decoratorMode, 'triangle');
    assert.deepEqual(capabilityIds(result.content.entities[0]!), [
        'capability-move',
        'capability-rotate',
        'capability-geometry-resize',
        'capability-geometry-reshape',
    ]);
});

test('Foxhole connectors remap live attachments to Scene V2 entity IDs', () => {
    const result = convertNixieSceneV1ToV2([attachmentTarget(), {
        id: 'connector-1',
        type: 'foxholeConnector',
        key: 'Power Line',
        state: {
            foxholeKey: 'powerline',
            x: -40,
            y: 20,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
            visible: true,
            alpha: 0.6,
            points: [0, 0, 80, 20, 160, 0],
            startSocketName: 'PowerStart',
            endSocketName: 'PowerEnd',
            startAttachment: { nodeId: 'factory-1', socketName: 'Power' },
        },
        children: [],
    }], { nodeConverters: [convertFoxholeSceneV1NodeToV2] });

    assert.equal(result.report.supportedNodeCount, 2);
    assert.ok(!result.report.issues.some(issue => issue.message.includes('attached socket')));
    const connector = result.content.entities[1]?.components.find(component => component.componentId === 'connector');
    assert.deepEqual(connector?.data, {
        foxholeKey: 'powerline',
        points: [0, 0, 80, 20, 160, 0],
        startSocketName: 'PowerStart',
        endSocketName: 'PowerEnd',
        startAttachment: { nodeId: 'v1-1', socketName: 'Power' },
    });
    assert.deepEqual(result.content.entities[1]?.components.find(component => component.componentId === 'visibility')?.data, {
        visible: true,
        alpha: 0.6,
    });
    assert.deepEqual(capabilityIds(result.content.entities[1]!), [
        'capability-move',
        'capability-rotate',
        'capability-geometry-resize',
        'capability-geometry-reshape',
    ]);
});

test('Foxhole spline connectors preserve live attachments without blocking insertion', () => {
    const result = convertNixieSceneV1ToV2([attachmentTarget(), {
        id: 'spline-connector-1',
        type: 'foxholeSplineConnector',
        key: 'Facility Pipe',
        state: {
            foxholeKey: 'facilitypipe',
            x: 40,
            y: -20,
            rotation: 0.15,
            scaleX: 1,
            scaleY: 1,
            visible: true,
            alpha: 0.7,
            locked: false,
            start: { x: 0, y: 0, rotation: 0, handleLength: 72 },
            end: { x: 180, y: 60, rotation: Math.PI, handleLength: 64 },
            minLength: 48,
            maxLength: 100_000,
            minRadius: 24,
            maxRadius: 48,
            maxBuffer: 90,
            curveT: 0.6,
            maxTargetAngleDeg: 120,
            maxArcAngleDeg: 180,
            startSocketName: 'PipeStart',
            endSocketName: 'PipeEnd',
            startAttachment: { nodeId: 'factory-1', socketName: 'Pipe' },
            socketAttachments: { PipeStart: { nodeId: 'factory-1', socketName: 'PipeEnd' } },
            modificationVariantIds: { pipeStyle: 'reinforced' },
            blueprint: true,
            disableProduction: true,
            tint: 0x55CCEE,
            brightness: 0.8,
        },
        children: [],
    }], { nodeConverters: [convertFoxholeSceneV1NodeToV2] });

    assert.equal(result.report.supportedNodeCount, 2);
    assert.equal(result.report.visualParity, true);
    assert.ok(!result.report.issues.some(issue => issue.message.includes('spline endpoint socket-snapping')));
    assert.ok(!result.report.issues.some(issue => issue.message.includes('attached socket')));
    assert.deepEqual(result.report.issues, []);
    const connector = result.content.entities[1]?.components.find(component => component.componentId === 'spline-connector');
    assert.deepEqual(connector?.data, {
        foxholeKey: 'facilitypipe',
        startX: 0,
        startY: 0,
        startRotation: 0,
        startHandleLength: 72,
        endX: 180,
        endY: 60,
        endRotation: Math.PI,
        endHandleLength: 64,
        minLength: 48,
        maxLength: 100_000,
        minRadius: 24,
        maxRadius: 48,
        maxBuffer: 90,
        curveT: 0.6,
        maxTargetAngleDeg: 120,
        maxArcAngleDeg: 180,
        startSocketName: 'PipeStart',
        endSocketName: 'PipeEnd',
        startAttachmentNodeId: 'v1-1',
        startAttachmentSocketName: 'Pipe',
        blueprint: true,
        tint: 0x55CCEE,
        brightness: 0.8,
    });
    assert.deepEqual(result.content.entities[1]?.components.find(component => component.componentId === 'modification')?.data, {
        selections: [{ slotId: 'pipeStyle', variantId: 'reinforced' }],
    });
    assert.deepEqual(result.content.entities[1]?.components.find(component => component.componentId === 'socket-attachments')?.data, {
        attachments: [{
            localSocketName: 'PipeStart',
            targetEntityId: 'v1-1',
            targetSocketName: 'PipeEnd',
        }],
    });
});

test('Foxhole structure socket topology becomes remapped Scene V2 component data', () => {
    const result = convertNixieSceneV1ToV2([attachmentTarget(), {
        id: 'factory-2',
        type: 'foxholeAsset',
        key: 'Second Ammo Factory',
        state: {
            foxholeKey: 'facilityfactoryammo',
            x: 200,
            y: 0,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
            visible: true,
            socketAttachments: {
                Pipe: { nodeId: 'factory-1', socketName: 'Pipe' },
            },
        },
        children: [],
    }], { nodeConverters: [convertFoxholeSceneV1NodeToV2] });

    assert.deepEqual(result.content.entities[1]?.components.find(component => (
        component.componentId === 'socket-attachments'
    ))?.data, {
        attachments: [{
            localSocketName: 'Pipe',
            targetEntityId: 'v1-1',
            targetSocketName: 'Pipe',
        }],
    });
    assert.deepEqual(result.report.issues, []);
    assert.ok(!result.report.issues.some(issue => issue.message.includes('not represented')));
});

test('Foxhole ranges convert to editable renderer data without losing display settings', () => {
    const result = convertNixieSceneV1ToV2([{
        id: 'range-1',
        type: 'foxholeRange',
        key: 'Range',
        state: {
            x: 20,
            y: -30,
            rotation: 0.2,
            scaleX: 1,
            scaleY: 1,
            visible: true,
            alpha: 0.75,
            locked: false,
            points: [0, 0, 192, 0],
            sweepAngle: 120,
            scaleWithZoom: true,
            strokeColor: 0xC084FC,
            strokeWidth: 2,
            strokeAlpha: 1,
            strokeStyle: 'dashed',
            strokeDashLength: 12,
            strokeDashGap: 8,
            fillColor: 0x7E22CE,
            fillAlpha: 0.16,
            showCenterAxis: true,
            showRadius: true,
            showAngle: true,
            labelColor: 0xFFFFFF,
            labelFontSize: 22,
            labelBackgroundColor: 0x6B21A8,
            labelBackgroundAlpha: 0.85,
            labelPadding: 6,
            labelStrokeWidth: 2,
            centerMarkerRadius: 5,
            meterPixels: 32,
            decimals: 1,
        },
        children: [],
    }], { nodeConverters: [convertFoxholeSceneV1NodeToV2] });

    assert.equal(result.report.supportedNodeCount, 1);
    assert.equal(result.report.visualParity, true);
    const range = result.content.entities[0]?.components.find(component => component.componentId === 'range');
    assert.equal(range?.data.sweepAngle, 120);
    assert.equal(range?.data.strokeStyle, 'dashed');
    assert.equal(range?.data.showCenterAxis, true);
    assert.equal(range?.data.meterPixels, 32);
    assert.deepEqual(result.content.entities[0]?.components.find(component => component.componentId === 'visibility')?.data, {
        visible: true,
        alpha: 0.75,
    });
});

test('Foxhole binocular lines convert to measured renderer data without losing caps', () => {
    const result = convertNixieSceneV1ToV2([{
        id: 'binocular-line-1',
        type: 'foxholeBinocularLine',
        key: 'Binocular Line',
        state: {
            x: 0,
            y: 0,
            rotation: 0,
            scaleX: 1,
            scaleY: 1,
            visible: true,
            locked: false,
            points: [0, 0, 160, 0],
            scaleWithZoom: true,
            strokeColor: 0x77E5C3,
            strokeWidth: 2,
            strokeAlpha: 1,
            multiSegmentAlpha: 0.5,
            showDistance: true,
            showAzimuth: true,
            showAzimuthArrows: true,
            labelColor: 0xFFFFFF,
            labelFontSize: 22,
            labelBackgroundColor: 0x529E87,
            labelBackgroundAlpha: 0.85,
            labelPadding: 6,
            labelStrokeWidth: 2,
            endpointRadius: 0,
            startCap: 'circle',
            endCap: 'arrow',
            meterPixels: 32,
            decimals: 1,
        },
        children: [],
    }], { nodeConverters: [convertFoxholeSceneV1NodeToV2] });

    assert.equal(result.report.supportedNodeCount, 1);
    assert.equal(result.report.visualParity, true);
    const line = result.content.entities[0]?.components.find(component => component.componentId === 'binocular-line');
    assert.deepEqual(line?.data.points, [0, 0, 160, 0]);
    assert.equal(line?.data.startCap, 'circle');
    assert.equal(line?.data.endCap, 'arrow');
    assert.equal(line?.data.showAzimuthArrows, true);
});

test('Foxhole triangulations convert to fitted renderer data without losing display settings', () => {
    const result = convertNixieSceneV1ToV2([{
        id: 'triangulation-1',
        type: 'foxholeTriangulation',
        key: 'Triangulation',
        state: {
            x: 30,
            y: 40,
            rotation: 0.3,
            scaleX: 1,
            scaleY: 1,
            visible: true,
            alpha: 0.8,
            locked: false,
            edgePoints: [160, 0, 0, 160, -160, 0],
            scaleWithZoom: true,
            strokeColor: 0xFE2AA6,
            strokeWidth: 2,
            strokeAlpha: 1,
            strokeStyle: 'dashed',
            strokeDashLength: 12,
            strokeDashGap: 8,
            fillColor: 0xE5158E,
            fillAlpha: 0.14,
            spokeAlpha: 0.65,
            edgeLineAlpha: 0.35,
            showSpokes: true,
            showRadius: true,
            showEdgeMarkers: true,
            labelColor: 0xFFFFFF,
            labelFontSize: 22,
            labelBackgroundColor: 0x8E0655,
            labelBackgroundAlpha: 0.85,
            labelPadding: 6,
            labelStrokeWidth: 2,
            centerMarkerRadius: 5,
            edgeMarkerRadius: 5,
            meterPixels: 32,
            decimals: 1,
        },
        children: [],
    }], { nodeConverters: [convertFoxholeSceneV1NodeToV2] });

    assert.equal(result.report.supportedNodeCount, 1);
    assert.equal(result.report.visualParity, true);
    const triangulation = result.content.entities[0]?.components.find(component => component.componentId === 'triangulation');
    assert.deepEqual(triangulation?.data.edgePoints, [160, 0, 0, 160, -160, 0]);
    assert.equal(triangulation?.data.strokeStyle, 'dashed');
    assert.equal(triangulation?.data.showSpokes, true);
    assert.equal(triangulation?.data.edgeLineAlpha, 0.35);
    assert.deepEqual(result.content.entities[0]?.components.find(component => component.componentId === 'visibility')?.data, {
        visible: true,
        alpha: 0.8,
    });
});

test('legacy maintenance filters are preserved and reported as a nonblocking warning', () => {
    const maintenanceFilters = { categories: ['defenses'], enabled: true };
    const source = [{ ...attachmentTarget(), state: { ...attachmentTarget().state, maintenanceFilters } }];
    const original = structuredClone(source);
    const result = convertNixieSceneV1ToV2(source, { nodeConverters: [convertFoxholeSceneV1NodeToV2] });
    const issue = result.report.issues.find(entry => entry.message.includes('maintenance filters'));
    assert.equal(result.report.preservedOnlyNodeCount, 0);
    assert.equal(issue?.code, 'unsupported-state');
    assert.equal(issue?.severity, 'warning');
    const legacy = result.content.entities[0]!.components.find(component => component.componentId === 'legacy-source');
    assert.deepEqual(JSON.parse(String(legacy?.data.snapshotJson)).state.maintenanceFilters, maintenanceFilters);
    assert.deepEqual(source, original);
});

test('Scene V2 preparation permits preserved legacy metadata but rejects malformed topology', () => {
    registerNixieSceneV1NodeConverter('test.foxhole-parity-warning', convertFoxholeSceneV1NodeToV2);
    const maintenanceFilters = { categories: ['defenses'] };
    const baseUpgrades = ['legacy-upgrade'];
    const source = { ...attachmentTarget(), state: { ...attachmentTarget().state, maintenanceFilters, baseUpgrades } };
    const warnings: Array<{ message: string; severity?: string; }> = [];
    assert.throws(() => prepareNixieSceneV2Snapshots([source]), /snapshot authoring is unavailable/i);
    const draft = prepareNixieSceneV1Import([source], undefined, { onWarnings: entries => warnings.push(...entries) });
    assert.equal(warnings.length, 2);
    assert.ok(warnings.some(issue => issue.severity === 'warning' && issue.message.includes('maintenance filters')));
    assert.ok(warnings.some(issue => issue.severity === 'warning' && issue.message.includes('legacy base upgrades')));
    const legacy = draft.entities[0]!.components.find(component => component.componentId === 'legacy-source');
    const saved = JSON.parse(String(legacy?.data.snapshotJson));
    assert.deepEqual(saved.state.maintenanceFilters, maintenanceFilters);
    assert.deepEqual(saved.state.baseUpgrades, baseUpgrades);
    assert.throws(() => prepareNixieSceneV1Import([{ ...source, state: { ...source.state, socketAttachments: [] } }]), /socket attachments are malformed/i);
});

test('invalid socket topology still blocks insertion rather than claiming parity', () => {
    for (const [socketAttachments, expected] of [
        [[], /malformed/],
        [{ Pipe: { nodeId: 'missing', socketName: 'Pipe' } }, /missing or ambiguous/],
        [{ Pipe: { nodeId: 'factory-1' } }, /malformed/],
        [Object.fromEntries(Array.from({ length: 129 }, (_, index) => [String(index), { nodeId: 'factory-1', socketName: 'Pipe' }])), /component limit/],
    ] as const) {
        const source = [attachmentTarget(), { ...attachmentTarget(), id: 'factory-2', state: {
            ...attachmentTarget().state, socketAttachments,
        } }];
        const original = structuredClone(source);
        const result = convertNixieSceneV1ToV2(source, { nodeConverters: [convertFoxholeSceneV1NodeToV2] });
        assert.equal(result.report.visualParity, false);
        assert.ok(result.report.issues.some(issue => issue.code === 'unsupported-state' && expected.test(issue.message)
            && issue.severity !== 'warning'));
        assert.deepEqual(source, original);
    }
});

test('converted bunkers and boxes stay upright while straight trenches pitch along their length', () => {
    for (const key of ['fortbuildsite', 'fortcornert1', 'fortt3', 'storagebox', 'trenchbuildsite', 'trencht2']) {
        const node = { id: key, type: 'foxholeAsset', state: { foxholeKey: key, x: 12, y: 24 }, children: [] };
        const converted = convertNixieSceneV1ToV2([node], { nodeConverters: [convertFoxholeSceneV1NodeToV2] });
        const binding = converted.content.entities[0]!.components.find(component => component.componentId === 'model');
        assert.ok(binding, key);
        assert.equal(binding.data.surfaceAlignment, key === 'trenchbuildsite' || key === 'trencht2' ? 'longitudinal' : 'upright', key);
    }
});

test('legacy conversion matches placement alignment for every model in the pinned product catalog', () => {
    const structures = new Map(getFoxholeManifest('/foxhole/assets/').assets.map(asset => [asset.id, asset]));
    const models = createFoxholeCatalogEntities(catalog).flatMap(({ assetId, components }) => {
        const model = components.find(component => component.componentId === 'model');
        if (!model) return [];
        const spline = components.some(component => component.componentId === 'spline-connector');
        const snapshot = spline
            ? createFoxholeSplineConnectorSnapshot({ id: assetId, foxholeKey: assetId, structure: structures.get(assetId) })
            : { id: assetId, type: 'foxholeAsset', state: { foxholeKey: assetId, x: 12, y: 24 }, children: [] };
        return [{ assetId, snapshot, alignment: model.data.surfaceAlignment, spline }];
    });
    assert.ok(models.some(model => model.spline), 'include the editable spline products');
    const converted = convertNixieSceneV1ToV2(models.map(model => model.snapshot), { nodeConverters: [convertFoxholeSceneV1NodeToV2] });
    const bindings = new Map(converted.content.entities.map(({ components }) => [
        components.find(component => component.componentId === 'asset')?.data.assetId,
        components.find(component => component.componentId === 'model'),
    ]));
    for (const { assetId, alignment } of models) {
        const binding = bindings.get(assetId);
        assert.ok(binding, assetId);
        assert.equal(binding.data.surfaceAlignment, alignment, assetId);
    }
});

test('legacy conversion matches placement alignment for every model in the pinned product catalog', () => {
    const structures = new Map(getFoxholeManifest('/foxhole/assets/').assets.map(asset => [asset.id, asset]));
    const models = createFoxholeCatalogEntities(catalog).flatMap(({ assetId, components }) => {
        const model = components.find(component => component.componentId === 'model');
        if (!model) return [];
        const spline = components.some(component => component.componentId === 'spline-connector');
        const snapshot = spline
            ? createFoxholeSplineConnectorSnapshot({ id: assetId, foxholeKey: assetId, structure: structures.get(assetId) })
            : { id: assetId, type: 'foxholeAsset', state: { foxholeKey: assetId, x: 12, y: 24 }, children: [] };
        return [{ assetId, snapshot, alignment: model.data.surfaceAlignment, spline }];
    });
    assert.ok(models.some(model => model.spline), 'include the editable spline products');
    const converted = convertNixieSceneV1ToV2(models.map(model => model.snapshot), { nodeConverters: [convertFoxholeSceneV1NodeToV2] });
    const bindings = new Map(converted.content.entities.map(({ components }) => [
        components.find(component => component.componentId === 'asset')?.data.assetId,
        components.find(component => component.componentId === 'model'),
    ]));
    for (const { assetId, alignment } of models) {
        const binding = bindings.get(assetId);
        assert.ok(binding, assetId);
        assert.equal(binding.data.surfaceAlignment, alignment, assetId);
    }
});

test('legacy asset aliases convert to canonical SDK identities without rewriting saved Native nodes', () => {
    for (const [legacy, canonical] of [['worldroad', 'greatmarchroad'], ['GreatMarchRoad', 'greatmarchroad'],
        ['emplacedaircraftc', 'emplacedaac'], ['emplacedaircraftw', 'emplacedaaw']]) {
        const node = { id: `old-${legacy}`, type: 'foxholeAsset', state: { foxholeKey: legacy, x: 12, y: 24 }, children: [] };
        const original = structuredClone(node);
        const converted = convertNixieSceneV1ToV2([node], { nodeConverters: [convertFoxholeSceneV1NodeToV2] });
        const entity = converted.content.entities[0]!;
        assert.equal(entity.components.find(component => component.componentId === 'asset')?.data.assetId, canonical);
        assert.equal(converted.report.preservedOnlyNodeCount, 0);
        const preserved = entity.components.find(component => component.componentId === 'legacy-source')!.data.snapshotJson;
        assert.equal(JSON.parse(String(preserved)).state.foxholeKey, legacy);
        assert.deepEqual(node, original);
    }
});

test('legacy icon folder aliases resolve to canonical SDK textures during conversion', () => {
    const snapshot = { id: 'old-icon', type: 'nixieIcon', state: {
        textureUrl: '/foxhole/assets/types/structures/worldroad/worldroad.icon.default.webp', x: 4, y: 8,
    }, children: [] };
    const result = convertNixieSceneV1ToV2([snapshot], { nodeConverters: [convertFoxholeSceneV1NodeToV2] });
    assert.deepEqual(result.content.entities[0]!.components.find(c => c.componentId === 'asset')?.data,
        { catalogId: 'foxhole.icons', assetId: 'greatmarchroad' });
    assert.equal(snapshot.state.textureUrl.includes('/worldroad/'), true);
});
