import assert from 'node:assert/strict';
import test from 'node:test';
import rawManifest from '../public/foxhole/assets/manifest.v1.json' with { type: 'json' };
import {
    foxholeManifestSchema,
    getFoxholeManifest,
    getFoxholeManifestLocalizationMap,
    getFoxholeManifestRevision,
    installFoxholeManifest,
    prepareFoxholeManifest,
} from '../app/plugins/foxhole/nixie/manifest.ts';
import { getFoxholeProductionIndex } from '../app/plugins/foxhole/nixie/production/index.ts';
import { LegacyPlanImporter } from '../app/plugins/foxhole/legacy/plan-importer.ts';
import { installFoxholeAssetLocations } from '../app/plugins/foxhole/nixie/asset-locations.ts';
import { getFoxholeLegacyStructureCatalog, resolveFoxholeLegacyOverlayIcon, resolveFoxholeLegacyProductionOutputs } from '../app/plugins/foxhole/nixie/legacy-asset-catalog.ts';
import { resolveFoxholeProductionOverlayOutputs } from '../app/plugins/foxhole/nixie/production/overlay-outputs.ts';

test('legacy production overlays follow the active recipes and structure power across generations', () => {
    const sources = rawManifest.assets.filter(asset => (asset.powerGridInfo?.powerDelta ?? 0) > 0
        && asset.conversionEntries?.length);
    assert.ok(sources.length);
    let checked = 0;
    try {
        const index = getFoxholeProductionIndex('/foxhole/assets/');
        const power = Object.fromEntries(Object.values(getFoxholeLegacyStructureCatalog().structureByKey)
            .map(asset => [asset.id, asset.powerGridInfo?.powerDelta]));
        for (const [id, recipe] of Object.entries(index.recipeById)) {
            assert.deepEqual(resolveFoxholeLegacyProductionOutputs(id),
                resolveFoxholeProductionOverlayOutputs(recipe, power[recipe.sourceStructureId]), id);
            checked++;
        }
        assert.ok(checked > 0);
        let inherited = 0;
        for (const source of sources) {
            installFoxholeManifest({ ...rawManifest, assets: [source] });
            const recipes = Object.entries(getFoxholeProductionIndex('/foxhole/assets/').recipeById)
                .filter(([id, recipe]) => recipe.sourceType === 'structure'
                    && resolveFoxholeLegacyProductionOutputs(id).some(entry => entry.channel === 'power'));
            installFoxholeManifest({ ...rawManifest, assets: [{ ...source, powerGridInfo: { ...source.powerGridInfo, powerDelta: 0 } }] });
            for (const [id, recipe] of recipes) {
                // Only inherited power disappears. An explicit recipe override still applies.
                assert.deepEqual(resolveFoxholeLegacyProductionOutputs(id), resolveFoxholeProductionOverlayOutputs(recipe, 0), id);
                if (!recipe.powerDelta) inherited++;
            }
            installFoxholeManifest({ ...rawManifest, assets: [{ ...source, conversionEntries: [] }] });
            for (const [id] of recipes) assert.deepEqual(resolveFoxholeLegacyProductionOutputs(id), [], id);
        }
        assert.ok(inherited > 0);
    } finally {
        installFoxholeManifest(null);
    }
});

test('the bundled import manifest owns its validated data across bases and later fallback loads', () => {
    installFoxholeAssetLocations(null);
    installFoxholeManifest(null);
    const base = '/foxhole/assets/';
    const objects = new WeakSet<object>();
    const visit = (value: unknown, check: (object: object) => void) => {
        if (value === null || typeof value !== 'object') return;
        check(value);
        for (const child of Object.values(value)) visit(child, check);
    };
    try {
        const original = foxholeManifestSchema.parse(rawManifest);
        visit(rawManifest, value => objects.add(value));
        visit(original, value => objects.add(value));
        const first = getFoxholeManifest(base);
        assert.equal(getFoxholeManifest(base), first);
        assert.deepEqual(first, original);
        visit(first, value => assert.equal(objects.has(value), false));
        first.assets[0]!.name.fallback = 'Edited';
        first.localizations[0]!.strings.example = 'Edited';
        const alternate = getFoxholeManifest('/custom/assets/');
        assert.deepEqual(alternate.assets[0]!.name, original.assets[0]!.name);
        assert.deepEqual(alternate.localizations, original.localizations);
        installFoxholeManifest(null);
        assert.deepEqual(getFoxholeManifest(base), original);
    } finally {
        installFoxholeManifest(null);
    }
});

