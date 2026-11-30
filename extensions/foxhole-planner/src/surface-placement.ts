import type { NixieComponentEntitySnapshotV1 as Entity, NixieTransformFinalizeRequestV1 as Request,
    NixieTransformFinalizeResultV1 as Result } from '@nixiejs/extension-sdk/scene-v2';
import assets from '#foxhole-scene-v2-assets';
import type { FoxholeModelLayerMetadata } from './model-layer-nodes.ts';
import { createFoxholeSpatialProjection, type FoxholeSpatialPoint } from './scene-v2-spatial-transforms.ts';
import { foxholeFootprintPolygons, foxholePointInPolygon } from './scene-v2-footprints.ts';
import { foxholeAquaticWaterline } from './aquatic-placement.ts';
import { withFoxholeSceneV2TransformProposal } from './scene-v2-core-transforms.ts';

const data = (entity: Entity, owner: string, id: string) => entity.components.find(component =>
    component.ownerId === owner && component.componentId === id && component.definitionAvailable)?.data;
const planner = 'nixie.foxhole-planner';
const foundationAsset = (asset: FoxholeModelLayerMetadata) => asset.category === 'foundation' || /^Foundation/i.test(asset.codeName);

function foundationSurfaceAt(foundation: Entity, floor: FoxholeModelLayerMetadata,
    projection: ReturnType<typeof createFoxholeSpatialProjection>) {
    const height = floor.foundationSurfaceZ;
    if (height === undefined || !Number.isFinite(height)) return;
    const a = projection.toWorld(foundation, [0, 0, height]);
    const b = projection.toWorld(foundation, [1, 0, height]);
    const c = projection.toWorld(foundation, [0, 1, height]);
    const u = b.map((value, axis) => value - a[axis]!);
    const v = c.map((value, axis) => value - a[axis]!);
    const normal = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
    if (Math.abs(normal[2]!) < 1e-6) return;
    let polygons: ReturnType<typeof foxholeFootprintPolygons> | undefined;
    return ([x, y]: FoxholeSpatialPoint, above = -Infinity): number | undefined => {
        const z = a[2] - (normal[0]! * (x - a[0]) + normal[1]! * (y - a[1])) / normal[2]!;
        if (!Number.isFinite(z) || z <= above) return;
        const local = projection.toLocal(foundation, [x, y, z]);
        polygons ??= foxholeFootprintPolygons(floor);
        return polygons.some(polygon => foxholePointInPolygon({ x: local[0], y: local[1] }, polygon)) ? z : undefined;
    };
}

/** Explicit alignment uses the nearest floor to the current world height. Equal distances prefer the lower floor. */
export function proposeFoxholeFoundationAlignment(request: Request, metadata = assets as Record<string, FoxholeModelLayerMetadata>): Result {
    const result: Result = { contractVersion: 1, transform: { x: request.transform.x, y: request.transform.y } };
    const { entities } = request.context;
    const projection = createFoxholeSpatialProjection(entities);
    const subject = projection.entityById(request.entityId);
    if (!subject) return result;
    const assetFor = (entity: Entity) => metadata[String(data(entity, planner, 'asset')?.assetId)];
    const asset = assetFor(subject);
    const attached = data(subject, planner, 'socket-attachments')?.attachments;
    if (!asset || foundationAsset(asset) || asset.isVehicle || asset.isItem || asset.connector
        || data(subject, planner, 'spline-connector') || data(subject, planner, 'connector')
        || (Array.isArray(attached) && attached.length)) return result;
    const origin = projection.toWorld(subject, [0, 0, 0]);
    let target: number | undefined;
    let distance = Infinity;
    for (const entity of entities) {
        const floor = assetFor(entity);
        const appearance = data(entity, planner, 'appearance');
        if (!floor || appearance?.destroyed || appearance?.packaged || appearance?.blueprint) continue;
        const elevation = foundationSurfaceAt(entity, floor, projection)?.(origin);
        if (elevation === undefined) continue;
        const gap = Math.abs(elevation - origin[2]);
        if (gap < distance - 1e-6 || (Math.abs(gap - distance) <= 1e-6 && elevation < target!)) {
            target = elevation;
            distance = gap;
        }
    }
    if (target === undefined || distance < 1e-6) return result;
    const parentId = data(subject, 'nixie.core', 'hierarchy')?.parentId;
    const parent = typeof parentId === 'string' ? projection.entityById(parentId) : undefined;
    const world: FoxholeSpatialPoint = [origin[0], origin[1], target];
    const [x, y, elevation] = parent ? projection.toLocal(parent, world) : world;
    return { contractVersion: 1, transform: { x, y, elevation } };
}

/** Vertical surface query against authored foundation footprints and their packed floor mesh.
 * Borders, underground bases, vehicles and connector geometry are not support surfaces.
 */
