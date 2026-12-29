import assert from 'node:assert/strict';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { readFileSync } from 'node:fs';
import { hostSourceUrl } from '../host-source-url.mjs';
import { parseNixieExtensionManifestV1 } from '@nixiejs/extension-sdk';
import { projectNixieInspectorSubjectV1, validateNixieInspectorResultV1 } from '@nixiejs/extension-sdk/scene-v2';
import { NixieYjsProjectSession } from '../../../../nixie/app/utils/nixie-yjs-session.ts';
import { resolveNixieSceneV2Transforms } from '../../../../nixie/desktop-extensions/scene-v2-transforms.ts';
import { NixieSceneV2ViewSession } from '../../../../nixie/app/utils/nixie-scene-v2-view-session.ts';
import { registerNixieInternalSceneV2Adapter } from '../../../../nixie/desktop-extensions/internal-scene-v2-adapters.ts';
import type { NixieSceneV2ObjectDragGesture } from '../../../../nixie/app/utils/nixie-scene-v2-editor-runtime.ts';

import { registerNixieSceneV2StateAdapter } from '../../../../nixie/app/utils/nixie-scene-v2-state-adapter-registry.ts';
import { NixieSceneV2TransformFinalizerAdapter } from '../../../../nixie/app/utils/nixie-scene-v2-transform-finalizer-adapter.ts';
import { NixieSceneV2EditorRuntimeController } from '../../../../nixie/app/utils/nixie-scene-v2-editor-runtime.ts';
import assets from '../../../../../extensions/foxhole-planner/src/scene-v2-assets-node.ts';
import { listFoxholeSceneV2Products } from '../../../../../extensions/foxhole-planner/src/scene-v2-products.ts';
import { inspectFoxholeSceneV2Structure } from '../../../../../extensions/foxhole-planner/src/scene-v2-inspector.ts';
import { finalizeFoxholeSceneV2Transform } from '../../../../../extensions/foxhole-planner/src/scene-v2-transform-finalizer.ts';
import { finalizeFoxholeSurfacePlacement } from '../../../../../extensions/foxhole-planner/src/surface-placement.ts';
import { foxholePlacementCandidateFilter } from '../../../../../extensions/foxhole-planner/src/placement-preview-filter.ts';
import { resolveFoxholeEntityStructureSockets } from '../../../../../extensions/foxhole-planner/src/effective-structure-sockets.ts';
import { sampleFoxholeSceneV2Connector } from '../../../../../extensions/foxhole-planner/src/scene-v2-connector-path.ts';
import type { FoxholeSceneV2SplineConnectorData } from '../../../../../extensions/foxhole-planner/src/scene-v2-spline-connectors.ts';

const manifest = parseNixieExtensionManifestV1(JSON.parse(readFileSync(hostSourceUrl('../../../../../extensions/foxhole-planner/nixie.extension.json', import.meta.url), 'utf8')));
const catalog = [{ ownerId: manifest.id, contribution: manifest.contributes.components! }];
const ownerId = manifest.id;
const product = (id: string) => listFoxholeSceneV2Products({ contractVersion: 1, query: id, offset: 0, limit: 100 }).items
    .find(item => item.product.id === `asset.${id}`)!.product;

