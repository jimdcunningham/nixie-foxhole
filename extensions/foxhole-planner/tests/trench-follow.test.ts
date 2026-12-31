import { collectFoxholeInvalidPlacements, createFoxholeCrossingReaders } from '../src/structure-placement.ts';
import { renderFoxholeSceneV2Entity } from '../src/scene-v2-renderers.ts';
import { FOXHOLE_SPATIAL_INVALID_COLOR } from '../src/scene-v2-tint.ts';
import { resolveFoxholeSceneV2SplineAttachments } from '../src/scene-v2-attachments.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import type { NixieComponentEntitySnapshotV1 as Entity } from '@nixiejs/extension-sdk/scene-v2';
import assets from '../src/scene-v2-assets-node.ts';
import { isTrenchConnector, isTrenchConnectorBuildSite } from '../src/trench-connector.ts';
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
test('only the end facing a buried connector closes, regardless of which piece owns the join', () => {
    const reader = createFoxholeCrossingReaders(() => true);
    for (const key of keys.filter(key => !isTrenchConnectorBuildSite(key))) {
        const parts = assets[key]!.model!.pathProfile!.parts;
        for (const ownership of ['direct', 'reverse', 'empty']) for (const index of [0, 1]) {
            const direct = ownership === 'direct';
            const { span, hosts, context, data } = fixture(key, direct);
            const neighbor = hosts[index]!;
            neighbor.components[1]!.data.assetId = key;
            neighbor.components.push(component('spline-connector', fixture(key, false).data));
            // Imported joins can have a single reverse socket, even at the front.
            const opposite = index ? 'start' : 'end';
            data[`${opposite}AttachmentNodeId`] = hosts[1 - index]!.entityId;
            data[`${opposite}AttachmentSocketName`] = index ? 'FrontSocket' : 'BackSocket';
            if (ownership === 'empty') {
                const end = index ? 'end' : 'start';
                data[`${end}AttachmentNodeId`] = '';
                data[`${end}AttachmentSocketName`] = '';
            }
            const links = span.components[3]!.data.attachments;
            assert.ok(Array.isArray(links));
            span.components[3]!.data.attachments = direct ? [] : [links[index]!];
            const original = structuredClone(span);
            assert.ok(reader.crossingSubject(span));
            for (const buried of [false, true, false]) {
                const mask = reader.roadCrossingAttachments(span, new Set(buried ? [neighbor.entityId] : []));
                const plan = renderFoxholeSceneV2Entity(span, { ...context,
                    settings: mask ? { 'nixie.scene.roadCrossingAttachments': mask } : {} });
                assert.ok(plan.root.kind === 'group');
                for (const [side, role] of ['wallback', 'wallfront'].entries()) {
                    const expected = buried && side === index;
                    const label = [key, role, ownership, index, buried].join(' ');
                    assert.equal(plan.root.children.some(n => n.id === 'trench-cap:' + role), expected, label);
                    assert.equal(plan.spatial?.nodes.some(n => n.kind === 'model-path'
                        && n.meshIndex === parts[role]!.meshIndex), expected, label);
                }
                assert.equal(plan.spatial?.groundCutouts?.length, 1);
            }
            assert.deepEqual(span, original);
        }
    }
});
test('connector roof and wall caps stay on construction joins in either attachment direction', () => {
    const key = 'trenchconnectort3';
    const parts = assets[key]!.model!.pathProfile!.parts;
    for (const direct of [true, false]) for (const index of [0, 1]) {
        const { span, hosts, context } = fixture(key, direct);
        hosts[index]!.components[1]!.data.assetId = 'trenchbuildsite';
        span.components.push(component('modification', { selections: [{ slotId: 'BPTrenchConnectorRoofModSlot', variantId: 'trenchroof' }] }));
        const plan = renderFoxholeSceneV2Entity(span, context);
        const has = (id: string) => plan.root.kind === 'group' && plan.root.children.some(node => node.id === 'trench-' + id);
        assert.equal(has('cap:wallback'), index === 0);
        assert.equal(has('cap:wallfront'), index === 1);
        for (const end of ['start', 'end']) {
            assert.equal(has('mod:BPTrenchConnectorRoofModSlot:trenchroof:' + end), end === (index ? 'end' : 'start'));
        }
        const cap = plan.spatial?.nodes.find(n => n.kind === 'model-path' && n.meshIndex === parts['piece-trencht3roofend']!.meshIndex);
        assert.ok(cap?.kind === 'model-path' && cap.instances?.length === 1);
    }
});
assert.ok(keys.length >= 4);
for (const key of keys) {
    test(key + ' keeps second-point turns and snaps through a recessed floor', () => {
        const {span, hosts, context, data} = fixture(key, false);
        for (const entity of [span, ...hosts]) entity.components = entity.components.filter(c => c.componentId !== 'socket-attachments');
        Object.assign(data, { startRotation: .2, endRotation: .5, endX: 155 });
        for (const phase of ['preview','commit'] as const) {
            const resolve = (x: number, z: number, snappingEnabled = true) => {
                const result = finalizeFoxholeSceneV2Transform({contractVersion:1,entityId:'span',context,
                    interaction:'placement',transform:pose(0), geometryGesture:{phase,handleId:'end',
                        worldPoint:{x,y:0,z},snappingEnabled,hoveredEntityIds:['right']}});
                const patch = result.transaction?.operations.find(op => op.op === 'patch' && op.componentId === 'spline-connector');
                return {...data,...(patch?.op === 'patch' ? patch.set : {})};
            };
            assert.equal(resolve(160,0).endAttachmentNodeId,'right');
            assert.equal(resolve(130,-51.2).endAttachmentNodeId,'right');
            assert.ok(Math.abs(resolve(160,-51.2).endRotation) < 1e-6);
            assert.equal(resolve(160,-51.2,false).endAttachmentNodeId,undefined);
            assert.ok(Math.abs(resolve(160,0,false).endRotation - .3) < 1e-6);
            assert.equal(resolve(160,-200).endAttachmentNodeId,undefined);
        }
    });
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

for (const key of keys) {
    test(key + ' updates stretch warnings in both directions without a span revision', () => {
        for (const direct of [true, false]) {
            const { span, hosts, context } = fixture(key, direct);
            const tint = (buried: boolean) => renderFoxholeSceneV2Entity(span, {
                ...context, settings: { 'nixie.scene.roadCrossing': buried },
            }).spatial?.modelMaterial?.color;
            for (const [i, host] of hosts.entries()) {
                for (const [buried, limit] of [[false, 256], [true, 640]] as const) {
                    for (const distance of [limit, limit + 1, limit - 1]) {
                        host.components[0]!.data = pose(i ? 160 + distance : -distance);
                        host.revision++;
                        assert.equal(tint(buried) === FOXHOLE_SPATIAL_INVALID_COLOR, distance > limit);
                    }
                }
                host.components[0]!.data = pose(i ? 320 : -160);
                host.revision++;
            }
        }
    });
}

test('endpoint-only links exempt their two hosts but not unrelated obstructions', () => {
    const { span, hosts, context } = fixture('trenchconnectort2', true);
    for (const entity of context.entities) entity.components.pop();
    const catalog = new Map(Object.entries(assets));
    const blocked = () => collectFoxholeInvalidPlacements(context.entities, catalog).has('span');
    hosts[0]!.components[0]!.data = pose(-160, .35);
    hosts[1]!.components[0]!.data = pose(320, -.35);
    assert.equal(blocked(), false);
    const other = structuredClone(hosts[0]!);
    other.entityId = 'unrelated';
    other.components[0]!.data = pose(80);
    context.entities.push(other);
    assert.equal(blocked(), true);
});
