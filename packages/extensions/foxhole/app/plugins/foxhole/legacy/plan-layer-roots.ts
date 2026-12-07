import type { BoardNodeSnapshot } from '#nixie/plugins/nixie/board/types/node.ts';
import { createLayerSnapshot } from '#nixie/plugins/nixie/board/utils/layer-snapshot.ts';
import type { LegacyPlanSave } from './plan-types.ts';

function layerKey(value: unknown): string | undefined {
    if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value);
    if (typeof value === 'string' && /^-?\d+$/.test(value) && Number.isSafeInteger(Number(value))) {
        return String(Number(value));
    }
}

export function buildLegacyPlanLayerRoots(
    save: LegacyPlanSave,
    snapshots: readonly BoardNodeSnapshot[],
): BoardNodeSnapshot[] {
    const roots: ReturnType<typeof createLayerSnapshot>[] = [];
    const layersById = new Map<string, ReturnType<typeof createLayerSnapshot>>();
    const layers = Array.isArray(save.layers) ? save.layers : [];
    for (const layer of layers) {
        const id = layerKey(layer?.id);
        if (id === undefined || layersById.has(id)) continue;
        const layerRoot = createLayerSnapshot({
            id: `legacy-layer-${id}`,
            key: (typeof layer.name === 'string' && layer.name.trim() ? layer.name.trim() : `Layer ${roots.length + 1}`).slice(0, 256),
            z: Number.isFinite(layer.zIndex) ? layer.zIndex : roots.length,
            visible: layer.visible,
            locked: layer.locked,
        });
        roots.push(layerRoot);
        layersById.set(id, layerRoot);
    }
    roots.sort((left, right) => left.state.z - right.state.z);

    const entitiesByNodeId = new Map((save.entities ?? []).map(entity => [`legacy-${entity.id}`, entity]));
    let base = roots.find(root => root.key === 'Base Layer' && root.state.visible && !root.state.locked);
    for (const snapshot of snapshots) {
        const source = entitiesByNodeId.get(String(snapshot.id));
        let layer = layersById.get(layerKey(source?.layer) ?? '');
        if (!layer) {
            if (!base) {
                base = createLayerSnapshot({
                    id: 'legacy-layer-base',
                    key: 'Base Layer',
                    z: (roots.at(-1)?.state.z ?? -1) + 1,
                });
                roots.push(base);
            }
            layer = base;
        }
        // Legacy sort offsets are draw order, independent of an object's transform.
        const sortOffset = source?.sortOffset;
        layer.children.push(typeof sortOffset === 'number' && Number.isFinite(sortOffset)
            ? { ...snapshot, state: { ...snapshot.state, z: sortOffset } }
            : snapshot);
    }

    return roots.length ? roots : [createLayerSnapshot({ id: 'legacy-layer-base', key: 'Base Layer' })];
}