test('prepared generations validate once and isolate input, rebased URLs, localization and reactivation', t => {
    const base = '/foxhole/assets/';
    const alternate = '/custom/assets/';
    const hospital = rawManifest.assets.find(asset => asset.id === 'hospital')!;
    const road = structuredClone(rawManifest.assets.find(asset => asset.id === 'facilityroad')!);
    const stockpile = { quantity: 2 };
    const selected = {
        ...rawManifest,
        assets: [{
            ...hospital,
            icons: { default: base + 'test.webp' },
            stockpiles: [{ componentName: 'stockpile', configs: [{ entryType: 'Items', quantityOverrides: [stockpile] }] }],
        }, road],
        shared: {},
        localizations: [{ locale: 'en', strings: { example: 'Original' } }],
    };
    const revision = getFoxholeManifestRevision();
    // Some host Zod versions bind parse on first access. Node's mock tracker
    // inspects the descriptor directly and cannot wrap the unbound getter.
    assert.equal(typeof foxholeManifestSchema.parse, 'function');
    const parse = t.mock.method(foxholeManifestSchema, 'parse');
    try {
        const activate = prepareFoxholeManifest(selected);
        selected.assets[0]!.icons!.default = '/changed.webp';
        selected.localizations[0]!.strings.example = 'Changed';
        stockpile.quantity = 3;
        const mesh = road.renderLayers!.find(layer => layer.ns)!.ns!.body;
        const coordinate = mesh.positions[0];
        mesh.positions[0] = 123456;
        assert.equal(getFoxholeManifestRevision(), revision);
        activate();
        const first = getFoxholeManifest(base);
        assert.equal(getFoxholeManifest(base), first);
        assert.equal(first.assets[0]!.icons!.default, base + 'test.webp');
        assert.deepEqual(first.assets[0]!.stockpiles![0]!.configs[0]!.quantityOverrides, [{ quantity: 2 }]);
        assert.equal(first.assets[1]!.renderLayers!.find(layer => layer.nativeSurface)!.nativeSurface!.body.positions[0], coordinate);
        assert.equal(getFoxholeManifestLocalizationMap(base).example, 'Original');
        const index = getFoxholeProductionIndex(base);
        assert.equal(index, getFoxholeProductionIndex(base));
        first.assets[0]!.icons!.default = '/modified.webp';
        first.localizations[0]!.strings.example = 'Modified';
        first.assets[0]!.name.fallback = 'Modified';
        const other = getFoxholeManifest(alternate);
        assert.equal(other.assets[0]!.icons!.default, alternate + 'test.webp');
        assert.notEqual(other.assets[0]!.name.fallback, 'Modified');
        assert.equal(getFoxholeManifestLocalizationMap(alternate).example, 'Original');
        installFoxholeAssetLocations(path => 'https://assets.example/' + path);
        activate();
        assert.equal(getFoxholeManifest(base).assets[0]!.icons!.default, 'https://assets.example/test.webp');
        assert.equal(getFoxholeManifestLocalizationMap(base).example, 'Original');
        assert.notEqual(getFoxholeProductionIndex(base), index);
        assert.equal(parse.mock.callCount(), 1);

        const active = getFoxholeManifest(base);
        assert.throws(() => prepareFoxholeManifest({ ...selected, schemaVersion: 'invalid' }));
        assert.throws(() => installFoxholeManifest({ ...selected, source: {} }));
        assert.equal(getFoxholeManifest(base), active);
        assert.equal(getFoxholeManifestRevision(), revision + 2);
    } finally {
        installFoxholeAssetLocations(null);
        installFoxholeManifest(null);
    }
});

test('legacy import keeps recipes with the catalogs it started with across generation switches', async () => {
    const factory = rawManifest.assets.find(asset => asset.id === 'facilityrefinery1')!;
    const recipe = factory.conversionEntries![0]!;
    const save = {
        version: '1.0.5',
        name: 'Recipes',
        entities: [{ id: 1, key: 'materials_factory', x: 0, y: 0, selectedProduction: recipe.id }],
    };
    try {
        installFoxholeManifest({ ...rawManifest, assets: [factory] });
        const original = new LegacyPlanImporter();
        const repeated = new LegacyPlanImporter();
        installFoxholeManifest({ ...rawManifest, assets: [{ ...factory, conversionEntries: [] }] });
        const updated = new LegacyPlanImporter();
        const first = (await original.importSave(save)).boardSnapshots[0]!.state;
        assert.deepEqual(first.productionOrders, [{
            recipeId: `structure:facilityrefinery1:recipe:${recipe.id}`, parent: false, cycles: null, label: null,
        }]);
        assert.deepEqual((await repeated.importSave(save)).boardSnapshots[0]!.state.productionOrders, first.productionOrders);
        assert.equal((await updated.importSave(save)).boardSnapshots[0]!.state.productionOrders, undefined);
    } finally {
        installFoxholeManifest(null);
    }
});

test('legacy production icons and modification textures follow the accepted catalog generation', () => {
    const forge = () => getFoxholeLegacyStructureCatalog().assetByKey.facilityrefinery1
        ?.modificationSlotById.UpgradeSlotComponent?.variantById.forge?.textureUrl;
    const truck = 'types/vehicles/truckmobilityc/truckmobilityc.icon.default.webp';
    const material = 'types/items/facilitymaterials1/facilitymaterials1.icon.default.webp';
    const modification = 'types/structures/facilityrefinery1/modifications/forge/forge.texture.webp';
    try {
        assert.equal(resolveFoxholeLegacyOverlayIcon('TruckMobilityC'), `/foxhole/assets/${truck}`);
        assert.equal(forge(), `/foxhole/assets/${modification}`);
        for (const generation of ['a', 'b']) {
            installFoxholeAssetLocations(path => `https://assets.example/${generation}/${path}`);
            installFoxholeManifest(rawManifest);
            assert.equal(resolveFoxholeLegacyOverlayIcon('TruckMobilityC'), `https://assets.example/${generation}/${truck}`);
            assert.equal(resolveFoxholeLegacyOverlayIcon('FacilityMaterials1'), `https://assets.example/${generation}/${material}`);
            assert.equal(forge(), `https://assets.example/${generation}/${modification}`);
        }
    } finally {
        installFoxholeAssetLocations(null);
        installFoxholeManifest(null);
    }
});
