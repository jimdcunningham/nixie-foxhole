import { Matrix4 } from '@pixi/3d';

// Blueprint matrices are actor-relative. Map edits are relative to the direct
// parent, and only explicitly serialized transform channels replace defaults.
export function bakeComponentOverrides(world, overrides = {}) {
    const actors = new Map(), hidden = new Set(), counts = {};
    for (const prototype of world.prototypes) {
        if (!prototype.localMatrix) continue;
        const [type, name] = prototype.name.split('/');
        for (const row of prototype.placements) {
            const edit = row.componentEdit ?? overrides[row.actor]?.[name];
            if (!edit) continue;
            delete row.componentEdit;
            if (!actors.has(row.actor)) actors.set(row.actor, new Map());
            actors.get(row.actor).set(name, { edit, row, type, base: new Matrix4().fromArray(prototype.localMatrix) });
        }
    }
    function count(type, key) {
        counts[type] ??= { moved: 0, hidden: 0, unresolved: 0 };
        counts[type][key]++;
    }
    for (const parts of actors.values()) {
        function resolve(part) {
            if (part.resolved !== undefined) return part.resolved;
            part.resolved = null; // Missing or cyclic parent chains stay at their defaults.
            const { edit, base } = part;
            const parent = parts.get(edit.parent);
            if (edit.parent && (!parent || !resolve(parent))) return null;
            const local = parent ? new Matrix4().getInverse(parent.base).multiply(base) : base.clone();
            const e = local.elements;
            if (edit.location) e.set(edit.location, 12);
            if (edit.basis || edit.scale) {
                for (let axis = 0; axis < 3; axis++) {
                    const i = axis * 4;
                    const length = Math.hypot(e[i], e[i+1], e[i+2]);
                    const scale = edit.scale?.[axis] ?? length;
                    for (let j = i; j < i + 3; j++)
                        e[j] = scale * (edit.basis?.[j] ?? e[j] / (length || 1));
                }
            }
            part.resolved = parent ? local.premultiply(parent.resolved) : local;
            return part.resolved;
        }
        for (const part of parts.values()) {
            const { row, type, edit, base } = part;
            if (edit.hidden) {
                hidden.add(row);
                count(type, 'hidden');
                continue;
            }
            const result = resolve(part);
            if (!result) {
                if (edit.location || edit.basis || edit.scale) count(type, 'unresolved');
                continue;
            }
            if (result.elements.some((n,i) => Math.abs(n - base.elements[i]) > 0.0001)) {
                row.componentMatrix = Array.from(result.elements);
                count(type, 'moved');
            }
        }
    }
    if (hidden.size) for (const p of world.prototypes)
        if (p.localMatrix) p.placements = p.placements.filter(row => !hidden.has(row));
    return counts;
}
