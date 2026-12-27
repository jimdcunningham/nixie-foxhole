import assert from 'node:assert/strict';
import test from 'node:test';
import type { NixieComponentEntitySnapshotV1 as Entity, NixieComponentJsonObjectV1 as Data } from '@nixiejs/extension-sdk/scene-v2';
import { assets } from '../../../../../extensions/foxhole-planner/build/catalog-node.ts';
import { convertNixieSceneV1ToV2 } from '#nixie-internal/desktop-extensions/scene-v2-conversion.ts';
import { LegacyPlanImporter } from '../../app/plugins/foxhole/legacy/plan-importer.ts';
import { buildLegacyPlanLayerRoots } from '../../app/plugins/foxhole/legacy/plan-layer-roots.ts';
import { convertFoxholeSceneV1NodeToV2 } from '../../app/plugins/foxhole/nixie/scene-v2-conversion.ts';
import { REVERSED_LEGACY_CAP_KEYS } from '../../app/plugins/foxhole/legacy/reversed-spline-caps.ts';
import { foxholeFoundationBuildSurfaces } from '../../../../../extensions/foxhole-planner/src/foundation-build-surfaces.ts';
import { recoverLegacyElevations, repairLegacyAttachments } from '../../app/plugins/foxhole/nixie/legacy-attachment-repair.ts';
import { resolveFoxholeEntityStructureSockets } from '../../../../../extensions/foxhole-planner/src/effective-structure-sockets.ts';

const catalog = new Map(Object.entries(assets));
const importer = new LegacyPlanImporter();
const bezier = [{ x: 0, y: 0, rotation: 180 }, { x: 160, y: 0, rotation: 180 }];

// Generate a real three-piece import. Swapping the serialized cap numbers reproduces
// the old mapper, including both representations of each link and the preservation data.
async function fixture(reversed: boolean, offset = 0, versioned = false, key = 'trenchconnectort1') {
    const start = reversed ? 1 : 0, end = 1 - start;
    const { boardSnapshots, upgradedSave } = await importer.importSave({ version: '1.0.5', entities: [
        { id: 1, key, x: 0, y: 0, rotation: 0, bezier, connections: { [end]: { 2: start } } },
        { id: 2, key, x: 160 + offset, y: 0, rotation: 0, bezier, connections: { [start]: { 1: end }, [end]: { 3: start } } },
        { id: 3, key, x: 320, y: 0, rotation: 0, bezier, connections: { [start]: { 2: end } } },
    ] });
    if (!versioned) for (const node of boardSnapshots) delete node.version;
    const roots = buildLegacyPlanLayerRoots(upgradedSave, boardSnapshots);
    const { content } = convertNixieSceneV1ToV2(roots, { transformVersion: 2, nodeConverters: [convertFoxholeSceneV1NodeToV2] });
    assert.equal(content.entities.length, 4);
    return content.entities.map(e => ({ ...e, components: e.components.map(c => ({ ...c, definitionAvailable: true })) }));
}

function component(e: Entity, id: string) {
    return e.components.find(c => c.componentId === id)!.data;
}
const links = (e: Entity) => component(e, 'socket-attachments').attachments as Data[];
const spline = (e: Entity) => component(e, 'spline-connector');
const transform = (e: Entity) => component(e, 'transform').position as Data;

test('only link fields change and match a fresh import even with an offset between the two caps', async () => {
    for (const key of REVERSED_LEGACY_CAP_KEYS) {
        const old = await fixture(true, 7, false, key);
        const correct = await fixture(false, 7, false, key);
        const before = structuredClone(old);
        const updates = repairLegacyAttachments(old, catalog);
        assert.deepEqual(old, before);
        assert.equal(updates.filter(u => u.componentId === 'socket-attachments').length, 3, key);
        for (const u of updates) {
            const entity = old.find(e => e.entityId === u.entityId)!;
            assert.equal(u.expectedRevision, entity.revision);
            const target = component(entity, u.componentId);
            Object.assign(target, u.set);
            for (const name of u.unset ?? []) delete target[name];
        }
        for (const [i, e] of old.entries()) {
            for (const c of e.components) {
                const expected = ['spline-connector', 'socket-attachments'].includes(c.componentId) ? correct : before;
                assert.deepEqual(c.data, component(expected[i]!, c.componentId), key);
            }
        }
        assert.deepEqual(repairLegacyAttachments(old, catalog), []);
        assert.deepEqual(repairLegacyAttachments(correct, catalog), []);
    }
});

test('newly imported plans and ambiguous geometry are never automatically reinterpreted', async () => {
    assert.deepEqual(repairLegacyAttachments(await fixture(true, 0, true), catalog), []);
    assert.deepEqual(repairLegacyAttachments(await fixture(true, -80), catalog), []);
    assert.deepEqual(repairLegacyAttachments(await fixture(true, 0, false, 'sandbaghalfspline'), catalog), []);
    assert.deepEqual(repairLegacyAttachments(await fixture(true), new Map()), []);
});

