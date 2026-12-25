import { foxholeColorLabel } from '../src/color-label.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { parseNixieExtensionManifestV1 } from '@nixiejs/extension-sdk';
import { projectNixieInspectorSubjectV1, validateNixieInspectorResultV1 } from '@nixiejs/extension-sdk/scene-v2';
import { inspectFoxholeSceneV2Structure, inspectFoxholeSceneV2SplineConnector, supportsInspectorMutedRecordIds } from '../src/scene-v2-inspector.ts';
import { listFoxholeSceneV2Products } from '../src/scene-v2-products.ts';
import { createFoxholeSceneV2SplineProductData } from '../src/scene-v2-connector-products.ts';
import assets, { productionOutputsByRecipeId } from '#foxhole-scene-v2-assets';

const manifest = parseNixieExtensionManifestV1(JSON.parse(await readFile(new URL('../nixie.extension.json', import.meta.url), 'utf8')));
const provider = manifest.contributes.inspectorProviders![0]!;
function inspect(assetId: string, overrides: Record<string, Record<string, unknown> | undefined> = {}, faction?: string, locale?: string, exchange = false) {
    const data = { 'asset': { catalogId: 'foxhole.structures', assetId }, 'appearance': {}, 'modification': { selections: [] },
        'cargo': { items: [] }, 'production-order': { orders: [] }, 'socket-attachments': { attachments: [] }, ...overrides };
    const subject = { entityId: 'fixture', revision: 1, components: Object.entries(data).flatMap(([componentId, value]) => value ? [{
        ownerId: manifest.id, componentId, version: 1, definitionAvailable: true, data: value,
    }] : []) };
    const request = projectNixieInspectorSubjectV1(subject as Parameters<typeof projectNixieInspectorSubjectV1>[0], manifest.id, provider);
    if (exchange) request.supportsTileReplacements = true;
    if (locale) request.locale = locale;
    if (faction) request.settings = { 'foxhole.assets.filter.faction': faction };
    const result = inspectFoxholeSceneV2Structure(request);
    validateNixieInspectorResultV1(result, provider, manifest.contributes.components!.components, request);
    return result;
}

test('connected trenches keep wire and sandbags on every solid segment', () => {
    for (const tier of [1, 2, 3]) {
        const assetId = 'trencht' + tier;
        const base = { ownerId: manifest.id, version: 1, definitionAvailable: true };
        const entity = (entityId: string, local: string, targetEntityId: string, target: string):
            Parameters<typeof projectNixieInspectorSubjectV1>[0] => ({
            entityId, revision: 1, components: [
                { ...base, componentId: 'asset', data: { catalogId: 'foxhole.structures', assetId } },
                { ...base, componentId: 'modification', data: { selections: [] } },
                { ...base, componentId: 'socket-attachments', data: { attachments: [
                    { localSocketName: local, targetEntityId, targetSocketName: target },
                ] } },
            ],
        });
        const request = projectNixieInspectorSubjectV1(entity('a', 'BackSocket', 'b', 'FrontSocket'), manifest.id, provider);
        request.related = { entities: [entity('b', 'FrontSocket', 'a', 'BackSocket')], truncated: false };
        const options = inspectFoxholeSceneV2Structure(request).components
            .find(c => c.componentId === 'modification')!.fields[0]!.choices!.options;
        assert.ok(options.some(option => option.label === 'Bridge'), assetId);
        for (const side of ['LeftSocket', 'RightSocket']) {
            const junction = projectNixieInspectorSubjectV1(entity('a', side, 'b', 'FrontSocket'), manifest.id, provider);
            junction.related = { entities: [entity('b', 'FrontSocket', 'a', side)], truncated: false };
            junction.supportsTileReplacements = true;
            const choices = inspectFoxholeSceneV2Structure(junction).components
                .find(c => c.componentId === 'modification')!.fields[0]!.choices!.options;
            assert.equal(choices.some(option => option.label === 'Bridge'), false, assetId + ' ' + side);
        }
        for (const variant of ['barbedwire', 'sandbags']) {
            const slots = options.flatMap(({ value }) => value && typeof value === 'object' && !Array.isArray(value)
                && value.variantId === variant ? [value.slotId] : []);
            assert.deepEqual(slots.sort(), ['Front', 'LeftBack', 'LeftFront', 'LeftMiddle', 'RightBack', 'RightFront',
                'RightMiddle'].map(side => side + 'DefenseModSlot'), assetId + ' ' + variant);
        }
    }
});

