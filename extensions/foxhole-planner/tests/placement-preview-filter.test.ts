import assert from 'node:assert/strict';
import test from 'node:test';
import type { NixieComponentEntitySnapshotV1 as Entity, NixieTransformFinalizeRequestV1 as Request } from '@nixiejs/extension-sdk/scene-v2';
import assets from '#foxhole-scene-v2-assets';
import { foxholePlacementPreviewFilter } from '../src/placement-preview-filter.ts';
import { finalizeFoxholeSceneV2Transform } from '../src/scene-v2-transform-finalizer.ts';
import { finalizeFoxholeSurfacePlacement } from '../src/surface-placement.ts';
import { foxholeFoundationBuildSurfaces } from '../src/foundation-build-surfaces.ts';
import { resolveFoxholeEntityStructureSockets } from '../src/effective-structure-sockets.ts';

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

test('point previews preserve the full socket and deck solutions across the pinned catalog', () => {
    let compared = 0, snapped = 0, pruned = 0, decks = 0;
    for (const [id, asset] of catalog) {
        if (asset.isItem || asset.isVehicle || asset.connector || asset.isEmplacedWeapon) continue;
        const moving = structure('subject', id);
        const sockets = resolveFoxholeEntityStructureSockets(moving, asset);
        const deck = foxholeFoundationBuildSurfaces(asset).length > 0;
        if (deck) decks++;
        for (const port of sockets) {
            // Rotate the target 180 degrees so the two authored ports face each other.
            const target = structure('target', id, 2 * port.x + 3, 2 * port.y, Math.PI);
            const request: Request = { contractVersion: 1, entityId: moving.entityId, transform, interaction: 'placement',
                context: { contractVersion: 1, entities: [moving, target, distant], settings: { 'nixie.scene.snapFeedback': true } } };
            const keep = foxholePlacementPreviewFilter(socket, moving.entityId, transform, request.context, catalog)!;
            assert.ok(keep(target), id);
            const full = finalizeFoxholeSceneV2Transform(request);
            const reduced = request.context.entities.filter(e => e === moving || keep(e));
            const preview = finalizeFoxholeSceneV2Transform({ ...request, context: { ...request.context, entities: reduced } });
            const comparable = (result: typeof full) => ({ ...result, transaction: result.transaction?.operations });
            assert.deepEqual(comparable(preview), comparable(full), id);
            if (reduced.length < 3) pruned++;
            if (full.transaction) snapped++;
            compared++;
        }
        const floor = structure('floor', id);
        const context: Request['context'] = { contractVersion: 1, entities: [subject, floor, distant] };
        const filter = foxholePlacementPreviewFilter(surface, subject.entityId, transform, context, catalog)!;
        assert.equal(filter(floor), deck, id);
        const request: Request = { contractVersion: 1, entityId: subject.entityId, transform, interaction: 'placement', context };
        assert.deepEqual(finalizeFoxholeSurfacePlacement({ ...request,
            context: { ...context, entities: context.entities.filter(e => e === subject || filter(e)) } }),
            finalizeFoxholeSurfacePlacement(request), id);
    }
    assert.ok(compared && snapped && pruned && decks);
});

test('defer connector paths, unknown assets and scaled frames, and respect enlarged socket tolerances', () => {
    const path = structure('span', 'facilitypipe', 3500);
    path.components.push({ ownerId, componentId: 'spline-connector', version: 1, definitionAvailable: true, data: {} });
    const filter = (entities: Entity[], settings: Request['context']['settings'] = {}) =>
        foxholePlacementPreviewFilter(socket, entities[0]!.entityId, transform, { contractVersion: 1, entities, settings }, catalog);
    assert.equal(filter([subject, path]), undefined);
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
