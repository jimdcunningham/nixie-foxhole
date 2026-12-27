import type { BoardNodeSnapshot } from '#nixie/plugins/nixie/board/types/node.ts';
import { FOXHOLE_FOUNDATION_HEIGHT_TOLERANCE, foxholeFoundationBuildSurfaces } from '../../../../../../../extensions/foxhole-planner/src/foundation-build-surfaces.ts';
import { visitFoxholeRailDecks, type FoxholeLevelFoundationDeck } from '../../../../../../../extensions/foxhole-planner/src/foundation-support-seams.ts';
import { railPathSocket, railPathSocketPolicy } from '../../../../../../../extensions/foxhole-planner/src/rail-path-sockets.ts';
import { usesBiarcRailPath } from '../../../../../../../extensions/foxhole-planner/src/connector-behavior.ts';
import { sampleRailConnectorPath } from '../../../../../../../extensions/foxhole-planner/src/rail-connector-path.ts';
import type { FoxholeStructureCatalog } from '../nixie/catalog.ts';
import type { FoxholeSplineConnectorState } from '../nixie/spline-connector.ts';
import type { FoxholeStructureState } from '../nixie/types.ts';
import type { LegacyPlanStubNode } from './plan-importer.ts';

function worldPoint(state: FoxholeStructureState | FoxholeSplineConnectorState) {
    const cos = Math.cos(state.rotation), sin = Math.sin(state.rotation);
    return ({ x, y }: { x: number; y: number }) => ({
        x: state.x + cos * x - sin * y,
        y: state.y + sin * x + cos * y,
    });
}

// Game Kitchen recorded only the gauge. Resolve the surface after connection
// reconciliation, without re-creating snapshots or changing their junctions.
export function selectLegacyRailVariants(snapshots: readonly BoardNodeSnapshot[], nodes: readonly LegacyPlanStubNode[],
    catalog: FoxholeStructureCatalog) {
    const rails = nodes.filter(node => node.legacyKey === 'rail_large_gauge' || node.legacyKey === 'rail_small_gauge');
    if (!rails.length) return;
    const byId = new Map(snapshots.map(snapshot => [snapshot.id, snapshot]));
    const decks: FoxholeLevelFoundationDeck[] = [];
    for (const snapshot of snapshots) {
        const state = snapshot.state as FoxholeStructureState;
        const structure = catalog.structureByKey[state.foxholeKey];
        if (!structure || state.destroyed || state.packaged || state.blueprint) continue;
        for (const surface of foxholeFoundationBuildSurfaces(structure)) {
            decks.push({ entityId: String(snapshot.id), elevation: surface.elevation, polygon: surface.polygon.map(worldPoint(state)) });
        }
    }
    // Nearly coplanar slabs share one level in Planner. Keep connected zero-slope
    // tracks exactly level even when adjacent cooked colliders differ by a millimetre.
    let level = -Infinity;
    for (const deck of decks.sort((a, b) => a.elevation - b.elevation)) {
        if (deck.elevation - level > FOXHOLE_FOUNDATION_HEIGHT_TOLERANCE) level = deck.elevation;
        deck.elevation = level;
    }
    const alternatives = Object.values(catalog.structureByKey).filter(item => item.connector?.behavior?.railTrack
        && item.bIsBuiltOnLandscape !== false && usesBiarcRailPath(item.id));
    const tracks = new Map<string, {
        node: LegacyPlanStubNode; snapshot: BoardNodeSnapshot; state: FoxholeSplineConnectorState;
        path: ReturnType<typeof sampleRailConnectorPath>; mask: number; elevation: number; startZ: number; endZ: number;
    }>();
    for (const node of rails) {
        const snapshot = node.nodeId && byId.get(node.nodeId);
        if (!snapshot) continue;
        const state = snapshot.state as FoxholeSplineConnectorState;
        const original = catalog.structureByKey[state.foxholeKey];
        const policy = railPathSocketPolicy(state.foxholeKey);
        if (!original?.connector?.behavior?.railTrack || original.bIsBuiltOnLandscape !== false
            || !policy || !state.start || !state.end) continue;
        const path = sampleRailConnectorPath(state.start, state.end, true);
        if (!(path.totalLength > 0)) continue;
        let elevation = 0, startZ = 0, endZ = 0;
        visitFoxholeRailDecks(path.points.map(worldPoint(state)), decks, (height, samples) => {
            if (samples.every(sample => sample !== 'unsupported')) elevation = Math.max(elevation, height);
            if (samples[0] !== 'unsupported') startZ = Math.max(startZ, height);
            if (samples.at(-1) !== 'unsupported') endZ = Math.max(endZ, height);
        });
        tracks.set(String(snapshot.id), { node, snapshot, state, path, mask: policy.mask, elevation, startZ, endZ });
    }

    // The same joint can fall just inside the deck on one track and outside
    // on its neighbour. Both sockets must use the same physical elevation.
    for (const track of tracks.values()) {
        for (const end of ['start', 'end'] as const) {
            const link = track.state[`${end}Attachment`];
            const host = link && tracks.get(link.nodeId);
            if (!link || !host) continue;
            const peer = link.socketName === host.state.startSocketName ? 'startZ'
                : link.socketName === host.state.endSocketName ? 'endZ' : undefined;
            if (peer) track[`${end}Z`] = host[peer] = Math.max(track[`${end}Z`], host[peer]);
        }
    }

    for (const track of tracks.values()) {
        const { node, snapshot, state, elevation } = track;
        // A branch can meet a graded host between its two ends. Use the
        // same socket height as the renderer, even when the XY lies on a slab.
        const endpointHeight = (end: 'start' | 'end') => {
            const link = state[`${end}Attachment`];
            const host = link && tracks.get(link.nodeId);
            const station = link && host && railPathSocket(host.state.foxholeKey, host.path, link.socketName, host);
            return station?.z ?? track[`${end}Z`];
        };
        const startZ = endpointHeight('start'), endZ = endpointHeight('end');
        if (!elevation || startZ !== elevation || endZ !== elevation) {
            const matches = alternatives.filter(item => railPathSocketPolicy(item.id)?.mask === track.mask);
            if (matches.length !== 1) continue;
            const id = matches[0]!.id;
            const asset = catalog.assetByKey[id];
            if (!asset) continue;
            node.resolvedKey = state.foxholeKey = id;
            if (!node.name?.trim()) snapshot.key = asset.name;
        }
        // Legacy z is draw order. A transition can have just one end on a deck.
        if (startZ) snapshot.state.startZ = startZ;
        if (endZ) snapshot.state.endZ = endZ;
    }
}