test('tile exchange removes exact conflicts and preserves independent placements', () => {
    const row = (slotId: string, variantId: string) => ({ slotId, variantId });
    const bridge = row('BridgeModSlot', 'bridge');
    const roof = row('BPTrenchRoofModSlot', 'trenchroof');
    const left = row('LeftMiddleDefenseModSlot', 'barbedwire');
    const right = row('RightMiddleDefenseModSlot', 'sandbags');
    const corner = row('RightFrontDefenseModSlot', 'barbedwire');
    function replacements(id: string, target: typeof bridge, ...selections: typeof bridge[]) {
        const options = inspect(id, { modification: { selections } }, undefined, undefined, true)
            .components.find(component => component.componentId === 'modification')!.fields[0]!.choices!.options;
        const option = options.find(({ value }) => value && typeof value === 'object'
            && value.slotId === target.slotId && value.variantId === target.variantId);
        assert.ok(option, id + ' ' + target.slotId);
        return option.replaces ?? [];
    }
    for (const id of ['trencht1', 'trencht2', 'trencht3']) {
        assert.deepEqual(replacements(id, bridge, left, right, corner), [left, right]);
        assert.deepEqual(replacements(id, left, bridge, corner), [bridge]);
        assert.deepEqual(replacements(id, right, bridge), [bridge]);
        assert.deepEqual(replacements(id, corner, bridge), []);
    }
    assert.deepEqual(replacements('trencht3', bridge, roof, left, right), [roof, left, right]);
    assert.deepEqual(replacements('trencht3', roof, bridge), [bridge]);
    for (const [id, first, second] of [
        ['fortt3', row('FortRoofModSlot', 'ladder'), row('FrontFortInteriorFiringPortModSlot', 'interiorfiringport')],
        ['fortt2', row('BackModSlot', 'firingport'), row('BackFortStairsModSlot', 'stairs')],
        ['fortt3', row('BackModSlot', 'firingport'), row('BackInfraModSlot', 'kitchen')],
        ['engineroomt2', row('FrontModSlot', 'powerconnection'), row('BackModSlot', 'powerconnection')],
    ] as const) {
        assert.deepEqual(replacements(id, first, second), [second]);
        assert.deepEqual(replacements(id, second, first), [first]);
    }
});

test('older hosts hide conflicting choices but allow removal of saved conflicts', () => {
    const choices = (assetId: string, ...selections: { slotId: string; variantId: string }[]) => {
        const options = inspect(assetId, { modification: { selections } }).components
            .find(c => c.componentId === 'modification')!.fields[0]!.choices!.options;
        return (slotId: string, variantId: string) => options.some(({ value }) => value && typeof value === 'object'
            && !Array.isArray(value) && value.slotId === slotId && value.variantId === variantId);
    };
    const bridge = { slotId: 'BridgeModSlot', variantId: 'bridge' };
    for (const assetId of ['trencht1', 'trencht2', 'trencht3']) {
        const crossed = choices(assetId, bridge);
        for (const variantId of ['barbedwire', 'sandbags']) {
            for (const side of ['Left', 'Right']) {
                const slotId = side + 'MiddleDefenseModSlot';
                assert.equal(crossed(slotId, variantId), false);
                assert.ok(crossed(side + 'BackDefenseModSlot', variantId));
                assert.equal(choices(assetId, { slotId, variantId })('BridgeModSlot', 'bridge'), false);
                const legacy = choices(assetId, bridge, { slotId, variantId });
                assert.ok(legacy(slotId, variantId) && legacy('BridgeModSlot', 'bridge'));
            }
        }
    }
    assert.equal(choices('trencht3', bridge)('BPTrenchRoofModSlot', 'trenchroof'), false);
    assert.equal(choices('trencht3', { slotId: 'BPTrenchRoofModSlot', variantId: 'trenchroof' })('BridgeModSlot', 'bridge'), false);
    const ladder = choices('fortt3', { slotId: 'FortRoofModSlot', variantId: 'ladder' });
    assert.equal(ladder('FrontFortInteriorFiringPortModSlot', 'interiorfiringport'), false);
    for (const assetId of ['fortt2', 'fortt3', 'fortcornert2', 'fortcornert3']) {
        const stairs = choices(assetId, { slotId: 'BackFortStairsModSlot', variantId: 'stairs' });
        assert.equal(stairs('BackModSlot', 'firingport'), false);
        assert.ok(stairs('LeftModSlot', 'firingport'));
    }
});

test('all published assets return bounded Inspector choices validated against their real schemas', () => {
    for (const assetId of Object.keys(assets)) {
        assert.doesNotThrow(() => inspect(assetId), assetId);
        const result = inspect(assetId);
        const states = result.components.find(component => component.componentId === 'appearance')
            ?.fields.find(field => field.path.length === 0)?.choices?.options ?? [];
        assert.ok(result.layout?.actions?.some(action => action.id === 'toggle-blueprint')
            || states.some(option => option.label === 'Blueprint'), assetId);
        for (const option of states) {
            const value = option.value as Record<string, unknown>;
            assert.ok([value.destroyed, value.packaged, value.blueprint].filter(flag => flag === true).length <= 1, `${assetId}: ${option.label}`);
        }
    }
});

test('Blueprint stays available in Variants and replaces Packaged when selected', () => {
    const assetId = Object.keys(assets).find(id => assets[id]?.canBlueprint && assets[id]?.packaged
        && !assets[id]?.isDestroyed && !assets[id]?.connector);
    assert.ok(assetId);
    const result = inspect(assetId, { appearance: { packaged: true } });
    assert.equal(result.layout?.menu?.label, 'Variants');
    const blueprint = result.layout?.actions?.find(action => action.id === 'toggle-blueprint');
    if (!blueprint) {
        const modes = result.components.find(component => component.componentId === 'appearance')!.fields[0]!.choices!.options;
        assert.ok(modes.some(option => option.label === 'Blueprint'));
        return;
    }
    assert.deepEqual(blueprint.menu, { checked: false });
    assert.deepEqual(blueprint.patches, [{ componentId: 'appearance', set: { destroyed: false, packaged: false, blueprint: true } }]);
    const active = inspect(assetId, { appearance: { blueprint: true } }).layout?.actions?.find(action => action.id === 'toggle-blueprint');
    assert.deepEqual(active?.menu, { checked: true });
    assert.deepEqual(active?.patches?.[0]?.set, { destroyed: false, packaged: false, blueprint: false });
});