function fixture(context: TestContext, snapping = true) {
    const trap = () => {
        throw new Error('Private topology adapter executed');
    };
    registerNixieSceneV2StateAdapter(ownerId, { project: trap, patch: trap, startPlacement: trap, deletionUpdates: trap, editableHandlePatch: trap });
    const project = new NixieYjsProjectSession({ projectId: context.name });
    project.createSceneV2View({ id: 'scene', content: { type: 'scene-v2', contractVersion: 1, entities: [] } });
    const view = new NixieSceneV2ViewSession();
    let changed = () => {};
    let writes = 0;
    view.open({ readContent: id => project.getSceneV2Content(id),
        openPersistence: id => {
            const port = project.createSceneV2EditorSession(id)!.asPersistencePort();
            return new Proxy(port, { get(target, key) {
                if (key === 'applyEntityMutations') {
                    return (...args: Parameters<typeof port.applyEntityMutations>) => {
                        writes++;
                        return target.applyEntityMutations(...args);
                    };
                }
                const value = Reflect.get(target, key, target);
                return typeof value === 'function' ? value.bind(target) : value;
            } });
        }, subscribe: listener => {
            changed = listener;
            return () => {};
        },
    }, 'scene', catalog, true);
    context.after(() => {
        view.destroy();
        project.destroy();
    });
    const controller = view.controller;
    let finalizersEnabled = true;
    let pending: Promise<void> | undefined;
    let signalStarted: (() => void) | undefined;
    controller.attachCanvas({ capturePng: async () => ({ blob: new Blob(), width: 1, height: 1 }), captureFrame: () => null,
        center: () => {}, fitSelectionOrScene: () => {}, fitScene: () => {}, restoreFrame: () => true,
        resetZoom: () => {}, zoomIn: () => {}, zoomOut: () => {}, selectionBounds: () => [] });
    controller.attachTransformFinalizer(new NixieSceneV2TransformFinalizerAdapter({
        getCatalog: () => finalizersEnabled
            ? [{ ownerId, name: manifest.name, generationHash: 'topology-fixture',
                contribution: manifest.contributes.components!, transformFinalizers: manifest.contributes.transformFinalizers! }]
            : [],
        getClient: () => ({ finalizeSceneV2Transform: async (_owner, _generation, system, request) => {
            if (pending) {
                signalStarted?.();
                await pending;
            }
            return system === 'transforms.surface-placement' ? finalizeFoxholeSurfacePlacement(request) : finalizeFoxholeSceneV2Transform(request);
        } }),
        isSettingEnabled: () => snapping,
    }));
    const entity = (id: string) => controller.entities.find(candidate => candidate.entityId === id)!;
    const data = (id: string, componentId: string) => entity(id).components.find(component => component.componentId === componentId)!.data;
    const create = (asset: string, id: string) => {
        const result = controller.instantiateProduct(product(asset), ownerId, id, () => id);
        assert.equal(result.ok, true, result.error);
        changed();
    };
    async function atomic(operation: () => { ok: boolean; error?: string; } | Promise<{ ok: boolean; error?: string; }>) {
        const before = controller.exportDocument();
        const count = writes;
        const result = await operation();
        assert.equal(result.ok, true, result.error);
        changed();
        const after = controller.exportDocument();
        assert.equal(writes, count + 1, 'one persisted transaction includes the complete topology change');
        assert.notDeepEqual(after, before);
        assert.equal(controller.undo(), true);
        changed();
        assert.deepEqual(controller.exportDocument(), before);
        assert.equal(controller.redo(), true);
        changed();
        assert.deepEqual(controller.exportDocument(), after);
        const reloaded = new NixieSceneV2EditorRuntimeController();
        assert.equal(reloaded.load(project.getSceneV2Content('scene'), catalog).ok, true);
        assert.deepEqual(reloaded.exportDocument(), after);
    }
    function inspect(id: string) {
        const provider = manifest.contributes.inspectorProviders!.find(candidate => candidate.componentIds.includes('asset'))!;
        const request = projectNixieInspectorSubjectV1(entity(id), ownerId, provider);
        if (provider.related) {
            const allowed = new Set(provider.related.componentIds);
            const subjectLinks = data(id, 'socket-attachments')?.attachments;
            const related = Array.isArray(subjectLinks) ? subjectLinks.flatMap(link => {
                if (!link || typeof link !== 'object' || Array.isArray(link) || typeof link.targetEntityId !== 'string') return [];
                const target = entity(link.targetEntityId);
                return target ? [{ ...target, components: target.components.filter(component =>
                    component.ownerId === ownerId && component.definitionAvailable && allowed.has(component.componentId)) }] : [];
            }) : [];
            request.related = { entities: related, truncated: false };
        }
        const result = inspectFoxholeSceneV2Structure(request);
        validateNixieInspectorResultV1(result, provider, manifest.contributes.components!.components, request);
        return result;
    }
    function pauseFinalizers() {
        let release!: () => void;
        const started = new Promise<void>(resolve => {
            signalStarted = resolve;
        });
        pending = new Promise<void>(resolve => {
            release = resolve;
        });
        return { started, release };
    }
    return { controller, entity, data, create, atomic, inspect, changed, pauseFinalizers,
        setSnapping: (enabled: boolean) => { snapping = enabled; },
        retireFinalizers: () => {
            finalizersEnabled = false;
        }, writes: () => writes };
}

