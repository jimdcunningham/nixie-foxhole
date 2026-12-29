import type { NixieComponentEntitySnapshotV1 as Entity, NixieComponentJsonObjectV1 as Data } from '@nixiejs/extension-sdk/scene-v2';
import type { BoardNodeSnapshot } from '#nixie/plugins/nixie/board/types/node.ts';
import type { NixieInternalAttachmentRepair as Repair } from '#nixie-internal/desktop-extensions/internal-scene-v2-adapters.ts';
import { readSceneV2LegacySnapshot } from '#nixie-internal/desktop-extensions/scene-v2-large-text.ts';
import type { FoxholeSceneV2AssetMetadata as Asset } from '../../../../../../../extensions/foxhole-planner/src/scene-v2-asset-metadata.ts';
import { resolveFoxholeEntityStructureSockets } from '../../../../../../../extensions/foxhole-planner/src/effective-structure-sockets.ts';
import { normalizeFoxholeBuildSocketName as socketName } from '../../../../../../../extensions/foxhole-planner/src/bunker-statistics-sockets.ts';
import { readFoxholeSceneV2CoreTransform } from '../../../../../../../extensions/foxhole-planner/src/scene-v2-core-transforms.ts';
import { LEGACY_PLAN_BUILDING_KEY_MAP } from '../legacy/plan-building-key-map.ts';
import { foxholeFoundationBuildSurfaces, FOXHOLE_FOUNDATION_HEIGHT_TOLERANCE } from '../../../../../../../extensions/foxhole-planner/src/foundation-build-surfaces.ts';
import { createFoxholePlacementSnapshotCache, foxholeFoundationSupportPoseRole } from '../../../../../../../extensions/foxhole-planner/src/structure-placement.ts';
import { LEGACY_PLAN_SOCKET_ID_MAP } from '../legacy/plan-socket-id-map.ts';
import { REVERSED_LEGACY_CAP_KEYS } from '../legacy/reversed-spline-caps.ts';

const owner = 'nixie.foxhole-planner';
const core = 'nixie.core';
const roles = ['start', 'end'] as const;
const reversed = new Set(REVERSED_LEGACY_CAP_KEYS.filter(key => {
    const map = LEGACY_PLAN_SOCKET_ID_MAP[key];
    return map?.[0] === 'BackSocket' && map[1] === 'FrontSocket';
}).map(key => LEGACY_PLAN_BUILDING_KEY_MAP[key]));

type Point = { x: number; y: number };
type Link = Data & { localSocketName: string; targetEntityId: string; targetSocketName: string };
type Source = { id: string; type: string; version?: number; state: Data };
type PlanNodes = ReadonlyMap<string, BoardNodeSnapshot>;
type Node = { entity: Entity; asset: Asset; spline?: Data; links: Link[]; swap: boolean };

function data(entity: Entity, id: string, ownerId = owner) {
    return entity.components.find(c => c.ownerId === ownerId && c.componentId === id && c.definitionAvailable)?.data;
}