test('catalog pipeline appearance starts with its saved legacy spline tint and brightness', () => {
    const assetId = 'facilitypipe';
    const product = createFoxholeSceneV2SplineProductData(assetId, assets[assetId]!.connector!);
    const result = inspect(assetId, { appearance: undefined, 'spline-connector': { ...product, tint: 0, brightness: 1.5 } });
    assert.deepEqual(result.components.find(component => component.componentId === 'appearance')?.initialData,
        { tint: 0, brightness: 1.5 });
});

test('the pipeline Blueprint action clears the old appearance flag when turning it off', () => {
    const assetId = 'facilitypipe';
    const spline = createFoxholeSceneV2SplineProductData(assetId, assets[assetId]!.connector!);
    const result = inspect(assetId, { appearance: { blueprint: true, tint: 0 }, 'spline-connector': spline });
    const action = result.layout?.actions?.find(entry => entry.id === 'toggle-blueprint');
    if (!action) return; // Older SDKs expose the menu as a field toggle.
    assert.equal(action.menu?.checked, true);
    assert.deepEqual(action.patches, [
        { componentId: 'spline-connector', set: { blueprint: false } },
        { componentId: 'appearance', set: { destroyed: false, packaged: false, blueprint: false } },
    ]);
});

test('an older small locomotive without cargo can still expose drive controls', () => {
    const subject = { entityId: 'small-locomotive', revision: 1, components: [
        { ownerId: manifest.id, componentId: 'asset', version: 1, definitionAvailable: true,
            data: { catalogId: 'foxhole.structures', assetId: 'smalltrainengine' } },
    ] };
    const request = projectNixieInspectorSubjectV1(subject, manifest.id, provider);
    const result = inspectFoxholeSceneV2Structure(request);
    const validated = validateNixieInspectorResultV1(result, provider, manifest.contributes.components!.components, request);
    assert.equal(validated.layout?.tabs.find(tab => tab.id === 'controls')?.simulationControls?.guidedVehicle, true);
    assert.equal(validated.layout?.previewControls, undefined);
});

test('the Mass Production Factory keeps every recipe within the Inspector payload budget', () => {
    const orders = inspect('massproduction').components.find(component => component.componentId === 'production-order')!;
    const field = orders.fields.find(field => field.path[0] === 'orders')!;
    assert.equal(field.maxItems, undefined);
    assert.equal(field.description, 'Each category can queue up to 25 orders, one per player, and runs one at a time.');
    const options = field.choices!.options;
    const catalogRecipes = Object.keys(productionOutputsByRecipeId).filter(id => id.startsWith('structure:massproduction:recipe:'));
    assert.deepEqual(options.map(option => (option.value as { recipeId: string }).recipeId).sort(), catalogRecipes.sort());
    assert.ok(options.every(option => option.details?.sections?.length === 2));
});

test('power-generating recipes expose a named output and unscaled MW in their breakdown', () => {
    const orders = inspect('facilitypowerdiesel').components.find(component => component.componentId === 'production-order')!;
    const field = orders.fields.find(field => field.path[0] === 'orders')!;
    assert.equal(field.maxItems, undefined);
    assert.equal(field.description, 'Only 1 order can run at once.');
    const options = field.choices!.options;
    const diesel = options.find(option => (option.value as { recipeId: string }).recipeId === 'structure:facilitypowerdiesel:recipe:0');
    assert.equal(diesel?.label, 'Power');
    assert.equal(diesel?.details?.group, 'Diesel Power Plant');
    assert.deepEqual(diesel?.details?.metrics?.find(metric => metric.label === 'Power'), {
        label: 'Power', value: 5, unit: 'MW', icon: 'nx:lightning', detailsLabel: 'Outputs', preview: true,
    });
    const oil = inspect('facilitypoweroil').components.find(component => component.componentId === 'production-order')!;
    const mixed = oil.fields[0]!.choices!.options.find(option => option.label === 'Sulfur, Power');
    assert.equal(mixed?.details?.group, 'Power Station (Sulfuric Reactor)');
    assert.ok(mixed?.details?.sections?.some(section => section.title === 'Outputs' && section.rows.some(row => row.label === 'Sulfur')));
    assert.equal(mixed?.details?.metrics?.find(metric => metric.label === 'Power')?.value, 16);
});

test('storage and production-only assets expose the same detached overlay controls', () => {
    for (const [result, componentId] of [
        [inspect('facilitytransferresource'), 'cargo'],
        [inspect('facilitypowerdiesel', { cargo: undefined }), 'production-order'],
    ] as const) {
        const group = result.layout?.previewControls?.[0];
        assert.equal(group?.componentId, componentId);
        assert.equal(group?.title, 'Storage / Production Overlay');
        assert.equal(group?.resetLabel, 'Reset Offset Overrides');
        assert.equal(group?.handoff?.property, 'markedCargoOverlay');
        assert.deepEqual(group?.fields.map(field => field.exportKey), ['offsetX', 'offsetY']);
    }
});

test('queued production records are muted by saved ID and advance when a slot opens', () => {
    const recipeId = 'structure:facilitypowerdiesel:recipe:0';
    const orders = ['active', 'queued', 'later'].map(id => ({ id, recipeId }));
    const mutedIds = (saved: typeof orders) => {
        const collection = inspect('facilitypowerdiesel', { 'production-order': { orders: saved } })
            .components.find(component => component.componentId === 'production-order')!
            .fields[0]!.choices!.collection!;
        return Reflect.get(collection, 'mutedRecordIds');
    };
    assert.deepEqual(mutedIds(orders), supportsInspectorMutedRecordIds ? ['queued', 'later'] : undefined);
    assert.deepEqual(mutedIds(orders.slice(1)), supportsInspectorMutedRecordIds ? ['later'] : undefined);
});

