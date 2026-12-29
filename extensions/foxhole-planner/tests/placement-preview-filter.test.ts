import assert from 'node:assert/strict';
import test from 'node:test';
import type { NixieComponentEntitySnapshotV1 as Entity, NixieTransformFinalizeRequestV1 as Request } from '@nixiejs/extension-sdk/scene-v2';
import { createFoxholeSceneV2SplineProductData } from '../src/scene-v2-connector-products.ts';
import { resolveFoxholeEntityAttachmentSockets } from '../src/scene-v2-attachment-sockets.ts';
import { socketCompatibility } from '../src/socket-compatibility.ts';
import assets from '#foxhole-scene-v2-assets';
import { canReuseFoxholeGroupTranslation, foxholePlacementCandidateFilter } from '../src/placement-preview-filter.ts';
import { renderFoxholeSceneV2Entity } from '../src/scene-v2-renderers.ts';
import { FOXHOLE_PLACEMENT_WARNING_SETTING_ID } from '../src/structure-placement.ts';
import { finalizeFoxholeSceneV2Transform } from '../src/scene-v2-transform-finalizer.ts';
import { finalizeFoxholeSurfacePlacement } from '../src/surface-placement.ts';
import { foxholeFoundationBuildSurfaces, foxholeFoundationSurfaceAt } from '../src/foundation-build-surfaces.ts';
import { createFoxholeSpatialProjection } from '../src/scene-v2-spatial-transforms.ts';
import { resolveFoxholeEntityStructureSockets } from '../src/effective-structure-sockets.ts';
import { isTrenchConnector } from '../src/trench-connector.ts';