function filteredPlacement(context: TestContext) {
    const f = fixture(context);
    const metadata = new Map(Object.entries(assets));
    const discarded = new Set<string>();
    context.after(registerNixieInternalSceneV2Adapter({ ownerId, productCapabilities: () => [],
        placementCandidateFilter(system, id, pose, request, options) {
            const keep = foxholePlacementCandidateFilter(system, id, pose, request, metadata, options);
            return keep && (candidate => {
                const retained = keep(candidate);
                if (!retained && candidate.entityId === 'unrelated') discarded.add(system);
                return retained;
            });
        },
    }));
    f.create('fortt3', 'unrelated');
    assert.ok(f.controller.updateEntityComponent('unrelated', { ownerId: 'nixie.core', componentId: 'transform',
        set: { x: 2500, y: 0 } }).ok);
    f.changed();
    return { ...f, discarded };
}

test('point stamps keep reciprocal links through subsequent placements, undo, redo and reload', async context => {
    const f = filteredPlacement(context);
    f.create('fortt3', 'base');
    assert.ok(f.controller.updateEntityComponent('base', { ownerId: 'nixie.core', componentId: 'transform', set: { x: 0, y: 0 } }).ok);
    f.changed();
    for (const [id, target, x] of [['first', 'base', 160], ['second', 'first', 320]] as const) {
        assert.ok(f.controller.beginProductPlacement(product('fortt3'), ownerId, id, () => id, () => true));
        const point = { x: x + 3, y: 0 };
        const before = f.writes();
        const preview = await f.controller.previewProductPlacement(point);
        assert.equal(f.writes(), before);
        assert.ok(preview);
        assert.equal(preview.components.find(c => c.componentId === 'transform')!.data.x, x);
        f.discarded.clear();
        await f.atomic(() => f.controller.commitProductPlacement(point, true));
        assert.deepEqual(f.discarded, new Set(['transforms.socket-snapping', 'transforms.surface-placement']));
        assert.equal(f.data(id, 'transform').x, x);
        const links = (node: string) => f.data(node, 'socket-attachments').attachments;
        const hasLink = (from: string, to: string) => {
            const list = links(from);
            return Array.isArray(list) && list.some(link => link && typeof link === 'object' && !Array.isArray(link)
                && link.targetEntityId === to);
        };
        assert.ok(hasLink(id, target) && hasLink(target, id));
        assert.ok(hasLink('base', 'first'));
        assert.deepEqual(links('unrelated'), []);
    }
});

test('spline placement commits retain the first endpoint when finishing with snapping disabled', async context => {
    const f = filteredPlacement(context);
    f.create('powerbox', 'switch');
    assert.ok(f.controller.updateEntityComponent('switch', { ownerId: 'nixie.core', componentId: 'transform', set: { x: 0, y: 0 } }).ok);
    f.changed();
    assert.ok(f.controller.beginProductPlacement(product('powerline'), ownerId, 'Line', () => 'line', () => true));
    await f.controller.commitProductPlacement({ x: 38.4, y: 0.0128 });
    f.setSnapping(false);
    f.discarded.clear();
    await f.atomic(() => f.controller.commitProductPlacement({ x: 600, y: 0.0128 }, true));
    assert.deepEqual(f.discarded, new Set(['transforms.spline-socket-snapping', 'transforms.surface-placement']));
    assert.equal(f.data('line', 'spline-connector').startAttachmentNodeId, 'switch');
    assert.equal(f.data('line', 'spline-connector').endAttachmentNodeId, undefined);
    assert.deepEqual(f.data('switch', 'socket-attachments').attachments,
        [{ localSocketName: 'PowerSocket', targetEntityId: 'line', targetSocketName: 'BackSocket' }]);
});

