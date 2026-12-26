import type { NixieComponentEntitySnapshotV1 } from '@nixiejs/extension-sdk/scene-v2';
import type { FoxholeSceneV2AssetMetadata, FoxholeSceneV2BuildSocketMetadata } from './scene-v2-asset-metadata.ts';
import type { FoxholeSceneV2SplineConnectorData } from './scene-v2-spline-connectors.ts';
import { normalizeFoxholeBuildSocketName } from './bunker-statistics-sockets.ts';
import { resolveFoxholeEntityStructureSockets } from './effective-structure-sockets.ts';
import { resolveFoxholeConnectorDisplaySockets } from './scene-v2-connector-socket-overlays.ts';
import { railPathSocket, readRailPathSocket } from './rail-path-sockets.ts';
import { sampleFoxholeSceneV2Connector } from './scene-v2-connector-path.ts';

/** These sockets are defined along the deformed host, not at a stored endpoint. */
export function isPipeSideSocket(key: string, name: string) {
    return key === 'facilitypipe' && /^(?:left|right)socket$/i.test(normalizeFoxholeBuildSocketName(name));
}

/** A branch references its host directly. It also needs the anchors shaping that host.
 * Follow only intermediate sockets, never every reciprocal link in the network. */
export function splineJunctionAnchors(subject: NixieComponentEntitySnapshotV1,
    entities: ReadonlyMap<string, NixieComponentEntitySnapshotV1>): string[] {
    const spline = (entity?: NixieComponentEntitySnapshotV1) => entity?.components.find(component =>
        component.ownerId === 'nixie.foxhole-planner' && component.componentId === 'spline-connector'
        && component.definitionAvailable)?.data;
    const initial = spline(subject);
    if (!initial) return [];
    const pending = [initial];
    const seen = new Set([subject.entityId]);
    const anchors = new Set<string>();
    for (const data of pending) {
        for (const role of ['start', 'end']) {
            const id = data[role + 'AttachmentNodeId'];
            if (typeof id !== 'string' || seen.has(id)) continue;
            const host = spline(entities.get(id));
            const name = String(data[role + 'AttachmentSocketName'] ?? '');
            if (!host || !(readRailPathSocket(name) || isPipeSideSocket(String(host.foxholeKey), name))) continue;
            seen.add(id);
            pending.push(host);
            for (const anchor of [host.startAttachmentNodeId, host.endAttachmentNodeId]) {
                if (typeof anchor === 'string' && anchor !== subject.entityId && entities.has(anchor)) anchors.add(anchor);
            }
            if (anchors.size >= 32) return [...anchors].slice(0, 32);
        }
    }
    return [...anchors];
}

/** Attached connectors target the same deformed sockets as their visible endpoint/side markers. */
export function resolveFoxholeEntityAttachmentSockets(entity: NixieComponentEntitySnapshotV1,
    asset: FoxholeSceneV2AssetMetadata | null | undefined,
    resolvedSpline?: FoxholeSceneV2SplineConnectorData & { startZ?: number; endZ?: number }): FoxholeSceneV2BuildSocketMetadata[] {
    const templates = resolveFoxholeEntityStructureSockets(entity, asset);
    const spline = entity.components.find(component => component.ownerId === 'nixie.foxhole-planner'
        && component.componentId === 'spline-connector' && component.definitionAvailable);
    const connector = entity.components.find(component => component.ownerId === 'nixie.foxhole-planner'
        && component.componentId === 'connector' && component.definitionAvailable);
    if (!spline && connector && Array.isArray(connector.data.points)) {
        const points = connector.data.points;
        if (points.length < 4 || !points.every(value => typeof value === 'number' && Number.isFinite(value))) return [];
        return (['start', 'end'] as const).flatMap(role => {
            const name = connector.data[`${role}SocketName`]
                ?? (role === 'start' ? asset?.connector?.backSocketName : asset?.connector?.frontSocketName);
            const template = templates.find(socket => normalizeFoxholeBuildSocketName(socket.name) === normalizeFoxholeBuildSocketName(name));
            if (!template) return [];
            const index = role === 'start' ? 0 : points.length - 2;
            const neighbor = role === 'start' ? 2 : index - 2;
            const x = points[index] as number, y = points[index + 1] as number;
            return [{ ...template, x, y, z: 0,
                rotation: Math.atan2(y - (points[neighbor + 1] as number), x - (points[neighbor] as number)) }];
        });
    }
    if (!spline || !asset) return templates;
    const data = resolvedSpline ?? spline.data as unknown as FoxholeSceneV2SplineConnectorData;
    const points = resolveFoxholeConnectorDisplaySockets(data, asset);
    const sockets: FoxholeSceneV2BuildSocketMetadata[] = points.map(point => ({
        ...templates.find(template => normalizeFoxholeBuildSocketName(template.name) === normalizeFoxholeBuildSocketName(point.socket.name)),
        name: point.socket.name, x: point.x, y: point.y,
        z: point.endpoint === 'start' ? data.startZ ?? 0
            : point.endpoint === 'end' ? data.endZ ?? 0 : ((data.startZ ?? 0) + (data.endZ ?? 0)) / 2,
        rotation: point.rotation,
        socketTags: point.socket.socketTags,
    }));
    const occupancy = entity.components.find(component => component.ownerId === 'nixie.foxhole-planner'
        && component.componentId === 'socket-attachments' && component.definitionAvailable)?.data.attachments;
    const names = Array.isArray(occupancy) ? occupancy.flatMap(entry => {
        const name = entry && typeof entry === 'object' && 'localSocketName' in entry ? entry.localSocketName : undefined;
        return typeof name === 'string' && readRailPathSocket(name) ? [name] : [];
    }) : [];
    if (names.length) {
        const path = sampleFoxholeSceneV2Connector(data, asset);
        for (const name of names) {
            const socket = railPathSocket(data.foxholeKey, path, name, data);
            if (socket) sockets.push(socket);
        }
    }
    return sockets;
}