test('the train engine contributes simulation Controls before Storage', () => {
    const tabs = inspect('trainengine').layout!.tabs;
    const controls = tabs.findIndex(tab => tab.id === 'controls');
    assert.ok(controls >= 0);
    assert.equal(tabs[controls + 1]?.id, 'storage');
    assert.deepEqual(tabs[controls]?.simulationControls, { unitsPerMetre: 32, guidedVehicle: true });
    assert.ok(inspect('trainflatbed').layout?.tabs.some(tab => tab.simulationControls?.guidedVehicle));
    assert.ok(!inspect('fortt3').layout?.tabs.some(tab => tab.simulationControls));
});

test('modification tiles include their category, rendered preview, and material costs', () => {
    const options = inspect('fortt3').components.find(component => component.componentId === 'modification')
        ?.fields[0]?.choices?.options ?? [];
    const lockers = options.find(option => option.label === 'Lockers');
    assert.match(lockers?.description ?? '', /personal storage lockers/i);
    assert.deepEqual(lockers?.costs?.map(({ label, value }) => ({ label, value })), [{ label: 'Basic Materials', value: 'x50' }]);
    assert.ok(lockers?.costs?.[0]?.icon);
    assert.equal(lockers?.category, 'Infrastructure');
    assert.deepEqual(lockers?.preview, assets.fortt3?.modifications.BackInfraModSlot?.variants.lockers?.browserPreview);
    assert.ok(lockers?.preview);
    assert.notDeepEqual(lockers.preview, lockers.image);
    const sandbags = options.find(option => option.label === 'Sandbags');
    assert.equal(sandbags?.costs?.[0]?.value, 'x1');
    assert.equal(sandbags?.category, 'Modifications');
});

test('firing ports and infrastructure exclude only their own wall in either selection order', () => {
    for (const assetId of ['fortt2', 'fortt3', 'fortcornert2', 'fortcornert3']) {
        const asset = assets[assetId]!;
        const choices = (slotId: string, variantId: string) => inspect(assetId, {
            modification: { selections: [{ slotId, variantId }] },
        }).components.find(component => component.componentId === 'modification')!.fields[0]!.choices!.options;
        const includes = (options: ReturnType<typeof choices>, slotId: string, variantId: string) => options.some(option =>
            option.value !== null && typeof option.value === 'object' && !Array.isArray(option.value)
            && option.value.slotId === slotId && option.value.variantId === variantId);
        for (const [infraId, infra] of Object.entries(asset.modifications).filter(([, slot]) => slot.componentType === 'BPFortInfraModSlot_C')) {
            for (const [wallId, wall] of Object.entries(asset.modifications).filter(([, slot]) => slot.componentType === 'BPFortWallModSlot_C')) {
                const sameWall = infra.linkedSocketNames!.some(name => wall.linkedSocketNames!.includes(name));
                assert.equal(includes(choices(wallId, 'firingport'), infraId, 'kitchen'), !sameWall);
                assert.equal(includes(choices(infraId, 'kitchen'), wallId, 'firingport'), !sameWall);
                const baseline = inspect(assetId).components.find(component => component.componentId === 'modification')!.fields[0]!.choices!.options;
                assert.equal(includes(choices(infraId, 'kitchen'), wallId, 'door'), includes(baseline, wallId, 'door'));
            }
        }
    }
});

test('stale production data does not give a bunker a production tab', () => {
    const bunker = inspect('fortt3', { 'production-order': { orders: [{ id: 'stale', recipeId: 'stale' }] } });
    assert.equal(bunker.layout?.tabs?.some(tab => tab.id === 'production'), false);
    assert.equal(inspect('facilityfactoryammo').layout?.tabs?.some(tab => tab.id === 'production'), true);
});

test('cargo retains the Native item selection set and enforces published capacity', () => {
    const stockpile = Object.entries(assets).find(([, asset]) => asset.cargo?.allowsAnyItem && asset.cargo.limit === null)!;
    const field = inspect(stockpile[0]).components.find(component => component.componentId === 'cargo')!.fields[0]!;
    assert.equal(field.maxItems, 256);
    const catalogItems = new Set(Object.values(assets).filter(asset => asset.isItem).map(asset => asset.codeName.toLowerCase()));
    assert.deepEqual(new Set(field.choices!.options.map(option => String(option.value).toLowerCase())), catalogItems);
    assert.equal(field.choices!.options.length, catalogItems.size);
    assert.equal(field.choices!.uniqueBy, true);
    const fuelTank = Object.entries(assets).find(([, asset]) => asset.cargo?.limit === 1)!;
    assert.equal(inspect(fuelTank[0]).components.find(component => component.componentId === 'cargo')!.fields[0]!.maxItems, 1);
});