function record(value: unknown): value is Data {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function readStoredNode(entity: Entity) {
    const raw = readSceneV2LegacySnapshot(entity.components);
    return raw && JSON.parse(raw);
}

function sourceOf(entity: Entity, input?: PlanNodes): Source | undefined {
    const original = input?.get(entity.entityId);
    const type = input ? original?.type : data(entity, 'legacy-source', core)?.nodeType;
    if (!['foxholeSplineConnector', 'foxholeAsset', 'foxholeStructure'].includes(String(type))) return;
    try {
        const node = input ? original : readStoredNode(entity);
        if (node?.type === type && typeof node.id === 'string' && /^legacy-\d+$/.test(node.id)
            && record(node.state)) return node;
    } catch {
        // Malformed preservation data is never evidence for a rewrite.
    }
}

function unchangedTransform(entity: Entity, state: Data) {
    const t = readFoxholeSceneV2CoreTransform(entity);
    return t && t.position.x === state.x && t.position.y === state.y && t.position.z === 0
        && t.rotation.x === 0 && t.rotation.y === 0 && t.rotation.z === (state.rotation ?? 0)
        && t.scale.x === (state.scaleX ?? 1) && t.scale.y === (state.scaleY ?? 1) && t.scale.z === 1;
}

function layerSource(entity: Entity, input?: PlanNodes) {
    return (input ? input.get(entity.entityId)?.type : data(entity, 'legacy-source', core)?.nodeType) === 'layer';
}

function originalPlacement(entity: Entity, state: Data, entities: Map<string, Entity>, allowOriginalLayerLock = false, input?: PlanNodes) {
    if (data(entity, 'locking', core)?.locked || !unchangedTransform(entity, state)) return false;
    const parentId = data(entity, 'hierarchy', core)?.parentId;
    if (!parentId) return true;
    // Plan imports are flat or children of an identity layer. Never infer through a user group.
    const layer = typeof parentId === 'string' && entities.get(parentId);
    if (!layer || !layerSource(layer, input)) return false;
    if (allowOriginalLayerLock && layer.revision !== 0) return false;
    if (data(layer, 'locking', core)?.locked) {
        if (!allowOriginalLayerLock) return false;
        try {
            const node = input ? input.get(layer.entityId) : readStoredNode(layer);
            if (node?.type !== 'layer' || !/^legacy-layer-\d+$/.test(node.id) || node.state?.locked !== true) return false;
        } catch { return false; }
    }
    return !data(layer, 'hierarchy', core)?.parentId && unchangedTransform(layer, { x: 0, y: 0 });
}

// An old plan's z is draw order. Only restore a physical height when the
// unchanged original decks support every sample of the original structure.
export function recoverLegacyElevations(entities: readonly Entity[], assets: ReadonlyMap<string, Asset>) {
    if (!assets.size || !entities.some(entity => entity.revision === 0
        && data(entity, 'legacy-source', core) && !data(entity, 'spline-connector')
        && foxholeFoundationSupportPoseRole(entity, assets) === 'subject'
        && readFoxholeSceneV2CoreTransform(entity)?.position.z === 0)) return [];
    return resolveFoxholePlanElevations(entities, assets);
}

/** A fresh import has the original placements in hand, even for a locked source layer. */
export function resolveFoxholePlanElevations(entities: readonly Entity[], assets: ReadonlyMap<string, Asset>, input?: PlanNodes) {
    const byId = new Map(entities.map(entity => [entity.entityId, entity]));
    const sources = new Map<Entity, Source>();
    const ids = new Set<string>();
    const duplicates = new Set<string>();
    for (const entity of entities) {
        const source = sourceOf(entity, input);
        if (!source) continue;
        if (ids.has(source.id)) duplicates.add(source.id);
        ids.add(source.id);
        sources.set(entity, source);
    }
    const subjects = new Set<Entity>();
    const decks = new Set<Entity>();
    const levels = new Set<number>();
    for (const [entity, source] of sources) {
        const id = source.state.foxholeKey;
        if (source.type === 'foxholeSplineConnector' || typeof id !== 'string' || duplicates.has(source.id)
            || entity.revision !== 0 || data(entity, 'asset')?.assetId !== id
            || data(entity, 'spline-connector') || !originalPlacement(entity, source.state, byId, true, input)) continue;
        const role = foxholeFoundationSupportPoseRole(entity, assets);
        if (role === 'subject') subjects.add(entity);
        if (role !== 'neighbor') continue;
        decks.add(entity);
        for (const surface of foxholeFoundationBuildSurfaces(assets.get(id)!)) levels.add(surface.elevation);
    }
    if (!subjects.size || !decks.size) return [];
    const base = entities.filter(entity => decks.has(entity) || subjects.has(entity) || layerSource(entity, input));
    const heights = new Map<string, number>();
    const ambiguous = new Set<string>();
    const prepare = createFoxholePlacementSnapshotCache();
    // Different cooked faces of a level deck can vary within the same
    // tolerance used by placement. Test each distinct deck level once.
    let tested = Infinity;
    for (const z of [...levels].sort((a, b) => b - a)) {
        if (tested - z <= FOXHOLE_FOUNDATION_HEIGHT_TOLERANCE) continue;
        tested = z;
        if (!Number.isFinite(z) || z <= FOXHOLE_FOUNDATION_HEIGHT_TOLERANCE) continue;
        const trial = base.map(entity => {
            if (!subjects.has(entity)) return entity;
            const pose = readFoxholeSceneV2CoreTransform(entity)!;
            return { ...entity, components: entity.components.map(c => c.ownerId === core && c.componentId === 'transform'
                ? { ...c, data: { ...c.data, position: { ...pose.position, z } } } : c) };
        });
        const scene = prepare(trial, assets);
        for (const { entityId } of subjects) {
            const entry = scene.entries.get(entityId);
            if (!entry?.bounds) continue;
            const state = scene.state(entry);
            if (!state.requiresFoundation || !state.foundationSupported) continue;
            const prior = heights.get(entityId);
            if (prior !== undefined && Math.abs(prior - z) > FOXHOLE_FOUNDATION_HEIGHT_TOLERANCE) ambiguous.add(entityId);
            heights.set(entityId, Math.max(prior ?? z, z));
        }
    }
    return [...heights].flatMap(([entityId, elevation]) => ambiguous.has(entityId) ? []
        : [{ entityId, elevation, expectedRevision: byId.get(entityId)!.revision }]);
}

function unchangedSpline(spline: Data, state: Data, ids: Map<string, string | null>) {
    if (spline.foxholeKey !== state.foxholeKey || spline.curveT !== state.curveT) return false;
    return roles.every(role => {
        const point = state[role], link = state[role + 'Attachment'];
        if (!record(point) || spline[role + 'X'] !== point.x || spline[role + 'Y'] !== point.y
            || spline[role + 'Rotation'] !== point.rotation || spline[role + 'HandleLength'] !== point.handleLength
            || spline[role + 'SocketName'] !== state[role + 'SocketName'] || spline[role + 'Z'] !== undefined) return false;
        const target = spline[role + 'AttachmentNodeId'], name = spline[role + 'AttachmentSocketName'];
        if (!link) return target === undefined && name === undefined;
        return record(link) && typeof link.nodeId === 'string' && !!target && target === ids.get(link.nodeId)
            && name === link.socketName;
    });
}

function matches(link: unknown, baseline: Data, ids: Map<string, string | null>): link is Link {
    if (!record(link) || typeof link.localSocketName !== 'string' || typeof link.targetEntityId !== 'string'
        || typeof link.targetSocketName !== 'string') return false;
    const saved = baseline[link.localSocketName];
    return record(saved) && typeof saved.nodeId === 'string' && ids.get(saved.nodeId) === link.targetEntityId
        && saved.socketName === link.targetSocketName;
}

function readNode(entity: Entity, source: Source, entities: Map<string, Entity>,
    ids: Map<string, string | null>, assets: ReadonlyMap<string, Asset>): Node | undefined {
    const { state } = source;
    const assetId = state.foxholeKey;
    const asset = typeof assetId === 'string' && assets.get(assetId);
    if (!asset || ids.get(source.id) !== entity.entityId || data(entity, 'asset')?.assetId !== assetId
        || !originalPlacement(entity, state, entities)) return;
    const links = data(entity, 'socket-attachments')?.attachments;
    const saved = state.socketAttachments;
    if (!record(saved) || !Array.isArray(links) || !links.length || links.length !== Object.keys(saved).length
        || !links.every((link): link is Link => matches(link, saved, ids))
        || new Set(links.map(link => socketName(link.localSocketName))).size !== links.length) return;
    const spline = data(entity, 'spline-connector');
    if (!!spline !== (source.type === 'foxholeSplineConnector')
        || (spline && (source.version !== undefined || !unchangedSpline(spline, state, ids)))) return;
    const variants = state.modificationVariantIds ?? {};
    const selections = data(entity, 'modification')?.selections ?? [];
    if (!record(variants) || !Array.isArray(selections) || Object.keys(variants).length !== selections.length
        || !selections.every(s => record(s) && typeof s.slotId === 'string' && s.variantId === variants[s.slotId])) return;
    return { entity, asset, spline, links, swap: !!spline && reversed.has(String(assetId)) };
}

function flip(name: string) {
    if (name === 'FrontSocket') return 'BackSocket';
    if (name === 'BackSocket') return 'FrontSocket';
    return name;
}

function position(node: Node, name: string): Point | undefined {
    const { entity, asset, spline } = node;
    const t = readFoxholeSceneV2CoreTransform(entity)!;
    let local: Point;
    if (spline) {
        const role = roles.find(r => socketName(spline[r + 'SocketName']) === name);
        if (!role) return;
        local = { x: Number(spline[role + 'X']), y: Number(spline[role + 'Y']) };
    } else {
        const sockets = resolveFoxholeEntityStructureSockets(entity, asset).filter(s => socketName(s.name) === socketName(name));
        // A base socket and its inherited override can differ in height while
        // giving the same planar evidence. Reject genuinely distinct positions.
        const first = sockets[0];
        if (!first || sockets.some(s => s.x !== first.x || s.y !== first.y)) return;
        local = first;
    }
    const x = local.x * t.scale.x, y = local.y * t.scale.y;
    const c = Math.cos(t.rotation.z), s = Math.sin(t.rotation.z);
    return { x: t.position.x + c * x - s * y, y: t.position.y + s * x + c * y };
}

// Compare only endpoint combinations the old mapping could have reversed. Imported
// coordinates can be offset from the current catalog. Require an unambiguous win
// even allowing each distance to vary by the entire residual of the best fit.
function confirmed(a: Node, b: Node, link: Link) {
    const x = link.localSocketName, y = link.targetSocketName;
    const u = a.swap ? flip(x) : x, v = b.swap ? flip(y) : y;
    if (x === u && y === v) return false;
    const first = position(a, u), second = position(b, v);
    if (!first || !second) return false;
    const gap = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y);
    const residual = gap(first, second);
    const previousA = x === u ? first : position(a, x);
    const previousB = y === v ? second : position(b, y);
    if (!previousA || !previousB) return false;
    const runnerUp = Math.min(gap(previousA, previousB),
        x === u ? Infinity : gap(previousA, second), y === v ? Infinity : gap(first, previousB));
    return residual + residual < runnerUp - residual;
}

