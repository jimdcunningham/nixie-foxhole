import assert from 'node:assert/strict';
import test from 'node:test';
import { LegacyPlanImporter } from '../../app/plugins/foxhole/legacy/plan-importer.ts';
import { buildLegacyPlanLayerRoots } from '../../app/plugins/foxhole/legacy/plan-layer-roots.ts';
import { convertNixieSceneV1ToV2 } from '#nixie-internal/desktop-extensions/scene-v2-conversion.ts';

function snapshot(id: number, type = 'container') {
    return { id: `legacy-${id}`, type, key: `Object ${id}`, state: { x: 12, y: 34, z: 0 }, children: [] };
}

test('preserves named, hidden, locked and empty layers and parents converted objects', () => {
    const roots = buildLegacyPlanLayerRoots({
        layers: [
            { id: 8, name: 'Hidden reference', visible: false, locked: true, zIndex: 3 },
            { id: 0, name: 'Base Layer', zIndex: 0 },
            { id: 4, name: 'Empty', zIndex: 2 },
        ],
        entities: [{ id: 1, layer: 0, sortOffset: 6 }, { id: 2, layer: 8, sortOffset: 3 }],
    }, [snapshot(1), snapshot(2, 'nixieUrlSprite')]);

    assert.deepEqual(roots.map(layer => [layer.key, layer.state.z, layer.children.map(child => child.id)]), [
        ['Base Layer', 0, ['legacy-1']], ['Empty', 2, []], ['Hidden reference', 3, ['legacy-2']],
    ]);
    assert.equal(roots[2]!.state.visible, false);
    assert.equal(roots[2]!.state.locked, true);
    assert.equal(roots[2]!.children[0]!.state.z, 3);

    const { content } = convertNixieSceneV1ToV2(roots, { transformVersion: 2 });
    const layers = content.entities.filter(entity => entity.components.some(component => component.componentId === 'layer'));
    assert.equal(layers.length, 3);
    const reference = layers.find(entity => entity.components.some(component =>
        component.componentId === 'identity' && component.data.name === 'Hidden reference'));
    assert.equal(reference?.components.find(component => component.componentId === 'visibility')?.data.visible, false);
    assert.equal(reference?.components.find(component => component.componentId === 'locking')?.data.locked, true);
    for (const entity of content.entities.filter(entity => !layers.includes(entity))) {
        const parentId = entity.components.find(component => component.componentId === 'hierarchy')?.data.parentId;
        assert.ok(layers.some(layer => layer.entityId === parentId));
    }
});

test('imports an unversioned Planner save without layer data into Base Layer', async () => {
    const imported = await new LegacyPlanImporter().importSave({
        entities: [{ id: 1, type: 'building', subtype: 'fortt1', x: 500, y: 500 }],
    });
    assert.equal(imported.upgradedSave.version, '1.0.5');
    assert.equal(imported.upgradedSave.layers, undefined);
    const roots = buildLegacyPlanLayerRoots(imported.upgradedSave, imported.boardSnapshots);
    assert.deepEqual(roots.map(root => [root.type, root.key, root.children.map(child => child.id)]), [
        ['layer', 'Base Layer', ['legacy-1']],
    ]);
});

test('uses Base Layer for missing tables, missing references and stale layer references', () => {
    const objects = [snapshot(1), snapshot(2)];
    const entities = [{ id: 1 }, { id: 2, layer: 99 }];
    const roots = buildLegacyPlanLayerRoots({ entities }, objects);
    assert.deepEqual(roots.map(root => [root.type, root.key, root.children]), [['layer', 'Base Layer', objects]]);

    const named = buildLegacyPlanLayerRoots({
        layers: [{ id: 7, name: 'Reference', visible: false, locked: true }],
        entities,
    }, objects);
    assert.deepEqual(named.map(root => [root.key, root.children.length]), [['Reference', 0], ['Base Layer', 2]]);

    const [empty] = buildLegacyPlanLayerRoots({}, []);
    assert.equal(empty?.key, 'Base Layer');
});