test('Bowhead storage exposes all five typed groups and native limits through the public Inspector', () => {
    const cargo = inspect('largeshipresourceship', { cargo: { items: [], stockpileItems: [] } }).components.find(component => component.componentId === 'cargo')!;
    assert.equal(cargo.fields[0]?.hidden, true);
    const field = cargo.fields.find(field => field.path[0] === 'stockpileItems')!;
    assert.equal(field.hidden, false);
    assert.equal(field.choices?.options.length, 34);
    assert.equal(new Set(field.choices!.options.map(option => (option.value as Record<string, string>).groupKey)).size, 5);
    const groups = field.choices!.groupedSelection!.groups;
    assert.deepEqual(groups.map(group => group.label), ['Vehicles', 'Structures', 'Items 1', 'Items 2', 'Items 3']);
    const hints = groups.map(group => group.hint).join(' ');
    assert.match(hints, /30,000/u);
    assert.match(hints, /32,500/u);
    assert.ok(!hints.includes('95,000'));
    const hauler = field.choices!.options.find(option => option.label.includes('Scrap Hauler'))!;
    assert.ok(hauler.image);
    const codename = (hauler.value as Record<string, string>).codename!;
    assert.equal(hauler.description, Object.values(assets).find(asset => asset.isVehicle && asset.codeName === codename)?.description);
    const legacy = inspect('largeshipresourceship', { cargo: { items: [codename] } }).components.find(component => component.componentId === 'cargo')!;
    assert.equal(legacy.fields[0]?.hidden, true);
    const legacyOptions = legacy.fields[1]!.choices!.options;
    assert.ok(legacyOptions.some(option => option.initiallySelected && option.label === hauler.label));
    const explicit = inspect('largeshipresourceship', { cargo: { items: [codename], stockpileItems: [] } });
    assert.ok(explicit.components.find(component => component.componentId === 'cargo')!.fields[1]!.choices!.options.every(option => !option.initiallySelected));
});

test('Resource Transfer Station cargo choices carry their catalog descriptions', () => {
    const cargo = inspect('facilitytransferresource').components.find(component => component.componentId === 'cargo')!;
    const options = cargo.fields.find(field => field.path[0] === 'items')!.choices!.options;
    for (const id of ['components', 'metal']) {
        const asset = assets[id]!;
        const option = options.find(choice => choice.value === asset.codeName);
        assert.equal(option?.label, asset.label);
        assert.ok(asset.description);
        assert.equal(option?.description, asset.description);
    }
});

test('modification choices are paired and unique per slot; recipes follow selected variants', () => {
    const before = inspect('facilityfactoryammo');
    const modifications = before.components.find(component => component.componentId === 'modification')!.fields[0]!.choices!;
    assert.deepEqual(modifications.uniqueBy, ['slotId']);
    const upgrade = modifications.options.find(option => typeof option.value === 'object' && option.value !== null
        && option.value.variantId === 'tripodfactory')!;
    assert.ok(upgrade);
    const draftRecipes = before.components.find(component => component.componentId === 'production-order')!.fields[0]!.choices!;
    const upgradeRecipe = draftRecipes.options.find(option => typeof option.value === 'object' && option.value !== null
        && typeof option.value.recipeId === 'string' && option.value.recipeId.includes(':tripodfactory:'))!;
    assert.ok(upgradeRecipe.actionId);
    const action = before.layout!.actions!.find(candidate => candidate.id === upgradeRecipe.actionId);
    assert.deepEqual(action?.collection, { componentId: 'production-order', propertyId: 'orders' });
    assert.deepEqual(action?.patches, [{ componentId: 'modification', set: { selections: [upgrade.value] } }]);
    const after = inspect('facilityfactoryammo', { modification: { selections: [upgrade.value] } });
    const recipes = after.components.find(component => component.componentId === 'production-order')!.fields[0]!.choices!;
    assert.ok(recipes.options.some(option => typeof option.value === 'object' && option.value !== null
        && typeof option.value.recipeId === 'string' && option.value.recipeId.includes(':tripodfactory:')));
    assert.ok(recipes.options.some(option => typeof option.value === 'object' && option.value !== null && option.value.parent === true));
});

test('production lists base recipes first and inherits operating power for Forge recipes', () => {
    const field = inspect('facilityrefinery1').components.find(component => component.componentId === 'production-order')!.fields[0]!;
    assert.equal(field.description, 'Up to 5 orders can run at once, one per player.');
    const options = field.choices!.options;
    assert.equal(options[0]!.details!.group, 'Materials Factory');
    assert.equal(options.find(option => option.details?.group === 'Materials Factory (Forge)')?.details?.metrics?.find(metric => metric.label === 'Power')?.value, -2);
});

test('imported Metalworks base orders show their resources after an upgrade', () => {
    const recipeIds = ['structure:facilityrefinery2:recipe:0', 'structure:facilityrefinery2:recipe:1'];
    const labels = ['Processed Construction Materials', 'Pipe'];
    const orders = recipeIds.map((recipeId, index) => ({ id: `imported.order.${index}`, recipeId }));
    const choices = inspect('facilityrefinery2', {
        'modification': { selections: [{ slotId: 'UpgradeSlotComponent', variantId: 'blastfurnace' }] },
        'production-order': { orders },
    }).components.find(component => component.componentId === 'production-order')!.fields[0]!.choices!;
    assert.equal(choices.matchDefaults?.parent, false);
    for (const [index, recipeId] of recipeIds.entries()) {
        const matching = choices.options.filter(option => option.value && typeof option.value === 'object' && option.value.recipeId === recipeId);
        assert.deepEqual(matching.map(option => [option.value, option.label, option.details?.omitFromPicker]), [
            [{ recipeId, parent: true }, labels[index], undefined],
            [{ recipeId, parent: false }, labels[index], true],
        ]);
        assert.deepEqual(matching[1]?.details?.sections, matching[0]?.details?.sections);
        assert.ok(matching[1]?.details?.sections?.find(section => section.title === 'Inputs')?.rows.length);
        assert.equal(matching[1]?.details?.sections?.find(section => section.title === 'Outputs')?.rows[0]?.label, labels[index]);
    }
});