function patches(node: Node, active: Set<string>): Repair[] {
    const { entity, spline } = node;
    const base = { entityId: entity.entityId, expectedRevision: entity.revision };
    let changed = false;
    const links = node.links.map(link => {
        const localSocketName = active.has(entity.entityId) ? flip(link.localSocketName) : link.localSocketName;
        const targetSocketName = active.has(link.targetEntityId) ? flip(link.targetSocketName) : link.targetSocketName;
        if (localSocketName === link.localSocketName && targetSocketName === link.targetSocketName) return link;
        changed = true;
        return { ...link, localSocketName, targetSocketName };
    });
    if (!changed) return [];
    const result: Repair[] = [{ ...base, componentId: 'socket-attachments', set: { attachments: links } }];
    if (spline) {
        // Mirror plan-spline-mapper's exact socket lookup. Namespaced templates
        // without an explicit endpoint binding must stay unbound.
        const set: Data = {}, unset: string[] = [];
        for (const role of roles) {
            const link = links.find(l => l.localSocketName === spline[role + 'SocketName']);
            for (const [key, value] of [
                [role + 'AttachmentNodeId', link?.targetEntityId],
                [role + 'AttachmentSocketName', link?.targetSocketName],
            ] as const) {
                if (value === spline[key]) continue;
                if (value === undefined) unset.push(key);
                else set[key] = value;
            }
        }
        if (Object.keys(set).length || unset.length) result.push({ ...base, componentId: 'spline-connector', set, unset });
    }
    return result;
}