test('isolated power-line creation, dependent movement and deletion commit reciprocal topology with real history', async context => {
    const f = fixture(context);
    f.create('powerbox', 'switch');
    const positioned = f.controller.updateEntityComponent('switch', { ownerId: 'nixie.core', componentId: 'transform', set: { x: 0, y: 0 } });
    assert.equal(positioned.ok, true, positioned.error);
    f.changed();
    assert.equal(f.controller.beginProductPlacement(product('powerline'), ownerId, 'Power Line', () => 'line', () => true), true);
    await f.controller.commitProductPlacement({ x: 38.4, y: 0.0128 });
    await f.atomic(() => f.controller.commitProductPlacement({ x: 600, y: 0.0128 }));
    assert.equal(f.data('line', 'spline-connector').startAttachmentNodeId, 'switch');
    assert.deepEqual(f.data('switch', 'socket-attachments').attachments,
        [{ localSocketName: 'PowerSocket', targetEntityId: 'line', targetSocketName: 'BackSocket' }]);
    const beforeMove = structuredClone(f.data('line', 'spline-connector'));
    await f.atomic(() => f.controller.updateEntityComponentsFinalized([
        { entityId: 'switch', ownerId: 'nixie.core', componentId: 'transform', set: { x: 100, y: 20 } },
    ], { finalizeEntityIds: ['switch'] }));
    const moved = f.data('line', 'spline-connector');
    assert.equal(moved.startAttachmentNodeId, 'switch');
    assert.ok(Math.abs(Number(moved.startX) - Number(beforeMove.startX) - 100) < 1e-8);
    assert.ok(Math.abs(Number(moved.startY) - Number(beforeMove.startY) - 20) < 1e-8);
    assert.equal(moved.endX, beforeMove.endX);
    assert.equal(moved.endY, beforeMove.endY);
    await f.atomic(() => f.controller.deleteEntities(['line']));
    assert.deepEqual(f.data('switch', 'socket-attachments').attachments, []);
    assert.equal(f.controller.undo(), true);
    f.changed();
    const beforeDelete = structuredClone(moved);
    await f.atomic(() => f.controller.deleteEntities(['switch']));
    const detached = f.data('line', 'spline-connector');
    assert.equal(detached.startAttachmentNodeId, undefined);
    assert.equal(detached.startAttachmentSocketName, undefined);
    assert.equal(detached.startX, beforeDelete.startX);
    assert.equal(detached.startY, beforeDelete.startY);
});

test('snapping to a freshly drawn rail arc and Shift-detaching retain its exit tangent through reload', async context => {
    const f = fixture(context);
    const rail = product('railtrackspline');
    const draw = async (id: string, x: number, y: number, endX: number, endY: number) => {
        assert.equal(f.controller.beginProductPlacement(rail, ownerId, 'Rail', () => id, () => true, { repeat: false }), true);
        await f.controller.commitProductPlacement({ x, y });
        await f.atomic(() => f.controller.commitProductPlacement({ x: endX, y: endY }));
    };
    await draw('curve', 0, 0, 480, 240);
    await draw('next', 480, 240, 660, 480);
    const angle = 2 * Math.atan2(240, 480);
    const data = () => f.data('next', 'spline-connector') as unknown as FoxholeSceneV2SplineConnectorData;
    assert.equal(data().startAttachmentNodeId, 'curve');
    assert.ok(Math.abs(data().startRotation - angle) < 1e-8);
    assert.ok(Math.abs(sampleFoxholeSceneV2Connector(data(), assets.railtrackspline).totalLength - 300) < 1e-8);
    // Older documents kept the host's stored angle underneath the visible connection.
    assert.equal(f.controller.updateEntityComponent('next', { ownerId, componentId: 'spline-connector', set: { startRotation: 0 } }).ok, true);
    f.changed();
    const geometryGesture: NixieSceneV2ObjectDragGesture = { handleId: 'start', phase: 'commit', snappingEnabled: false,
        worldPoint: { x: 484, y: 240 }, hoveredEntityIds: [], snapGesture: { disabled: true, renderScale: 1 } };
    await f.atomic(() => f.controller.commitComponentPlacement({
        entityId: 'next', sourceRevision: f.entity('next').revision,
        updates: [{ ownerId, componentId: 'spline-connector', set: { startX: data().startX + 4 } }],
        geometryGesture,
    }));
    assert.equal(data().startAttachmentNodeId, undefined);
    assert.deepEqual(f.data('curve', 'socket-attachments').attachments, []);
    assert.ok(Math.abs(data().startRotation - angle) < 1e-8);
    assert.ok(Math.abs(sampleFoxholeSceneV2Connector(data(), assets.railtrackspline).totalLength - Math.hypot(176, 240)) < 0.01);
});

