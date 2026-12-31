import type {
    NixieComponentEntitySnapshotV1,
    NixieEntityRendererContextV1,
} from '@nixiejs/extension-sdk/scene-v2';
import type { FoxholeSceneV2AssetMetadata } from './scene-v2-asset-metadata.ts';
import { isPipeSideSocket, resolveFoxholeEntityAttachmentSockets } from './scene-v2-attachment-sockets.ts';
import { railPathSocketHasBranch, readRailPathSocket } from './rail-path-sockets.ts';
import type { FoxholeSceneV2ConnectorData } from './scene-v2-connectors.ts';
import { resolveConnectorBehavior, usesSocketFacingEndRotation } from './connector-behavior.ts';
import { trenchEndRotationTarget, withTrenchStructureLinks } from './trench-end-rotation.ts';
import type { FoxholeSceneV2SplineConnectorData } from './scene-v2-spline-connectors.ts';
import { readFoxholeSceneV2CoreTransform } from './scene-v2-core-transforms.ts';

export interface FoxholeSceneV2Matrix {
    a: number;
    b: number;
    c: number;
    d: number;
    tx: number;
    ty: number;
}

interface Attachment {
    nodeId: string;
    socketName: string;
}

interface ResolvedSocket {
    x: number;
    y: number;
    rotation: number;
}

const FOXHOLE_OWNER_ID = 'nixie.foxhole-planner';
const CORE_OWNER_ID = 'nixie.core';
const IDENTITY_MATRIX: FoxholeSceneV2Matrix = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };

function componentData(
    entity: NixieComponentEntitySnapshotV1,
    ownerId: string,
    componentId: string,
): Record<string, unknown> | undefined {
    return entity.components.find(component => (
        component.ownerId === ownerId
        && component.componentId === componentId
        && component.definitionAvailable
    ))?.data;
}

function finite(value: unknown, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function multiply(left: FoxholeSceneV2Matrix, right: FoxholeSceneV2Matrix): FoxholeSceneV2Matrix {
    return {
        a: left.a * right.a + left.c * right.b,
        b: left.b * right.a + left.d * right.b,
        c: left.a * right.c + left.c * right.d,
        d: left.b * right.c + left.d * right.d,
        tx: left.a * right.tx + left.c * right.ty + left.tx,
        ty: left.b * right.tx + left.d * right.ty + left.ty,
    };
}

function localMatrix(entity: NixieComponentEntitySnapshotV1): FoxholeSceneV2Matrix {
    const transform = readFoxholeSceneV2CoreTransform(entity);
    const rotation = finite(transform?.rotation.z, 0);
    const scaleX = finite(transform?.scale.x, 1);
    const scaleY = finite(transform?.scale.y, 1);
    const cosine = Math.cos(rotation);
    const sine = Math.sin(rotation);
    return {
        a: cosine * scaleX,
        b: sine * scaleX,
        c: -sine * scaleY,
        d: cosine * scaleY,
        tx: finite(transform?.position.x, 0),
        ty: finite(transform?.position.y, 0),
    };
}

/** Only share projections across immutable entity snapshots. */
export type FoxholeSceneV2MatrixCache = WeakMap<NixieComponentEntitySnapshotV1, {
    parentId: string;
    parent: FoxholeSceneV2Matrix;
    world: FoxholeSceneV2Matrix;
}>;

export function resolveFoxholeSceneV2WorldMatrices(
    context: NixieEntityRendererContextV1,
    cache?: FoxholeSceneV2MatrixCache,
    inherited?: ReadonlyMap<string, FoxholeSceneV2Matrix>,
): Map<string, FoxholeSceneV2Matrix> {
    const entities = new Map(context.entities.map(entity => [entity.entityId, entity]));
    const resolved = new Map<string, FoxholeSceneV2Matrix>(inherited);
    const resolving = new Set<string>();
    const resolve = (entityId: string): FoxholeSceneV2Matrix => {
        const existing = resolved.get(entityId);
        if (existing) {
            return existing;
        }
        const entity = entities.get(entityId);
        if (!entity || resolving.has(entityId)) {
            return IDENTITY_MATRIX;
        }
        const cached = cache?.get(entity);
        const id = cached?.parentId ?? componentData(entity, CORE_OWNER_ID, 'hierarchy')?.parentId;
        const parentId = typeof id === 'string' ? id : '';
        let parent = IDENTITY_MATRIX;
        if (parentId) {
            resolving.add(entityId);
            parent = resolve(parentId);
            resolving.delete(entityId);
        }
        // Resolve the full chain first. Replacing any ancestor gives descendants a new parent matrix.
        const world = cached?.parent === parent ? cached.world : multiply(parent, localMatrix(entity));
        if (cached?.world !== world) cache?.set(entity, { parentId, parent, world });
        resolved.set(entityId, world);
        return world;
    };
    for (const entityId of entities.keys()) {
        resolve(entityId);
    }
    return resolved;
}

export function invertFoxholeSceneV2Matrix(matrix: FoxholeSceneV2Matrix): FoxholeSceneV2Matrix | null {
    const determinant = matrix.a * matrix.d - matrix.b * matrix.c;
    if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-9) {
        return null;
    }
    const reciprocal = 1 / determinant;
    return {
        a: matrix.d * reciprocal,
        b: -matrix.b * reciprocal,
        c: -matrix.c * reciprocal,
        d: matrix.a * reciprocal,
        tx: (matrix.c * matrix.ty - matrix.d * matrix.tx) * reciprocal,
        ty: (matrix.b * matrix.tx - matrix.a * matrix.ty) * reciprocal,
    };
}

