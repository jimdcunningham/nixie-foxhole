import type { NixieExtensionRenderNodeV1, NixieSpatialMarkerV1 } from '@nixiejs/extension-sdk/scene-v2';
import type { FoxholeSceneV2AssetMetadata } from './scene-v2-asset-metadata.ts';
import type { FoxholeSceneV2SplineConnectorData } from './scene-v2-spline-connectors.ts';
import { resolveConnectorBehavior, requiresStraightConnectorSocketAlignment, usesSocketFacingEndRotation } from './connector-behavior.ts';
import { resolveFacilityPipeSideSocketsFromPath } from './connector-side-sockets.ts';
import { foxholeSceneV2ConnectorEndpoints, sampleFoxholeSceneV2Connector, useFoxholeConnectorOverstretchPreview } from './scene-v2-connector-path.ts';
import { railArcEndRotation, railUsesBothHeadings } from './rail-connector-path.ts';
import { renderFoxholeSocketIndicatorGroups, resolveFoxholeSocketDisplayKind, resolveFoxholeSocketDisplayFlow, FOXHOLE_SOCKET_DISPLAY_SETTING_IDS,
    FOXHOLE_POWER_SOCKET_COLOR, FOXHOLE_PIPE_SOCKET_COLORS, FOXHOLE_ALL_SOCKETS_SETTING_ID, renderFoxholeSocketStatusGroups,
    foxholeUtilitySocketLabel } from './scene-v2-socket-overlays.ts';
import { FOXHOLE_SPLINE_CONNECTOR_RENDER_LANE, foxholeRenderLane } from './render-lanes.ts';

function normalizedAngle(value: number): number {
    let angle = value % (Math.PI * 2);
    if (angle > Math.PI) {
        angle -= Math.PI * 2;
    }
    if (angle < -Math.PI) {
        angle += Math.PI * 2;
    }
    return angle;
}

export function resolveFoxholeConnectorDisplaySockets(data: FoxholeSceneV2SplineConnectorData, asset: FoxholeSceneV2AssetMetadata) {
    const templates = asset.overlaySockets ?? [];
    const named = new Map<string, (typeof templates)[number]>();
    for (const socket of templates) {
        if (socket.name && !named.has(socket.name)) {
            named.set(socket.name, socket);
        }
    }
    const fallback = (preferred: string | undefined) => named.get(preferred ?? '') ?? templates.find(socket => resolveFoxholeSocketDisplayKind(socket) === 'power') ?? templates[0];
    const source = (role: 'start' | 'end') => {
        const name = (role === 'start' ? data.startSocketName : data.endSocketName)
            || (role === 'start' ? asset.connector?.backSocketName : asset.connector?.frontSocketName);
        return name ? { ...(named.get(name) ?? fallback(role === 'start' ? data.endSocketName : data.startSocketName)), name } : null;
    };
    const behavior = resolveConnectorBehavior(data.foxholeKey, asset.connector);
    const socketFacing = usesSocketFacingEndRotation(data.foxholeKey, behavior);
    const chord = Math.atan2(data.endY - data.startY, data.endX - data.startX);
    let endRotation = data.endRotation;
    if (behavior.railTrack && !railUsesBothHeadings(data)) {
        const { start, end } = foxholeSceneV2ConnectorEndpoints(data);
        endRotation = railArcEndRotation(start, end);
    }
    const resolved = (['start', 'end'] as const).flatMap(role => {
        const socket = source(role);
        if (!socket?.socketTags) {
            return [];
        }
        const storedRotation = role === 'start' ? data.startRotation : endRotation;
        const visual = behavior.powerline || requiresStraightConnectorSocketAlignment(data.foxholeKey)
            ? chord + (role === 'end' && socketFacing && !behavior.powerline ? Math.PI : 0)
            : storedRotation;
        const rotation = normalizedAngle(visual + (role === 'start' || socketFacing ? Math.PI : 0));
        return [{ socket, endpoint: role as 'start' | 'end' | 'side', kind: resolveFoxholeSocketDisplayKind(socket), flow: resolveFoxholeSocketDisplayFlow(socket),
            x: role === 'start' ? data.startX : data.endX, y: role === 'start' ? data.startY : data.endY, rotation }];
    });
    const template = source('start') ?? source('end');
    if (data.foxholeKey.toLowerCase() === 'facilitypipe' && template?.socketTags && !useFoxholeConnectorOverstretchPreview(data)) {
        const span = asset.renderLayers.span ?? asset.renderLayers.underlay;
        const offset = Math.max(2, (span?.height ?? 8) * 0.5);
        resolved.push(...resolveFacilityPipeSideSocketsFromPath(sampleFoxholeSceneV2Connector(data, asset), offset).map(point => ({
            socket: { ...template, name: point.name }, endpoint: 'side' as const, kind: resolveFoxholeSocketDisplayKind(template), flow: resolveFoxholeSocketDisplayFlow(template),
            x: point.x, y: point.y, rotation: point.rotation,
        })));
    }
    return resolved;
}

