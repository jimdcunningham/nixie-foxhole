import type { NixieComponentEntitySnapshotV1 } from '@nixiejs/extension-sdk/scene-v2';
import index from './index.generated.json' with { type: 'json' };

/** Only the renderer decides which of the marked items and outputs are visible. */
export function hasBuildingIconOverlays(entity: NixieComponentEntitySnapshotV1): boolean {
    const hasEntries = (value: unknown) => Array.isArray(value) && value.length > 0;
    return entity.components.some(({ ownerId, componentId, definitionAvailable, data }) =>
        ownerId === 'nixie.foxhole-planner' && definitionAvailable && (
            (componentId === 'cargo' && (hasEntries(data.items) || hasEntries(data.stockpileItems)))
            || (componentId === 'production-order' && data.disabled !== true && hasEntries(data.orders))));
}

export function iconTargets(resources: readonly { id: string; sha256: string }[]) {
    const receipts = new Map(resources.map(r => ['foxhole.' + r.id, r.sha256]));
    return Object.entries(index.sheets).flatMap(([resourceId, sheet]) => {
        if (receipts.get(resourceId) !== sheet.sha256) return [];
        return Object.entries(sheet.cells).map(([key, paths]: [string, string[]]) => {
            const [x, y, width, height] = key.split(',').map(Number) as [number, number, number, number];
            return { image: { resourceId, frame: { x, y, width, height } }, base: paths[0]!, badge: paths[1]! };
        });
    });
}

export interface IconMod {
    id: string;
    name: string;
    enabled: boolean;
    textures: Map<string, Blob>;
}

export type Targets = ReturnType<typeof iconTargets>;

/** Resolve layers independently, as two packs can supply different parts of a composite. */
export function resolveIconMods(targets: Targets, mods: readonly IconMod[]) {
    const textures = new Map<string, Blob>();
    for (const mod of mods) {
        if (mod.enabled) for (const [path, blob] of mod.textures) {
            if (!textures.has(path)) textures.set(path, blob);
        }
    }
    return targets.flatMap(({ image, base, badge }) => {
        const background = textures.get(base), overlay = textures.get(badge);
        return background || overlay ? [{ image, background, overlay, hasBadge: Boolean(badge) }] : [];
    });
}

export async function composeIcon(originalUrl: string, change: ReturnType<typeof resolveIconMods>[number]) {
    const { image: { frame }, background, overlay, hasBadge } = change;
    if (background && !hasBadge) return background;
    const { x, y, width, height } = frame;
    const size = Math.round(width * index.badgeScale);
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw Error('Image conversion unavailable.');
    const original = new Image();
    if (!background || !overlay) {
        original.src = originalUrl;
        await original.decode();
    }
    async function draw(blob: Blob, edge: number) {
        const bitmap = await createImageBitmap(blob);
        try {
            const scale = edge / Math.max(bitmap.width, bitmap.height);
            const w = bitmap.width * scale, h = bitmap.height * scale;
            ctx!.drawImage(bitmap, (edge - w) / 2, (edge - h) / 2, w, h);
        } finally {
            bitmap.close();
        }
    }
    if (background) await draw(background, width);
    else ctx.drawImage(original, x, y, width, height, 0, 0, width, height);
    // Older published catalogs only contain the flattened original. Preserve its
    // badge corner when a pack replaces just the base, until separate layers ship.
    if (overlay) await draw(overlay, size);
    else ctx.drawImage(original, x, y, size, size, 0, 0, size, size);
    return canvas.convertToBlob({ type: 'image/png' });
}
