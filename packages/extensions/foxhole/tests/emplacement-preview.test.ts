import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRuntimeCatalog } from '../../../../extensions/foxhole-planner/build/runtime-catalog.mjs';
import { loadPlannerCatalog } from '../../../../extensions/foxhole-planner/build/prepare-catalog-input.mjs';
import { collectFoxholeInvalidPlacements } from '../../../../extensions/foxhole-planner/src/structure-placement.ts';
import { prepareFoxholePreviewAssets, readFoxholeMapObstacles, readFoxholePreviewAssetsVersion } from '../app/utils/scene-v2-preview-assets.ts';

test('map obstruction data keeps dedicated floors and leaves interaction boxes to the editor', async t => {
    const { bytes, receipt } = buildRuntimeCatalog((await loadPlannerCatalog()).bytes);
    (await prepareFoxholePreviewAssets({
        generationHash: 'map-obstacles',
        readProductCatalog: async () => ({ baseUrl: '', sha256: receipt.sha256, text: bytes.toString() }),
    }))();
    t.after(async () => (await prepareFoxholePreviewAssets(null))());
    const floors = readFoxholeMapObstacles();
    assert.equal(readFoxholeMapObstacles(), floors);
    assert.ok(readFoxholePreviewAssetsVersion().get('villagewsmallg1')?.footprintPolygons?.length);
    assert.equal(floors.has('villagewsmallg1'), false);
    assert.equal(floors.has('townbase3'), false);
    assert.ok(floors.get('aircraftrunwayt1')?.footprintPolygons?.length);
    (await prepareFoxholePreviewAssets(null))();
    assert.equal(readFoxholeMapObstacles().size, 0);
});

test('editor preview allows one seated gun and flags overlapping copies on every emplacement tier', async t => {
    const { bytes, receipt } = buildRuntimeCatalog((await loadPlannerCatalog()).bytes);
    const activate = await prepareFoxholePreviewAssets({
        generationHash: 'test',
        readProductCatalog: async () => ({ baseUrl: '', sha256: receipt.sha256, text: bytes.toString() }),
    });
    activate();
    t.after(async () => (await prepareFoxholePreviewAssets(null))());
    const assets = readFoxholePreviewAssetsVersion();
    const entity = (entityId: string, assetId: string, x = 0) => ({
        entityId, revision: 1, components: [
            { ownerId: 'nixie.foxhole-planner', componentId: 'asset', version: 1, definitionAvailable: true,
                data: { assetId, catalogId: 'foxhole.structures' } },
            { ownerId: 'nixie.core', componentId: 'transform', version: 1, definitionAvailable: true,
                data: { x, y: 0, rotation: 0, scaleX: 1, scaleY: 1 } },
        ],
    });
    const guns = [...assets].filter(([, asset]) => asset.isEmplacedWeapon);
    assert.ok(guns.some(([id]) => id === 'emplacedaaw'));
    for (const tier of [1, 2, 3]) {
        const pit = entity('pit', 'trenchempt' + tier);
        assert.ok(assets.get('trenchempt' + tier)?.supportsEmplacedStructures);
        for (const [id] of guns) {
            const seated = [pit, entity('first', id)];
            assert.equal(collectFoxholeInvalidPlacements(seated, assets).size, 0, id);
            assert.deepEqual(collectFoxholeInvalidPlacements([...seated, entity('second', id, 1)], assets),
                new Set(['first', 'second']), id);
            assert.equal(collectFoxholeInvalidPlacements([...seated, entity('second', id, 3200)], assets).size, 0, id);
        }
    }
});