export function transformFoxholeSceneV2Point(matrix: FoxholeSceneV2Matrix, x: number, y: number): { x: number; y: number; } {
    return {
        x: matrix.a * x + matrix.c * y + matrix.tx,
        y: matrix.b * x + matrix.d * y + matrix.ty,
    };
}

function normalizedSocketName(value: string): string {
    const normalized = value.trim().replace(/_GEN_VARIABLE$/iu, '');
    return (normalized.includes(':') ? normalized.slice(normalized.lastIndexOf(':') + 1) : normalized).toLowerCase();
}

type AttachmentContext = NixieEntityRendererContextV1 & {
    entityById?: (id: string) => NixieComponentEntitySnapshotV1 | undefined;
};

function resolveSocket(
    link: Attachment | undefined,
    context: AttachmentContext,
    worldMatrices: Map<string, FoxholeSceneV2Matrix>,
    assetMetadataById: Record<string, FoxholeSceneV2AssetMetadata>,
    visited: ReadonlySet<string> = new Set(),
): ResolvedSocket | null {
    if (!link) {
        return null;
    }
    const entity = context.entityById ? context.entityById(link.nodeId) : context.entities.find(candidate => candidate.entityId === link.nodeId);
    const assetId = entity ? String(componentData(entity, FOXHOLE_OWNER_ID, 'asset')?.assetId
        ?? componentData(entity, FOXHOLE_OWNER_ID, 'spline-connector')?.foxholeKey ?? '') : '';
    const metadata = assetMetadataById[assetId];
    const expectedName = normalizedSocketName(link.socketName);
    if (!entity) return null;
    const host = (readRailPathSocket(link.socketName) || isPipeSideSocket(assetId, link.socketName))
        && componentData(entity, FOXHOLE_OWNER_ID, 'spline-connector');
    if (host && visited.has(entity.entityId)) return null;
    const resolvedHost = host ? resolveFoxholeSceneV2SplineAttachments(entity,
        host as unknown as FoxholeSceneV2SplineConnectorData, context, assetMetadataById, worldMatrices, visited) : undefined;
    const socket = resolveFoxholeEntityAttachmentSockets(entity, metadata, resolvedHost).find(candidate => normalizedSocketName(candidate.name) === expectedName);
    const world = worldMatrices.get(link.nodeId);
    if (!socket || !world) {
        return null;
    }
    const position = transformFoxholeSceneV2Point(world, socket.x, socket.y);
    const direction = transformFoxholeSceneV2Point(world, socket.x + Math.cos(socket.rotation), socket.y + Math.sin(socket.rotation));
    return {
        ...position,
        rotation: Math.atan2(direction.y - position.y, direction.x - position.x),
    };
}

function attachment(value: unknown): Attachment | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return undefined;
    }
    const input = value as Record<string, unknown>;
    return typeof input.nodeId === 'string' && typeof input.socketName === 'string'
        ? { nodeId: input.nodeId, socketName: input.socketName }
        : undefined;
}