const catalog = new Map(Object.entries(assets));
const ownerId = 'nixie.foxhole-planner';
const transform = { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
function structure(entityId: string, assetId: string, x = 0, y = 0, rotation = 0): Entity {
    return { entityId, revision: 1, components: [
        { ownerId: 'nixie.core', componentId: 'transform', version: 1, definitionAvailable: true,
            data: { ...transform, x, y, rotation } },
        { ownerId, componentId: 'asset', version: 1, definitionAvailable: true, data: { catalogId: 'foxhole.structures', assetId } },
        { ownerId, componentId: 'socket-attachments', version: 1, definitionAvailable: true, data: { attachments: [] } },
    ] };
}
const subject = structure('subject', 'fortt3');
const distant = structure('far', 'fortt3', 3500);
const socket = 'transforms.socket-snapping';
const surface = 'transforms.surface-placement';
function pathEntity(id: string, key: string, x = 0) {
    const entity = structure(id, key, x);
    const data = createFoxholeSceneV2SplineProductData(key, assets[key]!.connector!);
    entity.components.push({ ownerId, componentId: 'spline-connector', definitionAvailable: true, version: 1, data });
    return entity;
}

test('group pruning preserves secondary sockets, occupied links, paths, and full deck results', () => {
    const peer = structure('peer', 'fortt3', 800);
    const moving = new Set([subject.entityId, peer.entityId]);
    const reverse = structure('reverse', 'fortt3', -3200);
    reverse.components[2]!.data.attachments = [{ localSocketName: 'a', targetSocketName: 'b', targetEntityId: 'peer' }];
    const path = pathEntity('pipe', 'facilitypipe', -3200);
    path.components.at(-1)!.data.startAttachmentNodeId = 'anchor';
    const anchor = structure('anchor', 'fortt3', -3100);
    const floor = structure('floor', 'foundation012x2t1', 800);
    const layer = structure('layer', 'fortt3');
    layer.components.splice(1);
    const parent = { ownerId: 'nixie.core', componentId: 'hierarchy', definitionAvailable: true, version: 1, data: { parentId: 'layer' } };
    const far = structure('far', 'fortt3', 3500);
    far.components.push(parent);
    const port = resolveFoxholeEntityStructureSockets(peer, assets.fortt3!).find(socket =>
        socket.x > 0 && socketCompatibility(socket, socket) > 0)!;
    const target = structure('target', 'fortt3', 800 + 2 * port.x + 3, 2 * port.y, Math.PI);
    target.components.push(parent);
    const entities = [subject, peer, layer, target, reverse, path, anchor, floor, far];
    for (const interaction of ['placement', 'planar-translation'] as const) {
        for (const snappingDisabled of [false, true]) {
            const request: Request = { contractVersion: 1, entityId: subject.entityId, transform, interaction,
                movingEntityIds: [...moving], snappingEnabled: !snappingDisabled, groundElevation: -50,
                context: { contractVersion: 1, entities, settings: { 'nixie.scene.snapFeedback': true } } };
            for (const system of [socket, surface]) {
                const keep = foxholePlacementCandidateFilter(system, subject.entityId, transform, request.context,
                    catalog, { moving, endpoint: false, snappingDisabled })!;
                const reduced = entities.filter(e => moving.has(e.entityId) || e === layer || keep(e));
                assert.ok(!reduced.includes(far));
                const narrowed = { ...request, context: { ...request.context, entities: reduced } };
                if (system === surface) {
                    assert.ok(reduced.includes(floor));
                    assert.deepEqual(finalizeFoxholeSurfacePlacement(narrowed), finalizeFoxholeSurfacePlacement(request));
                } else {
                    assert.ok([reverse, path, anchor].every(e => reduced.includes(e)));
                    const full = finalizeFoxholeSceneV2Transform(request);
                    const result = finalizeFoxholeSceneV2Transform(narrowed);
                    assert.equal(!!full.snap, !snappingDisabled);
                    assert.deepEqual({ ...result, transaction: result.transaction?.operations },
                        { ...full, transaction: full.transaction?.operations });
                }
            }
        }
    }
    const context: Request['context'] = { contractVersion: 1, entities };
    const filter = () => foxholePlacementCandidateFilter(socket, subject.entityId, transform, context,
        catalog, { moving, endpoint: false, snappingDisabled: false });
    layer.components[0]!.data.scaleX = 2;
    assert.ok(filter()!(far), 'a transformed layer cannot be compared using local distances');
    moving.add(path.entityId);
    assert.equal(filter(), undefined);
});

test('eligible static structures have identical render plans after translation across the catalog', () => {
    let checked = 0;
    for (const [id] of catalog) {
        const entity = structure('moving', id);
        const context: Request['context'] = { contractVersion: 1, entities: [entity, subject],
            settings: { [FOXHOLE_PLACEMENT_WARNING_SETTING_ID]: true, 'nixie.scene.invalidPlacement': false } };
        if (!canReuseFoxholeGroupTranslation(context, catalog)) continue;
        const translated = structure('moving', id, -127, 365);
        assert.deepEqual(renderFoxholeSceneV2Entity(translated, { ...context, entities: [translated, subject] }),
            renderFoxholeSceneV2Entity(entity, context), id);
        checked++;
    }
    assert.ok(checked);
    assert.equal(canReuseFoxholeGroupTranslation({ contractVersion: 1, entities: [subject, pathEntity('path', 'facilitypipe')] }, catalog), false);
    assert.equal(canReuseFoxholeGroupTranslation({ contractVersion: 1, entities: [subject],
        settings: { [FOXHOLE_PLACEMENT_WARNING_SETTING_ID]: true } }, catalog), false);
});

test('point placements preserve the full socket and deck solutions across the pinned catalog', () => {
    const rail = pathEntity('rail', 'railtrackspline', 1900);
    let compared = 0, snapped = 0, pruned = 0, decks = 0;
    for (const [id, asset] of catalog) {
        if (asset.isItem || asset.connector?.spline || isTrenchConnector(id)) continue;
        const moving = structure('subject', id);
        const sockets = resolveFoxholeEntityStructureSockets(moving, asset);
        const deck = foxholeFoundationBuildSurfaces(asset).length > 0;
        if (deck) decks++;
        for (const port of sockets) {
            // Rotate the target 180 degrees so the two authored ports face each other.
            const target = structure('target', id, 2 * port.x + 3, 2 * port.y, Math.PI);
            const request: Request = { contractVersion: 1, entityId: moving.entityId, transform, interaction: 'placement',
                context: { contractVersion: 1, entities: [moving, target, distant, rail], settings: { 'nixie.scene.snapFeedback': true } } };
            const keep = foxholePlacementCandidateFilter(socket, moving.entityId, transform, request.context, catalog)!;
            assert.ok(keep(target), id);
            const full = finalizeFoxholeSceneV2Transform(request);
            const reduced = request.context.entities.filter(e => e === moving || keep(e));
            const narrowed = { ...request, context: { ...request.context, entities: reduced } };
            const comparable = (result: typeof full) => ({ ...result, transaction: result.transaction?.operations });
            assert.deepEqual(comparable(finalizeFoxholeSceneV2Transform({ ...narrowed, preview: true })), comparable(full), id);
            assert.deepEqual(comparable(finalizeFoxholeSceneV2Transform(narrowed)), comparable(full), id);
            if (reduced.length < request.context.entities.length) pruned++;
            if (full.transaction) snapped++;
            compared++;
        }
        const floor = structure('floor', id);
        const context: Request['context'] = { contractVersion: 1, entities: [subject, floor, distant] };
        const filter = foxholePlacementCandidateFilter(surface, subject.entityId, transform, context, catalog)!;
        assert.equal(filter(floor), deck, id);
        const request: Request = { contractVersion: 1, entityId: subject.entityId, transform, interaction: 'placement', context };
        assert.deepEqual(finalizeFoxholeSurfacePlacement({ ...request,
            context: { ...context, entities: context.entities.filter(e => e === subject || filter(e)) } }),
            finalizeFoxholeSurfacePlacement(request), id);
        const raised = structure('raised', 'foundation012x2t1');
        const placement: Request = { ...request, groundElevation: -50,
            context: { contractVersion: 1, entities: [moving, raised, distant] } };
        const supports = foxholePlacementCandidateFilter(surface, moving.entityId, transform, placement.context, catalog);
        if (asset.isEmplacedWeapon) {
            assert.equal(supports, undefined, id);
        } else {
            assert.ok(supports);
            const entities = placement.context.entities.filter(e => e === moving || supports(e));
            const expected = finalizeFoxholeSurfacePlacement(placement);
            assert.deepEqual(finalizeFoxholeSurfacePlacement({ ...placement, context: { ...placement.context, entities } }), expected, id);
        }
    }
    assert.ok(compared && snapped && pruned && decks);
});

test('defer connector paths, unknown assets and scaled frames, and respect enlarged socket tolerances', () => {
    const path = structure('span', 'facilitypipe', 3500);
    path.components.push({ ownerId, componentId: 'spline-connector', version: 1, definitionAvailable: true, data: {} });
    const filter = (entities: Entity[], settings: Request['context']['settings'] = {}) =>
        foxholePlacementCandidateFilter(socket, entities[0]!.entityId, transform, { contractVersion: 1, entities, settings }, catalog);
    assert.ok(filter([subject, path])!(path));
    assert.equal(filter([subject, distant], { 'nixie.scene.snapDebug': true }), undefined);
    assert.equal(filter([path, subject]), undefined);
    assert.equal(filter([structure('missing', 'unknown'), subject]), undefined);
    assert.ok(filter([subject])!(structure('missing', 'unknown', 3000)));
    assert.equal(filter([subject])!(distant), false);
    const atLimit = structure('edge', 'fortt3', 790);
    assert.equal(filter([subject])!(atLimit), false);
    assert.ok(filter([subject], { 'nixie.foxhole-planner.socket.minimum-capture': '640' })!(atLimit));
    const child = structure('child', 'fortt3');
    child.components.push({ ownerId: 'nixie.core', componentId: 'hierarchy', version: 1, definitionAvailable: true, data: { parentId: 'layer' } });
    const layer = structure('layer', 'fortt3');
    layer.components[0]!.data.scaleX = 0.5;
    assert.equal(filter([child, layer]), undefined);
});

test('point placement preserves reverse-link repairs, snapped seams and elevated decks with snapping on or off', () => {
    const reverse = structure('reverse', 'fortt3', 2400);
    reverse.components[2]!.data.attachments = [{ localSocketName: 'GoneSocket', targetEntityId: subject.entityId,
        targetSocketName: 'FrontFortSocket' }];
    const neighbor = structure('right', 'fortt3', 160), other = structure('below', 'fortt3', 0, 160);
    const deck = structure('deck', 'foundation012x2t1', 0, 0, Math.PI / 2);
    deck.components.push({ ownerId: 'nixie.core', componentId: 'spatial-transform', version: 1,
        definitionAvailable: true, data: { elevation: 125, rotationX: 0.07, rotationY: 0.12, scaleZ: 1 } });
    for (const snappingDisabled of [true, false]) {
        const request: Request = { contractVersion: 1, entityId: subject.entityId, transform: { ...transform, x: 2 },
            interaction: 'placement', snappingEnabled: !snappingDisabled, groundElevation: -30,
            context: { contractVersion: 1, entities: [subject, neighbor, reverse, other, distant, deck],
                settings: { 'nixie.scene.snapFeedback': true, 'nixie.foxhole-planner.foundation.snap-rotation': true } } };
        const reduced = (system: string) => {
            const keep = foxholePlacementCandidateFilter(system, subject.entityId, request.transform, request.context, catalog,
                { endpoint: false, snappingDisabled })!;
            return { ...request, context: { ...request.context, entities: request.context.entities.filter(e => e === subject || keep(e)) } };
        };
        const snapRequest = reduced(socket);
        assert.equal(snapRequest.context.entities.includes(neighbor), !snappingDisabled);
        assert.ok(snapRequest.context.entities.includes(reverse));
        const compare = (input: Request) => {
            const result = finalizeFoxholeSceneV2Transform(input);
            return { ...result, transaction: result.transaction?.operations };
        };
        const reference = compare(request);
        assert.ok(reference.transaction?.some(op => op.entityId === reverse.entityId));
        assert.equal(reference.transaction?.some(op => op.entityId === other.entityId), !snappingDisabled);
        assert.deepEqual(compare(snapRequest), reference);
        const expected = finalizeFoxholeSurfacePlacement(request);
        assert.ok((expected.transform.elevation ?? 0) > 100);
        assert.deepEqual(finalizeFoxholeSurfacePlacement(reduced(surface)), expected);
    }
});

test('spline placements preserve compatible ports, occupied peers, path anchors and deck supports across the catalog', () => {
    const targets = [...catalog].filter(([, asset]) => !asset.connector && !asset.isItem).map(([id, asset]) => {
        const entity = structure(id, id);
        return { entity, ports: resolveFoxholeEntityStructureSockets(entity, asset), asset };
    });
    let pruned = 0, matched = 0, paths = 0;
    for (const [key, asset] of catalog) {
        if (!asset.connector || (!asset.connector.spline && !isTrenchConnector(key))) continue;
        const path = structure('span', key);
        const data = createFoxholeSceneV2SplineProductData(key, asset.connector);
        data.startAttachmentNodeId = 'anchor';
        path.components.push({ ownerId, componentId: 'spline-connector', definitionAvailable: true, version: 1, data });
        const context: Request['context'] = { contractVersion: 1, entities: [path, distant] };
        const filter = (system: string) => foxholePlacementCandidateFilter(system, 'span', transform, context, catalog,
            { endpoint: true, snappingDisabled: false });
        const sockets = resolveFoxholeEntityAttachmentSockets(path, asset);
        const keep = filter('transforms.spline-socket-snapping');
        const deck = filter(surface)!;
        paths++;
        if (!sockets.length) { assert.equal(keep, undefined); continue; }
        assert.ok(keep);
        assert.ok(keep(path));
        assert.ok(keep(structure('anchor', 'fortt3')));
        const occupied = structure('occupied', 'fortt3');
        occupied.components[2]!.data.attachments = [{ targetEntityId: 'span' }];
        assert.ok(keep(occupied));
        for (const { entity, ports, asset: target } of targets) {
            if (foxholeFoundationBuildSurfaces(target).length) assert.ok(deck(entity));
            if (ports.some(port => sockets.some(socket => socketCompatibility(socket, port)))) {
                assert.ok(keep(entity), key + ' -> ' + entity.entityId);
                matched++;
            }
            if (!keep(entity)) pruned++;
        }
    }
    assert.ok(paths && matched && pruned);
});

test('spline placement matches the full finalizer for both endpoints, including free placement and deck height', () => {
    const deck = structure('deck', 'foundation012x2t1');
    const peer = structure('power', 'powerbox');
    const compare = (system: string, input: Request) => {
        if (system === surface) return finalizeFoxholeSurfacePlacement(input);
        const result = finalizeFoxholeSceneV2Transform(input);
        return { ...result, transaction: result.transaction?.operations };
    };
    let solved = 0, reduced = 0;
    for (const [key, asset] of catalog) {
        if (!asset.connector || (!asset.connector.spline && !isTrenchConnector(key))) continue;
        const path = structure('span', key);
        const data = createFoxholeSceneV2SplineProductData(key, asset.connector);
        path.components.push({ ownerId, componentId: 'spline-connector', definitionAvailable: true, version: 1, data });
        for (const snappingDisabled of [false, true]) for (const handleId of ['start', 'end'] as const) {
            const request: Request = { contractVersion: 1, entityId: path.entityId, transform, interaction: 'placement',
                snappingEnabled: !snappingDisabled, geometryGesture: { phase: 'commit', handleId, snappingEnabled: !snappingDisabled,
                    worldPoint: { x: 38.4, y: 0.0128 }, hoveredEntityIds: [] },
                context: { contractVersion: 1, entities: [path, peer, distant, deck], settings: { 'nixie.scene.snapFeedback': true } } };
            for (const system of ['transforms.spline-socket-snapping', surface]) {
                const keep = foxholePlacementCandidateFilter(system, path.entityId, transform, request.context, catalog,
                    { endpoint: true, snappingDisabled });
                if (!keep) continue;
                const entities = request.context.entities.filter(entity => entity === path || keep(entity));
                if (entities.length < request.context.entities.length) reduced++;
                const full = compare(system, request);
                for (const phase of ['preview', 'commit'] as const) {
                    const narrowed = compare(system, { ...request, context: { ...request.context, entities },
                        geometryGesture: { ...request.geometryGesture!, phase } });
                    assert.deepEqual(narrowed, full, [key, system, handleId, phase, snappingDisabled].join(' '));
                }
                solved++;
            }
        }
    }
    assert.ok(solved && reduced);
});

test('spline placement keeps one-sided trench anchors even when they cannot accept a new snap', () => {
    const path = pathEntity('path', 'facilitypipe'), trench = pathEntity('trench', 'trenchconnectort1');
    trench.components[2]!.data.attachments = [{ localSocketName: 'BackSocket', targetEntityId: subject.entityId,
        targetSocketName: 'FrontFortSocket' }];
    const context: Request['context'] = { contractVersion: 1, entities: [path, trench, subject, distant] };
    for (const snappingDisabled of [false, true]) {
        const keep = foxholePlacementCandidateFilter('transforms.spline-socket-snapping', path.entityId,
            transform, context, catalog, { endpoint: true, snappingDisabled })!;
        assert.equal(keep(subject), true);
        assert.equal(keep(distant), false);
    }
});

test('one path does not disable point filtering in a bunker field, and linked paths retain their complete topology', () => {
    const field = Array.from({ length: 240 }, (_, i) => structure('fort-' + i, 'fortt3', 800 + i % 16 * 160, Math.floor(i / 16) * 160));
    const target = structure('target', 'fortt3', 160);
    const rail = pathEntity('rail', 'railtrackspline', 2400);
    const trench = pathEntity('trench', 'trenchconnectort1', 1700);
    Object.assign(trench.components[3]!.data, { startAttachmentNodeId: 'fort-0', startAttachmentSocketName: 'FrontFortSocket' });
    trench.components[2]!.data.attachments = [{ localSocketName: 'FrontSocket', targetEntityId: 'fort-2', targetSocketName: 'BackFortSocket' }];
    field[3]!.components[2]!.data.attachments = [{ localSocketName: 'FrontFortSocket', targetEntityId: 'trench', targetSocketName: 'BackSocket' }];
    for (const snappingDisabled of [false, true]) for (const paths of [[rail], [rail, trench]]) {
        const request: Request = { contractVersion: 1, entityId: subject.entityId, transform: { ...transform, x: 2 },
            interaction: 'placement', snappingEnabled: !snappingDisabled, context: { contractVersion: 1,
                entities: [subject, target, ...field, ...paths], settings: { 'nixie.scene.snapFeedback': true } } };
        const keep = foxholePlacementCandidateFilter(socket, subject.entityId, request.transform, request.context,
            catalog, { endpoint: false, snappingDisabled })!;
        const reduced = request.context.entities.filter(e => e === subject || keep(e));
        assert.deepEqual(reduced, [subject, ...(snappingDisabled ? [] : [target]),
            ...(paths.includes(trench) ? [field[0], field[2], field[3]] : []), ...paths]);
        const run = (entities: Entity[]) => {
            const result = finalizeFoxholeSceneV2Transform({ ...request, context: { ...request.context, entities } });
            return { ...result, transaction: result.transaction?.operations };
        };
        assert.deepEqual(run(reduced), run(request.context.entities));
    }
});

test('both rotation references use the same tilted deck as the full scene', () => {
    const deck = structure('deck', 'foundation012x2t1', 0, 0, Math.PI / 3);
    const spatial = (elevation: number, rotationX = 0) => ({ ownerId: 'nixie.core', componentId: 'spatial-transform',
        version: 1, definitionAvailable: true, data: { elevation, rotationX, rotationY: 0, scaleZ: 1 } });
    deck.components.push(spatial(90, 0.21));
    const floor = foxholeFoundationSurfaceAt(deck, assets.foundation012x2t1!, createFoxholeSpatialProjection([deck]))!;
    const moving = structure('moving', 'fortt3');
    moving.components.push(spatial(floor([0, 0, 0])!));
    const span = pathEntity('span', 'facilitypipe');
    const context: Request['context'] = { contractVersion: 1, entities: [moving, span, distant, deck],
        settings: { 'nixie.scene.rotationReference': true, 'nixie.foxhole-planner.foundation.snap-rotation': true } };
    for (const item of [moving, span]) {
        const keep = foxholePlacementCandidateFilter(surface, item.entityId, transform, context, catalog)!;
        const entities = context.entities.filter(e => e === item || keep(e));
        assert.deepEqual(entities, item === moving ? [moving, deck] : [span]);
        for (const snappingEnabled of [true, false]) {
            const request: Request = { contractVersion: 1, entityId: item.entityId, transform, interaction: 'transform', snappingEnabled, context };
            const expected = finalizeFoxholeSurfacePlacement(request);
            assert.equal(expected.transform.rotation !== undefined, item === moving && snappingEnabled);
            assert.deepEqual(finalizeFoxholeSurfacePlacement({ ...request, context: { ...context, entities } }), expected);
        }
    }
});

test('single drag previews preserve detachment, breakaway and reacquisition against a full commit', () => {
    const moving = structure('moving', 'fortt3');
    const original = structure('original', 'fortt3', 160);
    const next = structure('next', 'fortt3', 1120);
    const rail = pathEntity('path', 'railtrackspline', 2400);
    moving.components[2]!.data.attachments = [{ localSocketName: 'FrontFortSocket', targetEntityId: 'original',
        targetSocketName: 'BackFortSocket' }];
    original.components[2]!.data.attachments = [{ localSocketName: 'BackFortSocket', targetEntityId: 'moving',
        targetSocketName: 'FrontFortSocket' }];
    const entities = [moving, original, rail, next, distant];
    for (const snappingDisabled of [true, false]) for (const [x, travel] of [[5, 5], [5, 100], [550, 550], [955, 955]] as const) {
        const pose = { ...transform, x };
        const request: Request = { contractVersion: 1, entityId: moving.entityId, transform: pose, interaction: 'planar-translation',
            movingEntityIds: [moving.entityId], snappingEnabled: !snappingDisabled, context: { contractVersion: 1, entities,
                settings: { 'nixie.scene.snapFeedback': true, 'nixie.scene.socketBreakawayTravel': String(travel),
                    'nixie.scene.socketBreakawayRenderScale': '3' } } };
        const keep = foxholePlacementCandidateFilter(socket, moving.entityId, pose, request.context,
            catalog, { endpoint: false, snappingDisabled })!;
        // Studio always includes the moving entity and the original outgoing reference.
        const narrowed = entities.filter(e => e === moving || e === original || keep(e));
        assert.ok(narrowed.length < entities.length);
        const run = (sample: Entity[]) => {
            const result = finalizeFoxholeSceneV2Transform({ ...request, context: { ...request.context, entities: sample } });
            return { ...result, transaction: result.transaction?.operations };
        };
        const full = run(entities);
        assert.deepEqual(run(narrowed), full);
        assert.equal(!!full.snap, !snappingDisabled && (travel === 100 || travel === 955));
        if (travel === 5 || travel === 550) assert.ok(full.transaction?.some(op => op.entityId === original.entityId));
    }
});

test('moving between different decks preserves the starting heading and elevation with Shift on or off', () => {
    const first = structure('first', 'foundation012x2t1', 0, 0, 0.25);
    const second = structure('second', 'foundation012x2t1', 1000, 0, 0.8);
    second.components.push({ ownerId: 'nixie.core', componentId: 'spatial-transform', version: 1,
        definitionAvailable: true, data: { elevation: 75, rotationX: 0.1 } });
    const z = foxholeFoundationSurfaceAt(first, assets.foundation012x2t1!, createFoxholeSpatialProjection([first]))!([0, 0, 0])!;
    const entities = [subject, distant, first, second];
    for (const snappingDisabled of [true, false]) {
        const pose = { ...transform, x: 1000 };
        const request: Request = { contractVersion: 1, entityId: subject.entityId, transform: pose, interaction: 'planar-translation',
            movingEntityIds: [subject.entityId], snappingEnabled: !snappingDisabled, groundElevation: -50,
            geometryGesture: { phase: 'commit', handleId: 'object-translation', worldPoint: { x: 1000, y: 0 },
                snappingEnabled: !snappingDisabled, hoveredEntityIds: [] },
            context: { contractVersion: 1, entities, settings: { 'nixie.scene.dragStartPosition': [0, 0, z].join(','),
                'nixie.scene.dragStartRotation': '0', 'nixie.foxhole-planner.foundation.snap-rotation': true } } };
        const keep = foxholePlacementCandidateFilter(surface, subject.entityId, pose, request.context,
            catalog, { endpoint: false, snappingDisabled })!;
        const narrowed = entities.filter(e => e === subject || keep(e));
        assert.deepEqual(narrowed, [subject, first, second]);
        const full = finalizeFoxholeSurfacePlacement(request);
        assert.ok((full.transform.elevation ?? 0) > 75);
        assert.equal(full.transform.rotation !== undefined, !snappingDisabled);
        assert.deepEqual(finalizeFoxholeSurfacePlacement({ ...request, preview: true,
            geometryGesture: { ...request.geometryGesture!, phase: 'preview' },
            context: { ...request.context, entities: narrowed } }), full);
    }
});