test('deleting both anchors saves live side socket positions, heights and headings in one transaction', async context => {
    const f = fixture(context, false);
    for (const id of ['left', 'right', 'branch']) {
        f.create('facilitypipe', id);
        assert.equal(f.controller.updateEntityComponent(id, { ownerId: 'nixie.core', componentId: 'transform', set: { x: 0, y: 0 } }).ok, true);
    }
    for (const [id, y] of [['left', 0], ['right', 200]] as const) {
        assert.equal(f.controller.updateEntityComponent(id, { ownerId, componentId: 'spline-connector', set: {
            startX: 0, startY: y, endX: 300, endY: y, startZ: y + 8, endZ: y + 12, startRotation: 0, endRotation: Math.PI,
        } }).ok, true);
    }
    assert.equal(f.controller.updateEntityComponent('branch', { ownerId, componentId: 'spline-connector', set: {
        startAttachmentNodeId: 'left', startAttachmentSocketName: 'RightSocket', endAttachmentNodeId: 'right', endAttachmentSocketName: 'LeftSocket',
        startX: 128, startY: 22, endX: 128, endY: 170, startRotation: 0, endRotation: Math.PI,
    } }).ok, true);
    f.changed();
    await f.atomic(() => f.controller.deleteEntities(['left', 'right']));
    const after = f.data('branch', 'spline-connector');
    for (const [role, sign, y] of [['start', 1, 0], ['end', -1, 200]] as const) {
        assert.equal(after[role + 'AttachmentNodeId'], undefined);
        assert.equal(after[role + 'AttachmentSocketName'], undefined);
        assert.ok(Math.abs(Number(after[role + 'X']) - 150) < 1e-8);
        assert.ok(Math.abs(Number(after[role + 'Y']) - (y + sign * 15 * 0.32)) < 1e-8);
        assert.ok(Math.abs(Number(after[role + 'Rotation']) - sign * Math.PI / 2) < 1e-8);
        assert.equal(after[role + 'Z'], y + 10);
    }
});

test('a superseded socket resolution cannot delete or detach entities', async context => {
    const f = fixture(context);
    f.create('powerbox', 'switch');
    f.create('powerline', 'line');
    assert.equal(f.controller.updateEntityComponent('line', { ownerId, componentId: 'spline-connector',
        set: { startAttachmentNodeId: 'switch', startAttachmentSocketName: 'PowerSocket' } }).ok, true);
    f.changed();
    const before = f.controller.exportDocument();
    const count = f.writes();
    const pending = f.pauseFinalizers();
    const deletion = f.controller.deleteEntities(['switch']);
    await pending.started;
    assert.deepEqual(f.controller.exportDocument(), before);
    f.retireFinalizers();
    pending.release();
    assert.equal((await deletion).ok, false);
    assert.equal(f.writes(), count);
    assert.deepEqual(f.controller.exportDocument(), before);
});

test('isolated SDK tier actions preserve reciprocal connected-trench links through history and reload', async context => {
    const f = fixture(context);
    f.create('trencht1', 'a');
    f.create('trencht1', 'b');
    const sockets = resolveFoxholeEntityStructureSockets(f.entity('a'), assets.trencht1);
    const front = sockets.find(socket => /front/i.test(socket.name))!;
    const back = sockets.find(socket => /back/i.test(socket.name))!;
    assert.ok(front && back);
    const linksA = [{ localSocketName: front.name, targetEntityId: 'b', targetSocketName: back.name }];
    const linksB = [{ localSocketName: back.name, targetEntityId: 'a', targetSocketName: front.name }];
    const seeded = f.controller.updateEntityComponents([
        { entityId: 'a', ownerId: 'nixie.core', componentId: 'transform', set: { x: 0, y: 0 } },
        { entityId: 'b', ownerId: 'nixie.core', componentId: 'transform', set: { x: front.x - back.x, y: front.y - back.y } },
        { entityId: 'a', ownerId, componentId: 'socket-attachments', set: { attachments: linksA }, createIfMissing: true },
        { entityId: 'b', ownerId, componentId: 'socket-attachments', set: { attachments: linksB }, createIfMissing: true },
    ]);
    assert.equal(seeded.ok, true, seeded.error);
    f.changed();
    const choices = f.inspect('a').components.find(component => component.componentId === 'modification')!.fields.find(field => field.path[0] === 'selections')!.choices!;
    const wire = choices.options.find(option => /barbed wire/i.test(option.label));
    assert.ok(wire, `the real SDK must offer a compatible Barbed Wire placement: ${JSON.stringify(choices.options.map(option => [option.label, option.value]))}`);
    assert.equal(f.controller.updateEntityComponents([{ entityId: 'a', ownerId, componentId: 'modification', set: { selections: [wire.value] } }]).ok, true);
    f.changed();
    const updates = ['a', 'b'].flatMap(entityId => {
        const action = f.inspect(entityId).layout!.actions!.find(candidate => candidate.label.startsWith('Tier Up'))!;
        assert.ok(action?.patches);
        return action.patches.map(patch => ({ ...patch, ownerId, entityId }));
    });
    await f.atomic(() => f.controller.updateEntityComponentsFinalized(updates, { finalizeEntityIds: ['a', 'b'] }));
    assert.equal(f.data('a', 'asset').assetId, 'trencht2');
    assert.equal(f.data('b', 'asset').assetId, 'trencht2');
    assert.deepEqual(f.data('a', 'modification').selections, [wire.value]);
    assert.deepEqual(f.data('b', 'modification').selections, []);
    assert.deepEqual(f.data('a', 'socket-attachments').attachments, linksA);
    assert.deepEqual(f.data('b', 'socket-attachments').attachments, linksB);
});

