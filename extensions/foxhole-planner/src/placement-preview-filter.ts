import type { NixieComponentEntitySnapshotV1 as Entity, NixieEntityRendererContextV1 as Context,
    NixieTransformV1 } from '@nixiejs/extension-sdk/scene-v2';
import type { FoxholeSceneV2AssetMetadata as Asset } from './scene-v2-asset-metadata.ts';
import { resolveFoxholeEntityStructureSockets } from './effective-structure-sockets.ts';
import { foxholeFoundationBuildSurfaces } from './foundation-build-surfaces.ts';
import { readFoxholeSceneV2CoreTransform } from './scene-v2-core-transforms.ts';
import { resolveFoxholeEntityAttachmentSockets } from './scene-v2-attachment-sockets.ts';
import { socketCompatibility } from './socket-compatibility.ts';
import { socketCaptureReach, socketTolerances } from './socket-capture.ts';

const owner = 'nixie.foxhole-planner';
const assetId = (entity: Entity) => entity.components.find(c => c.ownerId === owner && c.componentId === 'asset'
    && c.definitionAvailable)?.data.assetId;
const parent = (entity: Entity) => entity.components.find(c => c.ownerId === 'nixie.core'
    && c.componentId === 'hierarchy' && c.definitionAvailable)?.data.parentId;
const connector = (entity: Entity) => entity.components.some(c => c.ownerId === owner
    && (c.componentId === 'connector' || c.componentId === 'spline-connector'));
const attachments = (entity: Entity) => entity.components.find(c => c.ownerId === owner
    && c.componentId === 'socket-attachments' && c.definitionAvailable)?.data.attachments;

// A peer path's intermediate sockets can move with either anchor. Keep every
// path, including branches, plus typed endpoint references and occupancy-only
// trench links. Studio retains their ancestors before applying this predicate.
function pathDependencies(entities: readonly Entity[]) {
    const paths = new Set<string>();
    const anchors = new Set<string>();
    for (const entity of entities) {
        for (const component of entity.components) {
            if (component.ownerId !== owner || (component.componentId !== 'spline-connector' && component.componentId !== 'connector')) continue;
            paths.add(entity.entityId);
            for (const end of ['start', 'end']) {
                const reference = component.data[end + 'Attachment'];
                const id = component.data[end + 'AttachmentNodeId']
                    ?? (reference && typeof reference === 'object' && !Array.isArray(reference) ? reference.nodeId : undefined);
                if (typeof id === 'string') anchors.add(id);
            }
            const links = attachments(entity);
            if (Array.isArray(links)) for (const link of links) {
                if (link && typeof link === 'object' && !Array.isArray(link)
                    && typeof link.targetEntityId === 'string') anchors.add(link.targetEntityId);
            }
        }
    }
    return { paths, anchors };
}

function radius(entity: Entity, asset: Asset, scale: { x: number; y: number; z: number }) {
    let bound = 0;
    for (const socket of resolveFoxholeEntityStructureSockets(entity, asset)) {
        bound = Math.max(bound, Math.hypot(socket.x * scale.x, socket.y * scale.y, (socket.z ?? 0) * scale.z));
    }
    return bound;
}

// Retained stationary snapshots are immutable. An edit or catalog replacement
// changes one of the two identities, including modification and scale changes.
const bounds = new WeakMap<Entity, { asset: Asset; x: number; y: number; radius: number }>();

// Positions vary through a drag. Compatibility depends only on names, tags
// and the target's immutable snapshot. Retain just the latest query per target.
const socketMatches = new WeakMap<Entity, { asset: Asset; query: string; matches: boolean }>();

