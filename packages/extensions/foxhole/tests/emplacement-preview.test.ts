import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRuntimeCatalog } from '../../../../extensions/foxhole-planner/build/runtime-catalog.mjs';
import { loadPlannerCatalog } from '../../../../extensions/foxhole-planner/build/prepare-catalog-input.mjs';
import { collectFoxholeInvalidPlacements } from '../../../../extensions/foxhole-planner/src/structure-placement.ts';
import { prepareFoxholePreviewAssets, readFoxholePreviewAssetsVersion } from '../app/utils/scene-v2-preview-assets.ts';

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