test('isolated modification-only pipe ports snap, carry authored endpoints and clean up without native topology', async context => {
    const f = fixture(context);
    f.create('facilityrefinery1', 'factory');
    const choices = f.inspect('factory').components.find(component => component.componentId === 'modification')!.fields.find(field => field.path[0] === 'selections')!.choices!;
    const forge = choices.options.find(option => typeof option.value === 'object' && option.value !== null && option.value.variantId === 'forge');
    assert.ok(forge, `the SDK must offer the Forge port upgrade: ${JSON.stringify(choices.options.map(option => [option.label, option.value]))}`);
    await f.atomic(() => f.controller.updateEntityComponentsFinalized([
        { entityId: 'factory', ownerId, componentId: 'modification', set: { selections: [forge.value] } },
        { entityId: 'factory', ownerId: 'nixie.core', componentId: 'transform', set: { x: 1000, y: 0 } },
    ], { finalizeEntityIds: ['factory'] }));
    const port = resolveFoxholeEntityStructureSockets(f.entity('factory'), assets.facilityrefinery1).find(socket => socket.name === 'PipeInput0')!;
    assert.ok(port, 'the selected SDK modification supplies this port');
    f.create('facilitypipe', 'pipe');
    await f.atomic(() => f.controller.updateEntityComponentsFinalized([
        { entityId: 'pipe', ownerId: 'nixie.core', componentId: 'transform', set: { x: 0, y: 0 } },
        { entityId: 'pipe', ownerId, componentId: 'spline-connector', set: {
            startX: 1000 + port.x + 5, startY: port.y, endX: 700, endY: port.y, startRotation: 0, endRotation: Math.PI,
        } },
    ], { finalizeEntityIds: ['pipe'] }));
    assert.equal(f.data('pipe', 'spline-connector').startAttachmentNodeId, 'factory');
    assert.equal(f.data('pipe', 'spline-connector').startAttachmentSocketName, port.name);
    const reciprocal = f.data('factory', 'socket-attachments').attachments;
    assert.deepEqual(reciprocal, [{ localSocketName: port.name, targetEntityId: 'pipe', targetSocketName: 'BackSocket' }]);
    const worldEndpoint = (end: 'start' | 'end') => {
        const data = f.data('pipe', 'spline-connector');
        const { a, b, c, d, tx, ty } = resolveNixieSceneV2Transforms(f.controller.entities).get('pipe')!.world;
        const x = Number(data[end + 'X']), y = Number(data[end + 'Y']);
        return { x: a * x + c * y + tx, y: b * x + d * y + ty };
    };
    const beforeStart = worldEndpoint('start');
    const beforeEnd = worldEndpoint('end');
    // This short drag stays inside capture range. As on the canvas, supply the
    // unsnapped travel so the refinery can leave its original socket position.
    const destination = { x: 1040, y: 20 };
    const geometryGesture: NixieSceneV2ObjectDragGesture = {
        phase: 'commit', handleId: 'object-translation', snappingEnabled: true,
        worldPoint: destination, hoveredEntityIds: [],
        snapGesture: { renderScale: 1, breakaway: { travel: Math.hypot(40, 20), renderScale: 1 } },
    };
    await f.atomic(() => f.controller.moveEntities({
        entityId: 'factory', positions: [{ entityId: 'factory', ...destination }], geometryGesture,
    }));
    const factory = resolveNixieSceneV2Transforms(f.controller.entities).get('factory')!.world;
    assert.ok(Math.hypot(factory.tx - destination.x, factory.ty - destination.y) < 1e-8);
    const start = worldEndpoint('start');
    const end = worldEndpoint('end');
    assert.ok(Math.hypot(start.x - beforeStart.x - 40, start.y - beforeStart.y - 20) < 1e-8);
    assert.ok(Math.hypot(end.x - beforeEnd.x, end.y - beforeEnd.y) < 1e-8);
    await f.atomic(() => f.controller.deleteEntities(['factory']));
    assert.equal(f.data('pipe', 'spline-connector').startAttachmentNodeId, undefined);
});