test('edited, ambiguous and incomplete chains are left intact as a unit', async () => {
    const original = await fixture(true);
    assert.ok(repairLegacyAttachments(original, catalog).length);
    const edits: Record<string, (entities: Entity[], piece: Entity) => void> = {
        move: (_, e) => { transform(e).x = 42; },
        elevate: (_, e) => { transform(e).z = 5; },
        'move layer': es => { transform(es[0]!).y = 25; },
        'lock layer': es => { component(es[0]!, 'locking').locked = true; },
        lock: (_, e) => { component(e, 'locking').locked = true; },
        reshape: (_, e) => { spline(e).endX = 155; },
        rotate: (_, e) => { spline(e).startRotation = 0.1; },
        curve: (_, e) => { spline(e).curveT = 0.8; },
        handle: (_, e) => { spline(e).endHandleLength = 16; },
        'disconnect endpoint': (_, e) => { delete spline(e).startAttachmentNodeId; },
        'disconnect socket': (_, e) => { links(e).pop(); },
        rewire: (_, e) => { links(e)[0]!.targetSocketName = 'OtherSocket'; },
        'replace asset': (_, e) => { component(e, 'asset').assetId = 'barbedwirespline'; },
        'remove peer': es => { es.pop(); },
        'duplicate imported ID': (es, e) => { es.push({ ...structuredClone(e), entityId: 'duplicate' }); },
        'other user claims free socket': (es, e) => {
            const copy = structuredClone(e);
            component(copy, 'legacy-source').snapshotJson = '{}';
            links(copy)[0]!.targetEntityId = e.entityId;
            links(copy)[0]!.targetSocketName = 'FrontSocket';
            es.push({ ...copy, entityId: 'extra' });
        },
        'corrupt original': (_, e) => { component(e, 'legacy-source').snapshotJson = '{'; },
    };
    for (const [label, change] of Object.entries(edits)) {
        const entities = structuredClone(original);
        change(entities, entities[1]!);
        const before = structuredClone(entities);
        assert.deepEqual(repairLegacyAttachments(entities, catalog), [], label);
        assert.deepEqual(entities, before, label);
    }
});

test('name and tint changes survive a repair', async () => {
    const entities = await fixture(true);
    const expected = repairLegacyAttachments(entities, catalog);
    component(entities[1]!, 'identity').name = 'Customized trench';
    spline(entities[1]!).tint = 0x123456;
    assert.ok(expected.length);
    assert.deepEqual(repairLegacyAttachments(entities, catalog), expected);
});

test('inherited sockets must agree on one planar position even when the heights differ', async () => {
    const { boardSnapshots } = await importer.importSave({ version: '1.0.5', entities: [
        { id: 1, key: 'trenchconnectort2', x: 0, y: 0, rotation: 0, bezier, connections: { 0: { 2: 0 } } },
        { id: 2, key: 'fortt2_mgait2', x: 160, y: 80, rotation: 0, connections: { 0: { 1: 0 } } },
    ] });
    for (const node of boardSnapshots) delete node.version;
    const { content } = convertNixieSceneV1ToV2(boardSnapshots, { transformVersion: 2, nodeConverters: [convertFoxholeSceneV1NodeToV2] });
    const entities = content.entities.map(e => ({ ...e, components: e.components.map(c => ({ ...c, definitionAvailable: true })) }));
    const host = entities.find(e => component(e, 'asset').assetId === 'mgait2')!;
    const asset = assets.mgait2!;
    const sockets = resolveFoxholeEntityStructureSockets(host, asset);
    const inherited = sockets.filter(s => s.name.endsWith('BackFortSocket'));
    assert.ok(inherited.length >= 2);
    assert.equal(links(host)[0]!.localSocketName, 'BackFortSocket');
    assert.equal(repairLegacyAttachments(entities, catalog).length, 3);
    const ambiguous = new Map(catalog);
    ambiguous.set('mgait2', { ...asset, overlaySockets: undefined,
        buildSockets: sockets.map(s => s === inherited[0] ? { ...s, x: s.x + 1 } : s) });
    assert.deepEqual(repairLegacyAttachments(entities, ambiguous), []);
});

test('recover only an untouched legacy facility with full authored deck support', async () => {
    const { boardSnapshots, upgradedSave } = await importer.importSave({ version: '1.0.5', entities: [
        { id: 1, key: 'foundation_2x2', x: 160, y: 160, rotation: 0 },
        { id: 2, key: 'diesel_power_plant', x: 160, y: 160, rotation: 0 },
    ] });
    const roots = buildLegacyPlanLayerRoots(upgradedSave, boardSnapshots);
    const { content } = convertNixieSceneV1ToV2(roots, { transformVersion: 2, nodeConverters: [convertFoxholeSceneV1NodeToV2] });
    const entities = content.entities.map(e => ({ ...e, components: e.components.map(c => ({ ...c, definitionAvailable: true })) }));
    const original = structuredClone(entities);
    const result = recoverLegacyElevations(entities, catalog);
    assert.equal(result.length, 1);
    assert.equal(result[0]!.elevation, foxholeFoundationBuildSurfaces(assets.foundation012x2t1!)[0]!.elevation);
    assert.deepEqual(entities, original);
    const subject = entities.find(e => e.entityId === result[0]!.entityId)!;
    const deck = entities.find(e => e.components.some(c => c.componentId === 'asset' && c.data.assetId === 'foundation012x2t1'))!;
    assert.deepEqual(recoverLegacyElevations(entities.filter(e => e !== deck), catalog), []);
    for (const entity of [subject, deck]) {
        for (const axis of ['x', 'y', 'z']) {
            const point = transform(entity);
            const previous = point[axis]!;
            point[axis] = Number(previous) + 1;
            assert.deepEqual(recoverLegacyElevations(entities, catalog), []);
            point[axis] = previous;
        }
        entity.revision++;
        assert.deepEqual(recoverLegacyElevations(entities, catalog), []);
        entity.revision--;
    }
    transform(subject).z = result[0]!.elevation;
    assert.deepEqual(recoverLegacyElevations(entities, catalog), []);
});