test('multi-output recipes distinguish CMats from ConMats while details retain full names', () => {
    const optionsFor = (assetId: string, locale = 'en') => inspect(assetId, {}, undefined, locale).components
        .find(component => component.componentId === 'production-order')!.fields[0]!.choices!.options;
    const materials = optionsFor('facilityrefinery1');
    assert.ok(materials.some(option => option.label === 'Construction Materials'));
    assert.deepEqual(materials.filter(option => option.label.startsWith('CMats')).map(option => option.label),
        ['CMats, Sandbag', 'CMats, Barbed Wire', 'CMats, Metal Beam']);
    const sandbags = materials.find(option => option.label === 'CMats, Sandbag')!;
    assert.deepEqual(sandbags.details?.sections?.find(section => section.title === 'Outputs')?.rows.map(row => row.label),
        ['Construction Materials', 'Sandbag']);
    const coalLiquefier = optionsFor('facilityrefinerycoal').filter(option => option.label === 'ConMats, Sulfur, Oil');
    assert.equal(coalLiquefier.length, 2);
    for (const option of coalLiquefier) {
        assert.deepEqual(option.details?.sections?.find(section => section.title === 'Outputs')?.rows.map(row => row.label),
            ['Concrete Materials', 'Sulfur', 'Oil']);
    }
    assert.ok(optionsFor('facilityrefinery1', 'de').every(option => !option.label.startsWith('CMats')));
    assert.ok(optionsFor('facilityrefinerycoal', 'de').every(option => !option.label.startsWith('ConMats')));
});

test('appearance offers only published variants and atomic valid state combinations', () => {
    const result = inspect('engineeringcenter');
    const fields = result.components.find(component => component.componentId === 'appearance')!.fields;
    assert.deepEqual(fields.find(field => field.path[0] === 'faction')!.choices!.options.map(option => option.label), ['Colonial', 'Warden']);
    const root = fields.find(field => field.path.length === 0)!;
    assert.deepEqual(root.choices!.valuePropertyIds, ['destroyed', 'packaged', 'blueprint']);
    for (const option of root.choices!.options) {
        const value = option.value as Record<string, unknown>;
        assert.equal([value.packaged, value.destroyed, value.blueprint].filter(flag => flag === true).length <= 1, true, option.label);
    }
});

test('catalog and standalone spline stencils expose only applicable authoring controls without changing geometry', () => {
    const connectorProvider = manifest.contributes.inspectorProviders!.find(entry => entry.id === 'spline-connector')!;
    const products = [];
    for (let offset = 0; offset < Object.keys(assets).length; offset += 100) {
        products.push(...listFoxholeSceneV2Products({ contractVersion: 1, query: '', offset, limit: 100 }).items.map(item => item.product));
    }
    products.push(...manifest.contributes.products!.filter(product => product.components.some(component => component.componentId === 'spline-connector')));
    let count = 0;
    for (const product of products) {
        const spline = product.components.find(component => component.componentId === 'spline-connector');
        if (!spline) {
            continue;
        }
        count++;
        const subject = { entityId: product.id, revision: 1, components: product.components.map(component => ({ ...component, definitionAvailable: true })) };
        const request = projectNixieInspectorSubjectV1(subject, manifest.id, connectorProvider);
        const before = structuredClone(request);
        const result = inspectFoxholeSceneV2SplineConnector(request);
        validateNixieInspectorResultV1(result, connectorProvider, manifest.contributes.components!.components, request);
        assert.deepEqual(request, before);
        for (const key of ['startZ', 'endZ']) {
            assert.equal(result.components[0]!.fields.find(field => field.path[0] === key)?.hidden, true, product.id);
        }
        const hasAsset = subject.components.some(component => component.componentId === 'asset');
        let layout = result.layout;
        if (hasAsset) {
            assert.equal(layout, undefined, 'catalog connectors use the structure provider layout');
            const structureRequest = projectNixieInspectorSubjectV1(subject, manifest.id, provider);
            const structure = inspectFoxholeSceneV2Structure(structureRequest);
            validateNixieInspectorResultV1(structure, provider, manifest.contributes.components!.components, structureRequest);
            layout = structure.layout;
            assert.ok(structure.components.some(component => component.componentId === 'spline-connector'));
        }
        assert.equal(layout?.title, 'Foxhole', product.id);
        assert.equal(layout?.summary?.identifier, '#' + spline.data.foxholeKey, product.id);
        const visible = result.components[0]!.fields.filter(field => !field.hidden).map(field => field.path[0]);
        for (const property of ['startFixedRailEnd', 'endFixedRailEnd']) {
            assert.equal(result.components[0]!.fields.find(field => field.path[0] === property)?.hidden, true, product.id);
        }
        assert.equal(layout?.tabs.some(tab => tab.componentIds.includes('spline-connector')), visible.length > 0, product.id);
        assert.ok(!visible.includes('minLength') && !visible.includes('startAttachmentNodeId'));
        assert.ok(!visible.includes('blueprint') && !visible.includes('brightness'));
        assert.ok(visible.includes('tint'), product.id);
        if (spline.data.foxholeKey === 'facilitypipe') {
            assert.deepEqual(visible, ['curveT', 'tint']);
            const action = layout?.actions?.find(entry => entry.id === 'toggle-blueprint');
            if (action) {
                assert.deepEqual(action.patches, [{ componentId: 'spline-connector', set: { blueprint: true } }], product.id);
            } else {
                assert.ok(layout?.menu?.toggles?.some(toggle => toggle.propertyId === 'blueprint'), product.id);
            }
            assert.equal(result.components[0]!.fields.find(field => field.path[0] === 'curveT')?.description, undefined);
        } else if (spline.data.foxholeKey === 'powerline') {
            assert.deepEqual(visible, ['tint']);
        }
    }
    assert.ok(count > 20);
});