export function finalizeFoxholeSurfacePlacement(request: Request, metadata = assets as Record<string, FoxholeModelLayerMetadata>): Result {
    const result: Result = { contractVersion: 1, transform: { x: request.transform.x, y: request.transform.y } };
    if (request.interaction !== 'placement' && request.interaction !== 'planar-translation') return result;
    const original = request.context.entities.find(entity => entity.entityId === request.entityId);
    if (!original) return result;
    const asset = metadata[String(data(original, 'nixie.foxhole-planner', 'asset')?.assetId)];
    const foundationSubject = asset && (asset.category === 'foundation' || /^Foundation/i.test(asset.codeName));
    if (!asset || asset.isItem || ((asset.isVehicle || foundationSubject) && request.groundElevation === undefined) || asset.connector
        || data(original, 'nixie.foxhole-planner', 'spline-connector') || data(original, 'nixie.foxhole-planner', 'connector')) return result;
    const moving = new Set(request.movingEntityIds ?? [original.entityId]);
    // Internal sockets retain the group's rigid pose. A stationary structure
    // connection owns XYZ; flexible connectors continue following their endpoints.
    for (const member of request.context.entities.filter(entity => moving.has(entity.entityId))) {
        const attachments = data(member, 'nixie.foxhole-planner', 'socket-attachments')?.attachments;
        if (Array.isArray(attachments) && attachments.some(attachment => {
            if (!attachment || typeof attachment !== 'object' || Array.isArray(attachment)) return false;
            if (moving.has(String(attachment.targetEntityId))) return false;
            const target = request.context.entities.find(entity => entity.entityId === attachment.targetEntityId);
            const targetAsset = target && metadata[String(data(target, 'nixie.foxhole-planner', 'asset')?.assetId)];
            return !target || (!targetAsset?.connector && !data(target, 'nixie.foxhole-planner', 'connector') && !data(target, 'nixie.foxhole-planner', 'spline-connector'));
        })) return result;
    }
    const subject = withFoxholeSceneV2TransformProposal(original, request.transform);
    const entities = request.context.entities.map(entity => entity.entityId === subject.entityId ? subject : entity);
    const projection = createFoxholeSpatialProjection(entities);
    const origin = projection.toWorld(subject, [0, 0, 0]);
    let surface = request.groundElevation ?? (moving.size > 1 ? origin[2] : 0);
    const members = moving.size > 1 ? entities.filter(entity => moving.has(entity.entityId)) : [subject];
    // The host's rigid-group support is measured at entity origins. In water,
    // compare the members' floating references instead of their hull bottoms.
    const water = request.waterElevation;
    const lowestOrigin = Math.min(...members.map(member => projection.toWorld(member, [0, 0, 0])[2]));
    const supportedByWater = water !== undefined && request.groundElevation !== undefined
        && Math.abs(request.groundElevation - (origin[2] + water - lowestOrigin)) < 0.01;
    let floatingSurface: number | undefined;
    if (supportedByWater) {
        const correction = Math.max(...members.map(member => {
            const memberAsset = metadata[String(data(member, 'nixie.foxhole-planner', 'asset')?.assetId)];
            const waterline = memberAsset && foxholeAquaticWaterline(memberAsset);
            return water - projection.toWorld(member, [0, 0, waterline ?? 0])[2];
        }));
        surface = floatingSurface = origin[2] + correction;
    }
    const supportedOrigins = members.filter(member => {
        const memberAsset = metadata[String(data(member, 'nixie.foxhole-planner', 'asset')?.assetId)];
        return memberAsset?.category !== 'foundation' && !/^Foundation/i.test(memberAsset?.codeName ?? '');
    }).map(member => projection.toWorld(member, [0, 0, 0]));
    for (const foundation of supportedOrigins.length ? entities : []) {
        if (moving.has(foundation.entityId)) continue;
        const floor = metadata[String(data(foundation, 'nixie.foxhole-planner', 'asset')?.assetId)];
        const heightAt = floor && foundationSurfaceAt(foundation, floor, projection);
        if (!heightAt) continue;
        for (const memberOrigin of supportedOrigins) {
            const height = heightAt(memberOrigin, surface - origin[2] + memberOrigin[2]);
            if (height !== undefined) surface = origin[2] + height - memberOrigin[2];
        }
    }
    const parentId = data(subject, 'nixie.core', 'hierarchy')?.parentId;
    const parent = entities.find(entity => entity.entityId === parentId);
    let placement: [number, number, number] = [origin[0], origin[1], surface];
    const waterline = foxholeAquaticWaterline(asset);
    if (request.interaction === 'placement' && waterline !== undefined && floatingSurface !== undefined
        && Math.abs(surface - floatingSurface) < 0.01) {
        const reference = projection.toWorld(subject, [0, 0, waterline]);
        placement = [origin[0] - (reference[0] - origin[0]), origin[1] - (reference[1] - origin[1]), surface];
    }
    const local = parent ? projection.toLocal(parent, placement) : placement;
    result.transform = { x: local[0]!, y: local[1]!, elevation: local[2]! };
    return result;
}