export function foxholePlacementCandidateFilter(systemId: string, entityId: string, transform: NixieTransformV1,
    context: Context, assets: ReadonlyMap<string, Asset>, options?: { endpoint: boolean; snappingDisabled: boolean }):
    ((candidate: Entity) => boolean) | undefined {
    const subject = context.entities.find(e => e.entityId === entityId);
    const lookup = (entity: Entity) => assets.get(String(assetId(entity)));
    const asset = subject && lookup(subject);
    if (!subject || !asset) return;
    const surface = systemId === 'transforms.surface-placement';
    const deck = (entity: Entity) => {
        const target = lookup(entity);
        return !target || foxholeFoundationBuildSurfaces(target).length > 0;
    };
    if (surface && context.settings?.['nixie.scene.rotationReference'] === true) {
        // Both Shift states share this query. Neither can use a deck heading
        // for a foundation, vehicle or path.
        return asset.isItem || asset.isVehicle || asset.category === 'foundation' || asset.connector || connector(subject)
            ? () => false : deck;
    }
    if (options?.endpoint) {
        if (!subject.components.some(c => c.ownerId === owner && c.componentId === 'spline-connector')
            || context.settings?.['nixie.scene.snapDebug'] === true) return;
        if (!surface && systemId !== 'transforms.spline-socket-snapping') return;
        const search = !surface && !options.snappingDisabled;
        const sockets = search ? resolveFoxholeEntityAttachmentSockets(subject, asset) : [];
        if (search && !sockets.length) return;
        // Peer paths can expose intermediate sockets. Keep their anchors and
        // occupied structures too, including one-sided connections in old saves.
        const query = JSON.stringify(sockets.map(socket => [socket.name, socket.socketTags]));
        const { paths, anchors } = pathDependencies(context.entities);
        return entity => {
            if (paths.has(entity.entityId) || anchors.has(entity.entityId)) return true;
            const target = lookup(entity);
            if (!target || target.connector) return true;
            const links = attachments(entity);
            if (Array.isArray(links) && links.length) return true;
            if (surface) return foxholeFoundationBuildSurfaces(target).length > 0;
            if (!search) return false;
            const cached = socketMatches.get(entity);
            if (cached?.asset === target && cached.query === query) return cached.matches;
            const matches = resolveFoxholeEntityStructureSockets(entity, target).some(port =>
                sockets.some(socket => socketCompatibility(socket, port) > 0));
            socketMatches.set(entity, { asset: target, query, matches });
            return matches;
        };
    }
    if (systemId !== 'transforms.socket-snapping' && !surface) return;
    // A rigid catwalk or valve can have connector metadata but no editable
    // path. Its structure sockets use the same geometry as other point stamps.
    if (connector(subject) || asset.connector?.spline) return;

    if (surface) {
        // Guns additionally need every pad and any weapon occupying one.
        if (asset.isEmplacedWeapon) return;
        // Static placements sample decks at the origin. Studio retains direct
        // attachments and parents even if they have no build surface.
        return deck;
    }

    // Debug draws even out-of-range sockets.
    if (context.settings?.['nixie.scene.snapDebug'] === true) return;
    const frame = parent(subject);
    if (frame) {
        const layer = context.entities.find(e => e.entityId === frame);
        if (!layer || parent(layer)) return;
        const pose = readFoxholeSceneV2CoreTransform(layer);
        if (!pose || pose.rotation.x || pose.rotation.y || pose.scale.x !== 1 || pose.scale.y !== 1) return;
    }
    const pose = readFoxholeSceneV2CoreTransform(subject);
    if (!pose) return;
    const moving = radius(subject, asset, { x: transform.scaleX, y: transform.scaleY, z: pose.scale.z });
    const tolerance = socketTolerances(context.settings);
    const capture = socketCaptureReach(tolerance, context.viewport?.renderScale);
    const reach = capture + tolerance.releaseBuffer;
    // One socket can move by reach, then the rotated opposite socket is at
    // most a diameter away. Keep the finalizer's one-unit seam tolerance too.
    const limit = 3 * moving + reach + 1;
    const { paths, anchors } = pathDependencies(context.entities);
    return entity => {
        if (paths.has(entity.entityId) || anchors.has(entity.entityId) || parent(entity) !== frame) return true;
        const target = lookup(entity);
        if (!target) return true;
        // The host retains outgoing references. The finalizer can also repair a
        // one-sided link from outside snap range, even when snapping is disabled.
        const links = attachments(entity);
        if (Array.isArray(links) && links.some(link => link && typeof link === 'object' && !Array.isArray(link)
            && typeof link.targetEntityId === 'string' && (link.targetEntityId === entityId || paths.has(link.targetEntityId)))) return true;
        if (options?.snappingDisabled) return false;
        let bound = bounds.get(entity);
        if (bound?.asset !== target) {
            const stationary = readFoxholeSceneV2CoreTransform(entity);
            if (!stationary) return true;
            bound = { asset: target, x: stationary.position.x, y: stationary.position.y,
                radius: radius(entity, target, stationary.scale) };
            bounds.set(entity, bound);
        }
        const dx = transform.x - bound.x, dy = transform.y - bound.y;
        return !(dx * dx + dy * dy > (limit + bound.radius) ** 2);
    };
}