function visibleConnectorSockets(data: FoxholeSceneV2SplineConnectorData, asset: FoxholeSceneV2AssetMetadata | undefined,
    attachments: unknown, settings: Readonly<Record<string, boolean>>) {
    if (!asset || (!settings[FOXHOLE_SOCKET_DISPLAY_SETTING_IDS[0]] && !settings[FOXHOLE_SOCKET_DISPLAY_SETTING_IDS[1]])) {
        return [];
    }
    const occupied = new Set(Array.isArray(attachments)
        ? attachments.flatMap(value => value && typeof value === 'object' && !Array.isArray(value)
            && typeof value.localSocketName === 'string'
            ? [value.localSocketName]
            : [])
        : []);
    return resolveFoxholeConnectorDisplaySockets(data, asset).flatMap<ReturnType<typeof resolveFoxholeConnectorDisplaySockets>[number] & { kind: 'power' | 'pipe'; }>(entry => {
        if (occupied.has(entry.socket.name) || (entry.endpoint !== 'side' && typeof data[`${entry.endpoint}AttachmentNodeId`] === 'string'
            && typeof data[`${entry.endpoint}AttachmentSocketName`] === 'string')) {
            return [];
        }
        if (entry.kind === 'power' && settings[FOXHOLE_SOCKET_DISPLAY_SETTING_IDS[0]] === true) {
            return [{ ...entry, kind: 'power' as const }];
        }
        if (entry.kind === 'pipe' && settings[FOXHOLE_SOCKET_DISPLAY_SETTING_IDS[1]] === true) {
            return [{ ...entry, kind: 'pipe' as const }];
        }
        return [];
    });
}

export function renderFoxholeConnectorSpatialMarkers(data: FoxholeSceneV2SplineConnectorData & { startZ?: number; endZ?: number; },
    asset: FoxholeSceneV2AssetMetadata | undefined, attachments: unknown, settings: Readonly<Record<string, boolean>>): NixieSpatialMarkerV1[] {
    return visibleConnectorSockets(data, asset, attachments, settings).slice(0, 128).map((entry, index) => ({
        id: `connector-socket-${index}`, point: [entry.x, entry.y, entry.endpoint === 'start' ? data.startZ ?? 0
            : entry.endpoint === 'end' ? data.endZ ?? 0 : ((data.startZ ?? 0) + (data.endZ ?? 0)) / 2],
        color: entry.kind === 'power' ? FOXHOLE_POWER_SOCKET_COLOR : FOXHOLE_PIPE_SOCKET_COLORS[entry.flow],
        label: settings[FOXHOLE_ALL_SOCKETS_SETTING_ID] === true ? entry.socket.name.slice(0, 128) : foxholeUtilitySocketLabel(entry.kind, entry.flow),
    }));
}

export function renderFoxholeConnectorSocketOverlays(data: FoxholeSceneV2SplineConnectorData, asset: FoxholeSceneV2AssetMetadata | undefined,
    attachments: unknown, settings: Readonly<Record<string, boolean>>): NixieExtensionRenderNodeV1[] {
    const sockets = visibleConnectorSockets(data, asset, attachments, settings);
    const occupied = new Set<string>(Array.isArray(attachments) ? attachments.flatMap(value => value && typeof value === 'object'
        && !Array.isArray(value) && typeof value.localSocketName === 'string' ? [value.localSocketName] : []) : []);
    const allSockets = asset && settings[FOXHOLE_ALL_SOCKETS_SETTING_ID] === true ? resolveFoxholeConnectorDisplaySockets(data, asset) : [];
    for (const entry of allSockets) if (entry.endpoint !== 'side' && typeof data[`${entry.endpoint}AttachmentNodeId`] === 'string'
        && typeof data[`${entry.endpoint}AttachmentSocketName`] === 'string') occupied.add(entry.socket.name);
    const showLabels = settings[FOXHOLE_SOCKET_DISPLAY_SETTING_IDS[2]] === true;
    const children = settings[FOXHOLE_ALL_SOCKETS_SETTING_ID] === true
        ? renderFoxholeSocketStatusGroups(allSockets, occupied, data.foxholeKey, showLabels,
            { connector: true, worldUpright: requiresStraightConnectorSocketAlignment(data.foxholeKey) })
        : renderFoxholeSocketIndicatorGroups(sockets, showLabels, 'spline-socket');
    return [{ id: 'spline-connector-socket-presentation', kind: 'group', ...foxholeRenderLane(FOXHOLE_SPLINE_CONNECTOR_RENDER_LANE),
        presentation: { contractVersion: 1, excludeFromBounds: true },
        children }];
}