test('retiring SDK finalizers during a pending isolated move cannot publish partial content', async context => {
    const f = fixture(context);
    f.create('powerbox', 'switch');
    const before = f.controller.exportDocument();
    const count = f.writes();
    const pending = f.pauseFinalizers();
    const edit = f.controller.updateEntityComponentsFinalized([
        { entityId: 'switch', ownerId: 'nixie.core', componentId: 'transform', set: { x: 100, y: 20 } },
    ], { finalizeEntityIds: ['switch'] });
    await pending.started;
    assert.deepEqual(f.controller.exportDocument(), before);
    f.retireFinalizers();
    pending.release();
    assert.equal((await edit).ok, false);
    assert.equal(f.writes(), count);
    assert.deepEqual(f.controller.exportDocument(), before);
});

test('isolated SDK product exchange retains compatible sockets and detaches removed sockets atomically', async context => {
    for (const replacement of ['powerbox', 'trencht1']) {
        const f = fixture(context);
        f.create('powerbox', 'switch');
        assert.equal(f.controller.updateEntityComponent('switch', { ownerId: 'nixie.core', componentId: 'transform', set: { x: 0, y: 0 } }).ok, true);
        f.changed();
        assert.equal(f.controller.beginProductPlacement(product('powerline'), ownerId, 'Power Line', () => 'line', () => true), true);
        await f.controller.commitProductPlacement({ x: 38.4, y: 0.0128 });
        await f.atomic(() => f.controller.commitProductPlacement({ x: 600, y: 0.0128 }));
        const endpoint = structuredClone(f.data('line', 'spline-connector'));
        assert.equal(endpoint.startAttachmentNodeId, 'switch');
        f.setSnapping(replacement === 'powerbox');
        await f.atomic(() => f.controller.exchangeProduct(product(replacement), ownerId, replacement,
            [{ entityId: 'switch', expectedRevision: f.entity('switch').revision }]));
        assert.equal(f.data('switch', 'asset').assetId, replacement);
        const after = f.data('line', 'spline-connector');
        if (replacement === 'powerbox') {
            assert.equal(after.startAttachmentNodeId, 'switch');
            assert.equal(after.startAttachmentSocketName, 'PowerSocket');
            assert.deepEqual(f.data('switch', 'socket-attachments').attachments,
                [{ localSocketName: 'PowerSocket', targetEntityId: 'line', targetSocketName: 'BackSocket' }]);
        } else {
            assert.equal(after.startAttachmentNodeId, undefined, 'the replacement has no compatible power socket');
            assert.equal(after.startAttachmentSocketName, undefined);
            assert.deepEqual(f.data('switch', 'socket-attachments').attachments, []);
            assert.equal(after.startX, endpoint.startX);
            assert.equal(after.startY, endpoint.startY);
        }
        assert.equal(after.endX, endpoint.endX);
        assert.equal(after.endY, endpoint.endY);
    }
});

