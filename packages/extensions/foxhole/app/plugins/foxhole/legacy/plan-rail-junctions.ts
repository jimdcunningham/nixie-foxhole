import type { BoardNodeSnapshot } from '#nixie/plugins/nixie/board/types/node.ts';
import { nearestRailPathSocket, railPathSocketPolicy } from '../../../../../../../extensions/foxhole-planner/src/rail-path-sockets.ts';
import { sampleFoxholeSceneV2Connector } from '../../../../../../../extensions/foxhole-planner/src/scene-v2-connector-path.ts';
import { sampleConnectorSplinePath } from '../../../../../../../extensions/foxhole-planner/src/spline-ribbon-mesh.ts';
import type { FoxholeSplineConnectorState } from '../nixie/spline-connector.ts';
import { isLegacyRailAlongBezierSocket } from './plan-legacy-ignored-sockets.ts';
import type { LegacySocketAttachmentFinding } from './plan-socket-mapper.ts';

type Rail = { legacyId: number; legacyKey?: string | null; foxholeKey: string; connections?: Record<string, Record<string, number | string>> | null };

export function restoreLegacyRailJunctions(entities: readonly Rail[], snapshots: readonly BoardNodeSnapshot[], ids: ReadonlyMap<number, string>) {
    const byLegacyId = new Map(entities.map(entity => [entity.legacyId, entity]));
    const byId = new Map(snapshots.map(snapshot => [snapshot.id, snapshot]));
    const seen = new Set<string>();
    const findings: LegacySocketAttachmentFinding[] = [];
    const isPath = (entity: Rail, socket: string | number) =>
        isLegacyRailAlongBezierSocket(entity.foxholeKey, socket, entity);
    for (const entity of entities) for (const [socket, peers] of Object.entries(entity.connections ?? {})) {
        if (!peers || typeof peers !== 'object') continue;
        for (const [peerId, peerSocket] of Object.entries(peers)) {
            const peer = byLegacyId.get(Number(peerId));
            if (!peer || peer === entity) continue;
            const [host, hostSocket, branch, branchSocket] = isPath(entity, socket)
                ? [entity, Number(socket), peer, Number(peerSocket)] : [peer, Number(peerSocket), entity, Number(socket)];
            if (!isPath(host, hostSocket) || (branchSocket !== 0 && branchSocket !== 1)) continue;
            const key = `${host.legacyId}:${hostSocket}:${branch.legacyId}:${branchSocket}`;
            if (seen.has(key)) continue;
            seen.add(key);
            const hostId = ids.get(host.legacyId), branchId = ids.get(branch.legacyId);
            const main = byId.get(hostId ?? '')?.state as FoxholeSplineConnectorState | undefined;
            const spur = byId.get(branchId ?? '')?.state as FoxholeSplineConnectorState | undefined;
            const policy = railPathSocketPolicy(host.foxholeKey);
            if (hostId && branchId && main?.start && main.end && spur?.start && spur.end && policy
                && policy.mask === railPathSocketPolicy(branch.foxholeKey)?.mask) {
                const role = branchSocket === 0 ? 'start' : 'end';
                const endpoint = spur[role], name = spur[`${role}SocketName`];
                if (name && !spur[`${role}Attachment`] && !spur.socketAttachments?.[name]) {
                    const rotate = (x: number, y: number, angle: number) => ({
                        x: x * Math.cos(angle) - y * Math.sin(angle), y: x * Math.sin(angle) + y * Math.cos(angle),
                    });
                    const world = rotate(endpoint.x, endpoint.y, spur.rotation);
                    const point = rotate(world.x + spur.x - main.x, world.y + spur.y - main.y, -main.rotation);
                    // A station faces into the branch. Its end tangent points out
                    // of the branch, so V2 reverses that socket when attaching.
                    const angle = endpoint.rotation + spur.rotation - main.rotation + (role === 'end' ? Math.PI : 0);
                    // The station name encodes a fraction of the rendered rail
                    // arc, which can differ from the legacy cubic's arc length.
                    const path = sampleFoxholeSceneV2Connector({
                        ...main, blueprint: main.blueprint ?? false,
                        startX: main.start.x, startY: main.start.y, startRotation: main.start.rotation,
                        endX: main.end.x, endY: main.end.y, endRotation: main.end.rotation,
                        endAttachmentNodeId: main.endAttachment?.nodeId,
                    });
                    const direction = { x: Math.cos(angle), y: Math.sin(angle) };
                    const occupied = Object.keys(main.socketAttachments ?? {});
                    let station = nearestRailPathSocket(main.foxholeKey, path, point, direction, occupied, 16, 32);
                    if (!station) {
                        // Game Kitchen's rail Bézier used handles 40% of the chord
                        // (foxhole/types.js). A recorded branch may be on that
                        // curve but well outside the new arc's snap distance.
                        const legacy = sampleConnectorSplinePath(main.start, main.end, {
                            minLength: main.minLength, maxLength: main.maxLength, minRadius: main.minRadius,
                            maxRadius: main.maxRadius > main.minRadius ? main.maxRadius : undefined,
                            defaultHandleLength: Math.hypot(main.end.x - main.start.x, main.end.y - main.start.y) * 0.4,
                            curveT: 1, maxArcAngleDeg: main.maxArcAngleDeg, maxTargetAngleDeg: main.maxTargetAngleDeg,
                        });
                        station = nearestRailPathSocket(main.foxholeKey, legacy, point, direction, occupied, 16, 32, path);
                    }
                    if (station) {
                        const link = { nodeId: hostId, socketName: station.name };
                        (main.socketAttachments ??= {})[station.name] = { nodeId: branchId, socketName: name };
                        (spur.socketAttachments ??= {})[name] = link;
                        spur[`${role}Attachment`] = link;
                        continue;
                    }
                }
            }
            findings.push({ entityId: host.legacyId, foxholeKey: host.foxholeKey, legacySocketId: String(hostSocket),
                peerEntityId: String(branch.legacyId), peerSocketId: String(branchSocket), reason: 'misaligned_after_import' });
        }
    }
    return findings;
}
