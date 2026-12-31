import type { FoxholeSceneV2SplineConnectorData } from './scene-v2-spline-connectors.ts';
import type { NixieComponentEntitySnapshotV1 as Entity } from '@nixiejs/extension-sdk/scene-v2';
import { normalizeFoxholeBuildSocketName } from './bunker-statistics-sockets.ts';
import { isTrenchConnector } from './trench-connector.ts';

type End = 'start' | 'end';
type Targets = readonly Entity[] | ((id: string) => Entity | undefined);

const normalizeSocket = (value: unknown) => normalizeFoxholeBuildSocketName(value).toLowerCase();

export function trenchEndAttachment(entity: Entity, end: End) {
    const data = entity.components.find(component => component.ownerId === 'nixie.foxhole-planner'
        && component.componentId === 'spline-connector' && component.definitionAvailable)?.data;
    if (typeof data?.foxholeKey !== 'string' || !isTrenchConnector(data.foxholeKey)) return null;
    const socketName = normalizeSocket(data[`${end}SocketName`] ?? (end === 'start' ? 'BackSocket' : 'FrontSocket'));
    const occupancy = entity.components.find(component => component.ownerId === 'nixie.foxhole-planner'
        && component.componentId === 'socket-attachments' && component.definitionAvailable)?.data.attachments;
    const reverse = Array.isArray(occupancy) ? occupancy.find(row => row && typeof row === 'object' && !Array.isArray(row)
        && normalizeSocket(row.localSocketName) === socketName) : undefined;
    const reverseLink = reverse && typeof reverse === 'object' && !Array.isArray(reverse) ? reverse : undefined;
    const targetId = data[`${end}AttachmentNodeId`] || reverseLink?.targetEntityId;
    if (typeof targetId !== 'string') return null;
    const targetSocket = normalizeSocket(data[`${end}AttachmentSocketName`] || reverseLink?.targetSocketName);
    return { targetId, targetSocket };
}

export function trenchEndRotationTarget(entity: Entity, end: End, entities: Targets) {
    const link = trenchEndAttachment(entity, end);
    if (!link) return null;
    const { targetId, targetSocket } = link;
    const target = typeof entities === 'function' ? entities(targetId) : entities.find(candidate => candidate.entityId === targetId);
    const connector = target?.components.find(component => component.ownerId === 'nixie.foxhole-planner'
        && component.definitionAvailable && (component.componentId === 'spline-connector' || component.componentId === 'connector'));
    const peerEnd = (['start', 'end'] as const).find(role => targetSocket && targetSocket === normalizeSocket(
        connector?.data[`${role}SocketName`] ?? (role === 'start' ? 'BackSocket' : 'FrontSocket')));
    return { target, connector, peerEnd, targetSocket };
}

// A structure snapped onto an existing connector records occupancy on the
// connector instead of writing the spline's endpoint fields. Resolve that
// direction too, without turning a connector-to-connector join into a cycle.
export function withTrenchStructureLinks(entity: Entity, spline: FoxholeSceneV2SplineConnectorData, entities: Targets) {
    if (!isTrenchConnector(spline.foxholeKey)) return spline;
    let result = spline;
    for (const end of ['start', 'end'] as const) {
        if (spline[`${end}AttachmentNodeId`]) continue;
        const link = trenchEndRotationTarget(entity, end, entities);
        if (!link?.target || link.connector || !link.targetSocket || link.target.entityId === entity.entityId) continue;
        result = { ...result, [`${end}AttachmentNodeId`]: link.target.entityId, [`${end}AttachmentSocketName`]: link.targetSocket };
    }
    return result;
}
