import assert from 'node:assert/strict';
import test from 'node:test';
import assets from '../../../../../extensions/foxhole-planner/src/scene-v2-assets-node.ts';
import { aggregateFoxholeEcsResources } from '../../../../../extensions/foxhole-planner/src/resource-statistics.ts';
import { getFoxholeStructureCatalog } from '../../app/plugins/foxhole/nixie/catalog.ts';
import { sanitizeFoxholeModificationSelections } from '../../app/plugins/foxhole/nixie/structure-mod-availability.ts';
import { resolveFoxholeStructureLiquidCapacity, resolveFoxholeLiquidCapacityKind, accumulateFoxholeLiquidCapacity, createEmptyFoxholeLiquidCapacityBreakdown } from '../../app/plugins/foxhole/nixie/liquid-capacity.ts';
import { resolveFoxholePowerDeltaMw, accumulateFoxholeFacilityPower, createEmptyFoxholeFacilityPowerBreakdown } from '../../app/plugins/foxhole/nixie/facility-power.ts';
import { resolveFoxholeMaintenanceSupplyDrain, resolveFoxholeMaintenanceSuppliesForInterval } from '../../app/plugins/foxhole/nixie/maintenance-supplies.ts';
import type { NixieComponentEntitySnapshotV1 } from '@nixiejs/extension-sdk';

const catalog = getFoxholeStructureCatalog('/foxhole/assets/');
const quantities = (source: Record<string, { quantity: number; }>) => Object.fromEntries(Object.entries(source).map(([id, resource]) => [id, resource.quantity]));

test('SDK structure and modification costs match the bundled resolved catalog', () => {
    for (const asset of catalog.assets) {
        const sdk = assets[asset.foxholeKey]!;
        assert.ok(sdk, asset.foxholeKey);
        assert.deepEqual(sdk.statistics!.cost, quantities(catalog.structureByKey[asset.foxholeKey]!.totalCost ?? asset.cost), asset.foxholeKey);
        for (const slot of asset.modificationSlots) {
            for (const variant of slot.variants) {
                assert.deepEqual(sdk.statistics!.modificationCosts[slot.id]?.[variant.id], quantities(variant.cost), `${asset.foxholeKey}/${slot.id}/${variant.id}`);
            }
        }
    }
});

test('ECS liquid, power, maintenance and construction totals match bundled scope rules', () => {
    const entities: NixieComponentEntitySnapshotV1[] = [];
    const costs = new Map<string, number>();
    const liquid = createEmptyFoxholeLiquidCapacityBreakdown();
    const power = createEmptyFoxholeFacilityPowerBreakdown();
    let maintenance = 0;
    let missing = 0;
    let modificationCount = 0;
    for (const asset of catalog.assets) {
        const structure = catalog.structureByKey[asset.foxholeKey]!;
        const choices = Object.fromEntries(asset.modificationSlots.flatMap(slot => slot.variants[0] ? [[slot.id, slot.variants[0].id]] : []));
        const selected = sanitizeFoxholeModificationSelections(asset, choices, {
            buildSockets: structure.buildSockets, socketAttachments: {}, sceneNodes: [], nodeId: asset.foxholeKey,
        });
        const selections = Object.entries(selected).map(([slotId, variantId]) => ({ slotId, variantId }));
        modificationCount += selections.length;
        entities.push({ entityId: asset.foxholeKey, revision: 1, components: [
            { ownerId: 'nixie.foxhole-planner', componentId: 'asset', version: 1, definitionAvailable: true, data: { assetId: asset.foxholeKey } },
            { ownerId: 'nixie.foxhole-planner', componentId: 'modification', version: 1, definitionAvailable: true, data: { selections } },
        ] });
        const modificationCosts = selections.map(({ slotId, variantId }) => asset.modificationSlotById[slotId]!.variantById[variantId]!.cost);
        let published = false;
        for (const source of [structure.totalCost ?? structure.cost, ...modificationCosts]) {
            for (const [id, resource] of Object.entries(source)) {
                if (!Number.isFinite(resource.quantity) || resource.quantity <= 0) {
                    continue;
                }
                published = true;
                const key = id.trim().toLowerCase();
                costs.set(key, (costs.get(key) ?? 0) + resource.quantity);
            }
        }
        if (!published) {
            missing += 1;
        }
        accumulateFoxholeLiquidCapacity(liquid, resolveFoxholeStructureLiquidCapacity({ foxholeKey: asset.foxholeKey, codeName: structure.codeName,
            legacyKey: structure.legacyKey, liquidCapacity: structure.liquidCapacity }), resolveFoxholeLiquidCapacityKind(asset.foxholeKey, structure.codeName, structure.legacyKey));
        accumulateFoxholeFacilityPower(power, resolveFoxholePowerDeltaMw(structure.powerGridInfo?.powerDelta));
        maintenance += resolveFoxholeMaintenanceSupplyDrain(structure);
    }
    assert.ok(modificationCount > 0);
    const before = structuredClone(entities);
    for (const interval of [900, 3600, 259200]) {
        const actual = aggregateFoxholeEcsResources(entities, assets, interval);
        assert.deepEqual(actual.liquid, liquid);
        assert.deepEqual(actual.power, power);
        assert.equal(actual.maintenanceSupplies, resolveFoxholeMaintenanceSuppliesForInterval(maintenance, interval));
        assert.equal(actual.missingCostCount, missing);
        assert.deepEqual(actual.costs, [...costs].map(([resourceId, quantity]) => ({ resourceId, quantity })).sort((a, b) => a.resourceId.localeCompare(b.resourceId)));
    }
    assert.deepEqual(entities, before);
});