export function repairLegacyAttachments(entities: readonly Entity[], assets: ReadonlyMap<string, Asset>): Repair[] {
    if (!assets.size || !entities.some(e => reversed.has(String(data(e, 'asset')?.assetId))
        && data(e, 'legacy-source', core))) return [];
    const byId = new Map(entities.map(e => [e.entityId, e]));
    const sources = new Map<Entity, Source>();
    const ids = new Map<string, string | null>();
    for (const entity of entities) {
        const source = sourceOf(entity);
        if (!source) continue;
        sources.set(entity, source);
        ids.set(source.id, ids.has(source.id) ? null : entity.entityId);
    }
    const nodes = new Map<string, Node>();
    const active = new Set<string>();
    for (const [entity, source] of sources) {
        const node = readNode(entity, source, byId, ids, assets);
        if (!node) continue;
        nodes.set(entity.entityId, node);
        if (node.swap) active.add(entity.entityId);
    }
    if (!active.size) return [];

    // A new or one-sided claim can occupy a socket even if the original
    // reciprocal pair still exists. Include placements without any legacy data.
    const blocked = new Set<string>();
    for (const entity of entities) {
        const check = (local: unknown, id: unknown, name: unknown) => {
            if (typeof id !== 'string' || !active.has(id)) return;
            if (!nodes.get(id)!.links.some(link => link.localSocketName === name
                && link.targetEntityId === entity.entityId && link.targetSocketName === local)) blocked.add(id);
        };
        const links = data(entity, 'socket-attachments')?.attachments;
        if (Array.isArray(links)) for (const link of links) {
            if (record(link)) check(link.localSocketName, link.targetEntityId, link.targetSocketName);
        }
        const spline = data(entity, 'spline-connector');
        if (spline) for (const role of roles) {
            check(spline[role + 'SocketName'], spline[role + 'AttachmentNodeId'], spline[role + 'AttachmentSocketName']);
        }
    }

    // Swapping one end also vacates the other. Either the whole connected
    // set of affected caps can change together, or none of it can.
    for (const id of active) {
        const node = nodes.get(id)!;
        for (const link of node.links) {
            const peer = nodes.get(link.targetEntityId);
            if (!peer || peer === node || !peer.links.some(back => back.localSocketName === link.targetSocketName
                && back.targetEntityId === id && back.targetSocketName === link.localSocketName)
                || !confirmed(node, peer, link)) blocked.add(id);
        }
    }
    for (const id of blocked) {
        active.delete(id);
        for (const link of nodes.get(id)!.links) {
            if (active.has(link.targetEntityId)) blocked.add(link.targetEntityId);
        }
    }
    return [...nodes.values()].flatMap(node => patches(node, active));
}
