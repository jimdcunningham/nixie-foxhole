import assert from 'node:assert/strict';
import test from 'node:test';
import { readNixieCoreTransformV2 } from '@nixiejs/extension-sdk/scene-v2';
import type { NixieSceneV2DocumentV1 } from '@nixiejs/extension-sdk/scene-v2';
import type { BoardNodeSnapshot } from '#nixie/plugins/nixie/board/types/node.ts';
import { convertNixieSceneV1ToV2 } from '#nixie-internal/desktop-extensions/scene-v2-conversion.ts';
import { assets } from '../../../../../extensions/foxhole-planner/build/catalog-node.ts';
import { foxholeFoundationSupportPoseRole } from '../../../../../extensions/foxhole-planner/src/structure-placement.ts';
import { LEGACY_PLAN_BUILDING_KEY_MAP } from '../../app/plugins/foxhole/legacy/plan-building-key-map.ts';
import { LegacyPlanImporter } from '../../app/plugins/foxhole/legacy/plan-importer.ts';
import { buildLegacyPlanLayerRoots } from '../../app/plugins/foxhole/legacy/plan-layer-roots.ts';
import { convertFoxholePlanNodeToV2 } from '../../app/plugins/foxhole/nixie/scene-v2-conversion.ts';
import { recoverLegacyElevations } from '../../app/plugins/foxhole/nixie/legacy-attachment-repair.ts';
import { applyFoxholePlanElevations } from '../../app/plugins/foxhole/nixie/plan-elevations.ts';
import { convertLegacyPlanScene } from '../../app/plugins/foxhole/legacy/plan-scene-v2.ts';

const catalog = new Map(Object.entries(assets));
const importer = new LegacyPlanImporter();

test('the first native plan write already has the foundation-supported height', async () => {
    const { boardSnapshots, upgradedSave } = await importer.importSave({ version: '1.0.5', entities: [
        { id: 1, key: 'foundation_2x2', x: 160, y: 160, rotation: 0 },
        { id: 2, key: 'diesel_power_plant', x: 160, y: 160, rotation: 0 },
    ] });
    const roots = buildLegacyPlanLayerRoots(upgradedSave, boardSnapshots);
    const { legacy } = await convert(['foundation_2x2', 'diesel_power_plant']);
    const [expected] = recoverLegacyElevations(snapshots(legacy), catalog);
    assert.ok(expected);
    const { content } = convertLegacyPlanScene(roots);
    assert.equal(content.entities.some(entity => entity.components.some(c =>
        c.ownerId === 'nixie.core' && c.componentId.startsWith('legacy-source'))), false);
    const facility = snapshots(content).find(entity => entity.entityId === expected.entityId);
    assert.ok(facility);
    assert.equal(readNixieCoreTransformV2(facility)?.position.z, expected.elevation);
});

test('a locked imported layer uses its original placements without serializing its recovery state', async () => {
    const { boardSnapshots, upgradedSave } = await importer.importSave({
        version: '1.0.5', layers: [{ id: 8, name: 'Deck', locked: true }],
        entities: [
            { id: 1, key: 'foundation_2x2', x: 160, y: 160, rotation: 0, layer: 8 },
            { id: 2, key: 'diesel_power_plant', x: 160, y: 160, rotation: 0, layer: 8 },
        ],
    });
    const roots = buildLegacyPlanLayerRoots(upgradedSave, boardSnapshots);
    const legacy = convertNixieSceneV1ToV2(roots, {
        transformVersion: 2, nodeConverters: [convertFoxholePlanNodeToV2],
    });
    const [expected] = recoverLegacyElevations(snapshots(legacy.content), catalog);
    assert.ok(expected);
    const layer = roots.find(root => root.id === 'legacy-layer-8')!;
    assert.equal(layer.state.locked, true);
    // Opaque input above the recovery limit must not block a native import.
    layer.state.unused = 'x'.repeat(40_000);
    const { content } = convertLegacyPlanScene(roots);
    const facility = snapshots(content).find(entity => entity.entityId === expected.entityId)!;
    assert.equal(readNixieCoreTransformV2(facility)?.position.z, expected.elevation);
    assert.ok(content.entities.some(e => e.components.some(c => c.componentId === 'locking' && c.data.locked)));
});

async function convert(keys: string[], version = '1.0.5') {
    const { boardSnapshots, upgradedSave } = await importer.importSave({ version, entities: keys.map((key, index) => ({
        id: index + 1, key, x: 160, y: 160, rotation: 0,
    })) });
    const roots = buildLegacyPlanLayerRoots(upgradedSave, boardSnapshots);
    const options = { transformVersion: 2, nodeConverters: [convertFoxholePlanNodeToV2] } as const;
    const nodesByEntityId = new Map<string, BoardNodeSnapshot>();
    const legacy = convertNixieSceneV1ToV2(roots, options).content;
    const { content } = convertNixieSceneV1ToV2(roots, { ...options, legacySource: { mode: 'external', nodesByEntityId } });
    return { content, legacy, nodesByEntityId };
}

function snapshots(content: NixieSceneV2DocumentV1) {
    return content.entities.map(entity => ({ ...entity, components: entity.components.map(component => ({
        ...component, definitionAvailable: true,
    })) }));
}

test('direct imports match the pinned catalog for every mapped support surface and facility', async () => {
    const keys = new Map(Object.entries(LEGACY_PLAN_BUILDING_KEY_MAP).map(([key, id]) => [id, key]));
    const decks: string[] = [], subjects: string[] = [];
    for (const [assetId, key] of keys) {
        const role = foxholeFoundationSupportPoseRole({ entityId: 'probe', revision: 0, components: [{
            ownerId: 'nixie.foxhole-planner', componentId: 'asset', version: 1, definitionAvailable: true, data: { assetId },
        }] }, catalog);
        if (role === 'neighbor') decks.push(key);
        if (role === 'subject') subjects.push(key);
    }
    assert.ok(subjects.length && decks.length);
    let supported = 0;
    for (const deck of decks) {
        const { legacy, content, nodesByEntityId } = await convert([deck, ...subjects]);
        const original = structuredClone(content);
        const expected = new Map(recoverLegacyElevations(snapshots(legacy), catalog).map(row => [row.entityId, row.elevation]));
        supported += expected.size;
        const elevated = applyFoxholePlanElevations(content, nodesByEntityId);
        for (const entity of snapshots(elevated)) {
            assert.equal(readNixieCoreTransformV2(entity)?.position.z, expected.get(entity.entityId) ?? 0, deck);
        }
        assert.deepEqual(content, original);
        assert.equal(applyFoxholePlanElevations(elevated, nodesByEntityId), elevated);
    }
    assert.ok(supported > 0);
});

test('a facility without a deck stays on the ground and prior edits remain untouched', async () => {
    const lone = await convert(['diesel_power_plant'], '1.0.4');
    assert.equal(applyFoxholePlanElevations(lone.content, lone.nodesByEntityId), lone.content);
    const { legacy, content: pair, nodesByEntityId } = await convert(['foundation_2x2', 'diesel_power_plant'], '1.0.4');
    const [expected] = recoverLegacyElevations(snapshots(legacy), catalog);
    assert.ok(expected);
    const lifted = snapshots(applyFoxholePlanElevations(pair, nodesByEntityId)).find(entity => entity.entityId === expected.entityId)!;
    assert.equal(readNixieCoreTransformV2(lifted)?.position.z, expected.elevation);
    pair.entities.find(entity => entity.entityId === expected.entityId)!.revision++;
    assert.equal(applyFoxholePlanElevations(pair, nodesByEntityId), pair);
});
