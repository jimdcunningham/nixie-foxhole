import { resolveFoxholeSceneV2SplineAttachments } from '../src/scene-v2-attachments.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import type { NixieComponentEntitySnapshotV1 as Entity } from '@nixiejs/extension-sdk/scene-v2';
import assets from '../src/scene-v2-assets-node.ts';
import { isTrenchConnector } from '../src/trench-connector.ts';
import { resolveFoxholeSpatialSplineAttachments } from '../src/scene-v2-spatial-attachments.ts';
import { finalizeFoxholeSceneV2Transform } from '../src/scene-v2-transform-finalizer.ts';

const pose = (x: number, rotation = 0) => ({ x, y: 0, rotation, scaleX: 1, scaleY: 1 });
const component = (componentId: string, data: Entity['components'][number]['data']) => ({
    componentId, data, definitionAvailable: true, version: 1,
    ownerId: componentId === 'transform' ? 'nixie.core' : 'nixie.foxhole-planner',
});

function fixture(key: string, direct: boolean) {
    const data = { foxholeKey: key, startX: 0, startY: 0, endX: 160, endY: 0,
        startRotation: 0, endRotation: 0, startSocketName: 'BackSocket', endSocketName: 'FrontSocket',
        minLength: 80, maxLength: 256, minRadius: 0, maxRadius: 0, maxBuffer: 0, curveT: 1, blueprint: false,
        ...(direct ? { startAttachmentNodeId: 'left', startAttachmentSocketName: 'FrontSocket',
            endAttachmentNodeId: 'right', endAttachmentSocketName: 'BackSocket' } : {}) };
    const links = [
        { localSocketName: 'BackSocket', targetEntityId: 'left', targetSocketName: 'FrontSocket' },
        { localSocketName: 'FrontSocket', targetEntityId: 'right', targetSocketName: 'BackSocket' },
    ];
    const span = { entityId: 'span', revision: 1, components: [component('transform', pose(0)),
        component('asset', { assetId: key }), component('spline-connector', data),
        component('socket-attachments', { attachments: links })] };
    const hosts = links.map(({ localSocketName, targetEntityId, targetSocketName }, i) => ({
        entityId: targetEntityId, revision: 1, components: [component('transform', pose(i ? 320 : -160)),
            component('asset', { assetId: 'trencht1' }), component('socket-attachments', { attachments: [
                { localSocketName: targetSocketName, targetEntityId: 'span', targetSocketName: localSocketName },
            ] })],
    }));
    const context = { contractVersion: 1 as const, entities: [span, ...hosts] };
    return { span, hosts, context, data };
}

const keys = Object.keys(assets).filter(isTrenchConnector);
assert.ok(keys.length >= 4);
for (const key of keys) {
    test(key + ' preserves both sockets on host move and rotation', () => {
        for (const direct of [true, false]) {
            const { span, hosts, context, data } = fixture(key, direct);
            for (const [i, host] of hosts.entries()) {
                const role = i ? 'end' : 'start';
                for (const rotation of [0, .2]) {
                    const transform = pose(i ? 350 : -190, rotation);
                    const result = finalizeFoxholeSceneV2Transform({ contractVersion: 1, entityId: host.entityId,
                        context, interaction: rotation ? 'transform' : 'planar-translation', transform, snappingEnabled: false });
                    const patch = result.transaction?.operations.find(op => op.op === 'patch' && op.entityId === span.entityId && op.componentId === 'spline-connector');
                    assert.ok(patch?.op === 'patch' && !patch.unset && typeof patch.set?.[role + 'X'] === 'number');
                    host.components[0]!.data = transform;
                    host.revision++;
                    const spatial = resolveFoxholeSpatialSplineAttachments(span, data, context, assets);
                    assert.equal(spatial.endpointBindings[role]?.entityId, host.entityId);
                    assert.ok(Math.abs(spatial[`${role}Rotation`] - rotation) < 1e-6);
                }
            }
        }
    });
}

for (const key of keys) {
    test(key + ' follows reverse socket links in both projections without mutating saved data', () => {
        const { span, hosts, context, data } = fixture(key, false);
        const original = structuredClone(span);
        for (const [i, host] of hosts.entries()) {
            const role = i ? 'end' : 'start';
            const x = i ? 360 : -200;
            host.components[0]!.data = pose(x, .25);
            host.revision++;
            const planar = resolveFoxholeSceneV2SplineAttachments(span, data, context, assets);
            const spatial = resolveFoxholeSpatialSplineAttachments(span, data, context, assets);
            for (const plan of [planar, spatial]) {
                assert.ok(Math.abs(plan[`${role}X`] - (x + (i ? -160 : 160) * Math.cos(.25))) < 1e-6);
                assert.ok(Math.abs(plan[`${role}Rotation`] - .25) < 1e-6);
            }
            assert.equal(spatial.endpointBindings[role]?.entityId, host.entityId);
        }
        assert.deepEqual(span, original);
    });
}
