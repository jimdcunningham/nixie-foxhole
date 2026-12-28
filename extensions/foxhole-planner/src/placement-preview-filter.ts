import type { NixieComponentEntitySnapshotV1 as Entity, NixieEntityRendererContextV1 as Context,
    NixieTransformV1 } from '@nixiejs/extension-sdk/scene-v2';
import type { FoxholeSceneV2AssetMetadata as Asset } from './scene-v2-asset-metadata.ts';
import { resolveFoxholeEntityStructureSockets } from './effective-structure-sockets.ts';
import { foxholeFoundationBuildSurfaces } from './foundation-build-surfaces.ts';
import { readFoxholeSceneV2CoreTransform } from './scene-v2-core-transforms.ts';
import { socketCaptureReach, socketTolerances } from './socket-capture.ts';

const owner = 'nixie.foxhole-planner';
const assetId = (entity: Entity) => entity.components.find(c => c.ownerId === owner && c.componentId === 'asset'
    && c.definitionAvailable)?.data.assetId;
const parent = (entity: Entity) => entity.components.find(c => c.ownerId === 'nixie.core'
    && c.componentId === 'hierarchy' && c.definitionAvailable)?.data.parentId;
const connector = (entity: Entity) => entity.components.some(c => c.ownerId === owner
    && (c.componentId === 'connector' || c.componentId === 'spline-connector'));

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

export function foxholePlacementPreviewFilter(systemId: string, entityId: string, transform: NixieTransformV1,
    context: Context, assets: ReadonlyMap<string, Asset>): ((candidate: Entity) => boolean) | undefined {
    if (systemId !== 'transforms.socket-snapping' && systemId !== 'transforms.surface-placement') return;
    const subject = context.entities.find(e => e.entityId === entityId);
    if (!subject || connector(subject)) return;
    const lookup = (entity: Entity) => assets.get(String(assetId(entity)));
    const asset = lookup(subject);
    if (!asset || asset.connector || asset.isVehicle || asset.isEmplacedWeapon) return;

    if (systemId === 'transforms.surface-placement') {
        // Static placements sample decks at the origin. Studio retains direct
        // attachments and parents even if they have no build surface.
        return entity => {
            const candidate = lookup(entity);
            return !candidate || foxholeFoundationBuildSurfaces(candidate).length > 0;
        };
    }

    // Debug draws even out-of-range sockets. Linked paths can depend on
    // another entity well outside their own footprint. Keep both queries intact.
    if (context.settings?.['nixie.scene.snapDebug'] === true || context.entities.some(connector)) return;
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
    return entity => {
        if (parent(entity) !== frame) return true;
        const target = lookup(entity);
        if (!target) return true;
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
