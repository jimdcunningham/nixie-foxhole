import assert from 'node:assert/strict';
import test from 'node:test';
import type { NixieComponentEntitySnapshotV1 } from '@nixiejs/extension-sdk/scene-v2';
import assets from '../src/scene-v2-assets-node.ts';
import { createFoxholeInspectorRelationships } from '../src/scene-v2-inspector-relationships.ts';
import { createFoxholeSceneV2SplineProductData } from '../src/scene-v2-connector-products.ts';
import { renderFoxholeSceneV2Entity } from '../src/scene-v2-renderers.ts';

const actions = createFoxholeInspectorRelationships(assets);
for (const [from, to] of [['tankminespline', 'infantryminespline'], ['infantryminespline', 'tankminespline']] as const) {
    const component = { ownerId: 'nixie.foxhole-planner', version: 1, definitionAvailable: true };
    const path = createFoxholeSceneV2SplineProductData(from, assets[from]!.connector!);
    path.endX = 192;
    const subject: NixieComponentEntitySnapshotV1 = { entityId: 'field', revision: 1, components: [
        { ...component, componentId: 'asset', data: { assetId: from } },
        { ...component, componentId: 'spline-connector', data: path },
        { ...component, componentId: 'modification', data: { selections: [] } },
    ] };
    test('minefield conversion preserves the authored path from ' + from, () => {
        const action = actions({ contractVersion: 1, subject }, from).find(a => a.label === assets[to]!.label);
        assert.deepEqual(action?.patches?.find(p => p.componentId === 'spline-connector'),
            { componentId: 'spline-connector', set: { foxholeKey: to } });
    });
    test('saved minefield renders the selected upgrade over stale ' + from, () => {
        const saved = { ...subject, components: subject.components.map(c => c.componentId === 'asset'
            ? { ...c, data: { assetId: to } } : c) };
        const nodes = renderFoxholeSceneV2Entity(saved).spatial?.nodes;
        assert.equal(nodes?.length, 2);
        for (const node of nodes!) {
            assert.ok(node.kind === 'model-path');
            assert.equal(node.resourceId, assets[to]!.model!.resourceId);
        }
        assert.equal(path.foxholeKey, from);
    });
}