function toLocal(socket: ResolvedSocket | null, inverseEntityWorld: FoxholeSceneV2Matrix | null): ResolvedSocket | null {
    if (!socket || !inverseEntityWorld) {
        return null;
    }
    const position = transformFoxholeSceneV2Point(inverseEntityWorld, socket.x, socket.y);
    const direction = transformFoxholeSceneV2Point(
        inverseEntityWorld,
        socket.x + Math.cos(socket.rotation),
        socket.y + Math.sin(socket.rotation),
    );
    return {
        ...position,
        rotation: Math.atan2(direction.y - position.y, direction.x - position.x),
    };
}

export function resolveFoxholeSceneV2ConnectorAttachments(
    entity: NixieComponentEntitySnapshotV1,
    data: FoxholeSceneV2ConnectorData & Record<string, unknown>,
    context: NixieEntityRendererContextV1,
    assetMetadataById: Record<string, FoxholeSceneV2AssetMetadata>,
): FoxholeSceneV2ConnectorData {
    const matrices = resolveFoxholeSceneV2WorldMatrices(context);
    const inverseEntityWorld = invertFoxholeSceneV2Matrix(matrices.get(entity.entityId) ?? localMatrix(entity));
    const start = toLocal(resolveSocket(attachment(data.startAttachment), context, matrices, assetMetadataById), inverseEntityWorld);
    const end = toLocal(resolveSocket(attachment(data.endAttachment), context, matrices, assetMetadataById), inverseEntityWorld);
    const points = [...data.points];
    if (start) {
        points.splice(0, 2, start.x, start.y);
    }
    if (end) {
        points.splice(points.length - 2, 2, end.x, end.y);
    }
    return { foxholeKey: data.foxholeKey, points };
}

export function resolveFoxholeSceneV2SplineAttachments(
    entity: NixieComponentEntitySnapshotV1,
    data: FoxholeSceneV2SplineConnectorData,
    context: AttachmentContext,
    assetMetadataById: Record<string, FoxholeSceneV2AssetMetadata>,
    matrices = resolveFoxholeSceneV2WorldMatrices(context),
    visited: ReadonlySet<string> = new Set(),
): FoxholeSceneV2SplineConnectorData {
    const targets = context.entityById ?? context.entities;
    data = withTrenchStructureLinks(entity, data, targets);
    const resolving = new Set(visited).add(entity.entityId);
    const inverseEntityWorld = invertFoxholeSceneV2Matrix(matrices.get(entity.entityId) ?? localMatrix(entity));
    const resolve = (prefix: 'start' | 'end') => {
        const nodeId = data[`${prefix}AttachmentNodeId`];
        const socketName = data[`${prefix}AttachmentSocketName`];
        return typeof nodeId === 'string' && typeof socketName === 'string'
            ? toLocal(resolveSocket({ nodeId, socketName }, context, matrices, assetMetadataById, resolving), inverseEntityWorld)
            : null;
    };
    const start = resolve('start');
    const end = resolve('end');
    const startRotation = trenchEndRotationTarget(entity, 'start', targets)?.connector ? data.startRotation : start?.rotation;
    const behavior = resolveConnectorBehavior(data.foxholeKey, assetMetadataById[data.foxholeKey]?.connector);
    const endRotation = trenchEndRotationTarget(entity, 'end', targets)?.connector ? data.endRotation
        : end && !usesSocketFacingEndRotation(data.foxholeKey, behavior)
            ? Math.atan2(-Math.sin(end.rotation), -Math.cos(end.rotation)) : end?.rotation;
    const occupancy = entity.components.find(component => component.ownerId === 'nixie.foxhole-planner'
        && component.componentId === 'socket-attachments' && component.definitionAvailable)?.data.attachments;
    const activeOccupancy = Array.isArray(occupancy) ? occupancy.flatMap(entry => {
        if (!entry || typeof entry !== 'object' || !('localSocketName' in entry) || typeof entry.localSocketName !== 'string') return [];
        if (readRailPathSocket(entry.localSocketName) && !railPathSocketHasBranch(entity.entityId, entry.localSocketName,
            context.entities.find(branch => 'targetEntityId' in entry && branch.entityId === entry.targetEntityId))) return [];
        return [[entry.localSocketName, entry]];
    }) : [];
    return {
        ...data,
        socketAttachments: Object.fromEntries(activeOccupancy),
        ...(start ? { startX: start.x, startY: start.y, startRotation } : {}),
        ...(end ? { endX: end.x, endY: end.y, endRotation } : {}),
    };
}