test('an unavailable connector retains authored geometry and identity for inspection', () => {
    const connectorProvider = manifest.contributes.inspectorProviders!.find(entry => entry.id === 'spline-connector')!;
    const product = manifest.contributes.products!.find(entry => entry.components.some(component => component.componentId === 'spline-connector'))!;
    const components = structuredClone(product.components).map(component => ({ ...component, definitionAvailable: true }));
    components.find(component => component.componentId === 'spline-connector')!.data.foxholeKey = 'unavailable-connector';
    const request = projectNixieInspectorSubjectV1({ entityId: 'missing', revision: 1, components }, manifest.id, connectorProvider);
    const before = structuredClone(request);
    const result = inspectFoxholeSceneV2SplineConnector(request);
    validateNixieInspectorResultV1(result, connectorProvider, manifest.contributes.components!.components, request);
    assert.deepEqual(request, before);
    assert.equal(result.components[0]!.fields.find(field => field.path[0] === 'foxholeKey')!.readOnly, true);
    assert.equal(result.components[0]!.fields.find(field => field.path[0] === 'foxholeKey')!.hidden, false);
});

for (const id of ['engineroomt2', 'engineroomt3']) {
    test(id + ' offers one engine-room power connection while leaving defense and stair slots available', () => {
        const options = inspect(id, { modification: { selections: [{ slotId: 'BackModSlot', variantId: 'powerconnection' }] } })
            .components.find(c => c.componentId === 'modification')!.fields[0]!.choices!.options;
        const has = (slotId: string, variantId: string) => options.some(o => o.value && typeof o.value === 'object'
            && !Array.isArray(o.value) && o.value.slotId === slotId && o.value.variantId === variantId);
        assert.ok(has('BackModSlot', 'powerconnection'));
        for (const side of ['Front', 'Left', 'Right']) assert.equal(has(side + 'ModSlot', 'powerconnection'), false);
        assert.ok(has('FrontDefenseModSlot', 'sandbags'));
        assert.ok(has('RightFortStairsModSlot', 'stairs'));
    });
}

test('assembly picker filters by faction without losing details for previously saved recipes', () => {
    const options = (faction: string) => inspect('facilityvehiclefactory1', {}, faction).components
        .find(component => component.componentId === 'production-order')!.fields[0]!.choices!.options;
    const find = (faction: string, name: string) => options(faction).find(choice => choice.label.includes(name))?.details;
    const warden = 'Dunne Leatherback';
    const colonial = 'Salva';
    assert.equal(find('all', warden)?.omitFromPicker, undefined);
    assert.equal(find('c', warden)?.omitFromPicker, true);
    assert.equal(find('c', warden)?.sections?.length, 2);
    assert.equal(find('w', warden)?.omitFromPicker, undefined);
    assert.equal(find('c', colonial)?.omitFromPicker, undefined);
    assert.equal(find('w', colonial)?.omitFromPicker, true);
    assert.equal(find('c', 'Material Pallet')?.omitFromPicker, undefined);
});

test('assembly recipe previews retain catalog punctuation and distinguish crates', () => {
    const choices = (id: string) => inspect(id).components
        .find(component => component.componentId === 'production-order')!.fields[0]!.choices!.options;
    const bluefin = choices('facilityvehiclefactory3').find(option => option.label === 'BMS - Bluefin');
    assert.ok(bluefin?.details?.sections?.find(section => section.title === 'Outputs')?.rows
        .some(row => row.label === 'BMS - Bluefin' && row.unit === undefined));
    const aircraft = choices('facilityvehiclefactory2').find(option => option.label === 'Daimon aK-5 “Harpy”');
    assert.ok(aircraft?.details?.sections?.find(section => section.title === 'Outputs')?.rows
        .some(row => row.label === 'Daimon aK-5 “Harpy” (Crate)' && row.unit === 'crates'));
});

test('Inspector catalog text follows the shared locale while IDs and wiki targets remain canonical', () => {
    const english = inspect('facilityrefinery1', {}, undefined, 'en');
    const french = inspect('facilityrefinery1', {}, undefined, 'fr-CA');
    assert.equal(french.layout?.summary?.title, 'Usine de Matériaux');
    assert.notEqual(french.layout?.summary?.title, english.layout?.summary?.title);
    assert.deepEqual(french.layout?.summary?.link, english.layout?.summary?.link);
    assert.equal(french.layout?.summary?.identifier, '#facilityrefinery1');
    const recipes = (result: ReturnType<typeof inspect>) => result.components.find(component => component.componentId === 'production-order')!.fields[0]!.choices!.options;
    assert.deepEqual(recipes(french).map(option => option.value), recipes(english).map(option => option.value));
    assert.ok(recipes(french).some((option, index) => option.label !== recipes(english)[index]!.label));
    assert.equal(inspect('facilityrefinery1', {}, undefined, 'ja').layout?.summary?.title, english.layout?.summary?.title);
    assert.equal(inspect('facilitypipe', {}, undefined, 'fr').layout?.summary?.title, 'Pipeline');
});

