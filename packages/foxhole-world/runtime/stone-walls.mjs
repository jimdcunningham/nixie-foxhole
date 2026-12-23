import { Matrix4 } from '@pixi/3d';
import kingscage from './kingscage-walls.json' with { type: 'json' };

// ExtraProbe bakes blueprint component transforms relative to the actor.
// Map overrides, however, are relative to the immediate parent. Recover the
// default local transform before applying only the properties the map changed.
export function applyStoneWallOverrides(data, changes = data.region === 'kingscage' ? kingscage : null) {
    if (!changes) return data;
    const actors = new Map();
    for (const prototype of data.prototypes) {
        if (!prototype.localMatrix || !prototype.name.includes('StoneWall')) continue;
        const name = prototype.name.split('/')[1];
        for (const row of prototype.placements) {
            const edit = changes[row.actor]?.[name];
            if (!edit) continue;
            if (!actors.has(row.actor)) actors.set(row.actor, new Map());
            actors.get(row.actor).set(name, { edit, row, base: new Matrix4().fromArray(prototype.localMatrix) });
        }
    }
    for (const parts of actors.values()) {
        function resolve(part) {
            if (part.resolved) return part.resolved;
            const { edit, base } = part;
            const parent = parts.get(edit.parent);
            const local = parent ? new Matrix4().getInverse(parent.base).multiply(base) : base.clone();
            if (edit.location) local.elements.set(edit.location, 12);
            if (edit.basis) local.elements.set(edit.basis);
            part.resolved = parent ? local.premultiply(resolve(parent)) : local;
            return part.resolved;
        }
        for (const part of parts.values()) part.row.componentMatrix = Array.from(resolve(part).elements);
    }
    return data;
}