test('isolated SDK connector exchange keeps authored geometry and reciprocal endpoint references', async context => {
    const f = fixture(context);
    f.create('powerbox', 'switch');
    assert.equal(f.controller.updateEntityComponent('switch', { ownerId: 'nixie.core', componentId: 'transform', set: { x: 0, y: 0 } }).ok, true);
    f.changed();
    assert.equal(f.controller.beginProductPlacement(product('powerline'), ownerId, 'Power Line', () => 'line', () => true), true);
    await f.controller.commitProductPlacement({ x: 38.4, y: 0.0128 });
    await f.atomic(() => f.controller.commitProductPlacement({ x: 600, y: 0.0128 }));
    const before = structuredClone(f.data('line', 'spline-connector'));
    await f.atomic(() => f.controller.exchangeProduct(product('powerline'), ownerId, 'Replacement Power Line',
        [{ entityId: 'line', expectedRevision: f.entity('line').revision }]));
    assert.deepEqual(f.data('line', 'spline-connector'), before);
    assert.equal(f.data('line', 'spline-connector').startAttachmentNodeId, 'switch');
    assert.deepEqual(f.data('switch', 'socket-attachments').attachments,
        [{ localSocketName: 'PowerSocket', targetEntityId: 'line', targetSocketName: 'BackSocket' }]);
});

test('isolated Planner catalog grids and core icons use SDK products with atomic history and no native factories', async context => {
    const f = fixture(context);
    const { replaceNixieSceneV2ExtensionCatalog } = await import('../../../../nixie/desktop-extensions/scene-v2-extension-catalog.ts');
    const { placeNixieSceneV2CatalogGrid } = await import('../../../../nixie/app/utils/nixie-scene-v2-catalog-grid.ts');
    const { createNixieSceneV2CatalogIconProduct } = await import('../../../../nixie/app/utils/nixie-scene-v2-catalog-icon.ts');
    const provider = manifest.contributes.productProviders![0]!;
    const entry = { ownerId, name: manifest.name, generationHash: 'catalog-fixture', revision: 'catalog-fixture',
        contribution: manifest.contributes.components!, products: [], productProviders: [provider],
        renderers: [], resources: [], resourceTemplates: [], transformFinalizers: [] };
    replaceNixieSceneV2ExtensionCatalog([entry]);
    context.after(() => replaceNixieSceneV2ExtensionCatalog([]));
    const trap = () => { throw new Error('Private catalog authoring was called'); };
    const stopAdapter = registerNixieInternalSceneV2Adapter({ ownerId, productCapabilities: trap,
        catalog: { providerId: provider.id, legacySourceIds: ['legacy-planner'], lookup: trap, createSnapshot: trap } });
    context.after(stopAdapter);
    const assets = ['facilityfactoryammo', 'powerline', 'maintenancetunnel'].map(id => {
        const item = listFoxholeSceneV2Products({ contractVersion: 1, query: id, offset: 0, limit: 100 }).items.find(candidate => candidate.product.id === `asset.${id}`)!;
        assert.ok(item);
        return { ownerId, generationHash: entry.generationHash, sourceId: `sdk.${ownerId}__${provider.id}`, item };
    });
    await f.atomic(async () => {
        const ids = await placeNixieSceneV2CatalogGrid({ target: { isV2: true, controller: f.controller, assertCurrent() {} },
            items: assets.map((asset, index) => ({ asset, position: { x: index * 500, y: 0 } })), activateSelection: async () => true });
        return { ok: Array.isArray(ids) && ids.length === 3 };
    });
    assert.deepEqual(f.controller.entities.flatMap(entity => entity.components.filter(component => component.ownerId === ownerId
        && component.componentId === 'asset').map(component => component.data.assetId)).sort(), ['facilityfactoryammo', 'maintenancetunnel', 'powerline']);
    const icon = createNixieSceneV2CatalogIconProduct(assets[0]!)!;
    assert.ok(icon);
    assert.equal(f.controller.beginProductPlacement(icon, 'nixie.core', 'Factory Icon', () => 'catalog-icon', () => true, { repeat: false }), true);
    await f.atomic(() => f.controller.commitProductPlacement({ x: 200, y: 300 }));
    assert.ok(f.entity('catalog-icon').components.every(component => component.ownerId === 'nixie.core'));
    assert.equal(f.data('catalog-icon', 'icon').catalogAssetId, 'asset.facilityfactoryammo');
    assert.equal(f.data('catalog-icon', 'icon').catalogSourceId, assets[0]!.sourceId);
});