test('published structure color choices declare swatches without changing saved color values', () => {
    let count = 0;
    for (const [assetId, asset] of Object.entries(assets)) {
        const colors = Object.keys(asset.colorVariants);
        if (!colors.length) continue;
        const choices = inspect(assetId).components.find(component => component.componentId === 'appearance')
            ?.fields.find(field => field.path[0] === 'colorHex')?.choices?.options;
        assert.deepEqual(choices?.map(option => [option.value, option.swatch]), colors.map(hex => [hex, `#${hex}`]));
        count += colors.length;
    }
    assert.ok(count > 0);
});
test('swatch labels retain the native neutral and named color vocabulary', () => {
    for (const [hex, name] of [['000000', 'Black'], ['ffffff', 'White'], ['808080', 'Gray'], ['c0c0c0', 'Silver'], ['b04040', 'Red'], ['4080c0', 'Blue'], ['c2a878', 'Tan']]) {
        assert.equal(foxholeColorLabel(hex!), name);
    }
});

test('structures without appearance declare defaults for shared appearance editing', () => {
    const data = { asset: { catalogId: 'foxhole.structures', assetId: 'engineeringcenter' }, modification: { selections: [] },
        cargo: { items: [] }, 'production-order': { orders: [] }, 'socket-attachments': { attachments: [] } };
    const subject = { entityId: 'fixture', revision: 1, components: Object.entries(data).map(([componentId, value]) =>
        ({ ownerId: manifest.id, componentId, version: 1, definitionAvailable: true, data: value })) };
    const request = projectNixieInspectorSubjectV1(subject, manifest.id, provider);
    const result = inspectFoxholeSceneV2Structure(request);
    validateNixieInspectorResultV1(result, provider, manifest.contributes.components!.components, request);
    assert.deepEqual(result.components.find(component => component.componentId === 'appearance')?.initialData, {});
});

test('modification faces read clockwise from the front', async () => {
    const { modificationFace } = await import('../src/scene-v2-inspector.ts');
    const names = ['Back','BackLeft','BackRight','Front','FrontLeft','FrontRight','Left','Right'];
    assert.deepEqual(names.map(n => modificationFace(n+'DefenseModSlot')).sort((a,b) => a.order-b.order).map(f => f.text),
        ['Front Defense','Front Right Defense','Right Defense','Back Right Defense','Back Defense',
            'Back Left Defense','Left Defense','Front Left Defense']);
    assert.equal(modificationFace('BPTrenchConnectorRoofModSlot').text, 'Trench Connector Roof');
    assert.ok(modificationFace('AngleDefenseModSlot').order < modificationFace('RightDefenseModSlot').order);
    assert.ok(modificationFace('RightFrontModSlot').order < modificationFace('RightBackModSlot').order);
});

test('every authored bunker doorway follows its own trench attachment', () => {
    const base = { ownerId: manifest.id, version: 1, definitionAvailable: true };
    let count = 0;
    for (const [assetId, asset] of Object.entries(assets)) {
        for (const [slotId, slot] of Object.entries(asset.modifications ?? {})) {
            if (!slot.variants.door) continue;
            count++;
            const localSocketName = slot.linkedSocketNames![0]!;
            for (const [other, targetSocketName, trench] of [
                ['trencht1', 'TrenchCommon:FrontSocket', true],
                ['trenchconnectort2', 'TrenchConnectorCommon:BackSocket', true],
                ['trenchintt3', 'TrenchIntCommon:LeftSocket', true],
                ['fortt2', 'FortCommon:FrontFortSocket', false],
                ['fortcornert1', 'FortCornerCommonSockets:AngleFortSocket', false],
            ] as const) {
                const request = projectNixieInspectorSubjectV1({ entityId: 'a', revision: 1, components: [
                    { ...base, componentId: 'asset', data: { catalogId: 'foxhole.structures', assetId } },
                    { ...base, componentId: 'modification', data: { selections: [] } },
                    { ...base, componentId: 'socket-attachments', data: { attachments: [
                        { localSocketName, targetEntityId: 'b', targetSocketName },
                    ] } },
                ] }, manifest.id, provider);
                request.related = { entities: [{ entityId: 'b', revision: 1, components: [
                    other === 'trenchconnectort2'
                        ? { ...base, componentId: 'spline-connector', data: { foxholeKey: other } }
                        : { ...base, componentId: 'asset', data: { catalogId: 'foxhole.structures', assetId: other } },
                ] }], truncated: false };
                const options = inspectFoxholeSceneV2Structure(request).components
                    .find(c => c.componentId === 'modification')!.fields[0]!.choices!.options;
                const doors = options.flatMap(({ value }) => value && typeof value === 'object'
                    && !Array.isArray(value) && value.variantId === 'door' ? [value.slotId] : []);
                assert.deepEqual(doors, trench ? [slotId] : [], [assetId, slotId, other].join(' '));
                for (const [id, linked] of Object.entries(asset.modifications)) {
                    if (!linked.linkedSocketNames?.includes(localSocketName)) continue;
                    for (const variantId of ['firingport', 'powerconnection', 'sandbags', 'kitchen']) {
                        if (!linked.variants[variantId] || (variantId === 'kitchen' && asset.tier === 1)) continue;
                        const visible = options.some(({ value }) => value && typeof value === 'object'
                            && !Array.isArray(value) && value.slotId === id && value.variantId === variantId);
                        assert.equal(visible, trench, [assetId, id, variantId, other].join(' '));
                    }
                }
            }
        }
    }
    assert.ok(count > 100);
});
