import type { IconMod } from '../icon-mods/mapping.ts';

export interface PlannerMod extends IconMod {
    maps: Record<string, Blob | string>;
    alias?: string;
}

export interface ModSettings {
    libraryId: string;
    rows: Pick<PlannerMod, 'id' | 'enabled' | 'alias'>[];
}

// Reordering, toggling and renaming keep the original map and icon payloads.
export function modSettingsChange(current: readonly PlannerMod[], next: readonly PlannerMod[], libraryId: string): ModSettings | null {
    if (current.length !== next.length) return null;
    const byId = new Map(current.map(mod => [mod.id, mod]));
    for (const mod of next) {
        const old = byId.get(mod.id);
        if (!old || old.maps !== mod.maps || old.textures !== mod.textures || old.name !== mod.name) return null;
    }
    return { libraryId, rows: next.map(({ id, enabled, alias }) => ({ id, enabled, alias })) };
}

export function restoreModSettings(packs: PlannerMod[], libraryId: string, settings: ModSettings | null) {
    if (!settings || settings.libraryId !== libraryId || settings.rows.length !== packs.length) return packs;
    const byId = new Map(packs.map(mod => [mod.id, mod]));
    const ordered: PlannerMod[] = [];
    for (const { id, enabled, alias } of settings.rows) {
        const mod = byId.get(id);
        if (!mod) return packs;
        byId.delete(id);
        ordered.push({ ...mod, enabled, alias });
    }
    return ordered;
}

export function modLabel(name: string) {
    return name.replace(/^War-WindowsNoEditor_/i, '').replace(/\.pak$/i, '').replaceAll('_', ' ').trim() || name;
}

export async function digest(bytes: ArrayBuffer) {
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
}

// Older installs only kept the decoded map images. Use their content and region
// paths for identity, regardless of PAK filename or asynchronous decode order.
export async function mapPackId(maps: PlannerMod['maps']) {
    const entries = [];
    const encoder = new TextEncoder();
    for (const key of Object.keys(maps).sort()) {
        const image = maps[key]!;
        const bytes = typeof image === 'string' ? encoder.encode(image).buffer : await image.arrayBuffer();
        entries.push([key, await digest(bytes)]);
    }
    return 'map-' + await digest(encoder.encode(JSON.stringify(entries)).buffer);
}

export function installMods(current: readonly PlannerMod[], incoming: readonly PlannerMod[]) {
    // The first selected file gets the highest priority. Re-importing the same bytes
    // promotes that mod instead of adding another copy.
    const unique = new Map<string, PlannerMod>();
    for (const mod of [...incoming, ...current]) {
        if (!unique.has(mod.id)) unique.set(mod.id, mod);
    }
    const aliases = new Map(current.filter(mod => mod.alias).map(mod => [mod.id, mod.alias]));
    return [...unique.values()].map(mod => aliases.has(mod.id) && !mod.alias ? { ...mod, alias: aliases.get(mod.id) } : mod);
}

export function moveMods(mods: readonly PlannerMod[], ids: readonly string[], target: string, position: 'before' | 'after') {
    const moving = new Set(ids);
    const rest = mods.filter(mod => !moving.has(mod.id));
    const index = rest.findIndex(mod => mod.id === target);
    if (index < 0 || rest.length === mods.length) return mods;
    rest.splice(index + Number(position === 'after'), 0, ...mods.filter(mod => moving.has(mod.id)));
    return rest;
}

export const MAP_ICON_DIR = 'Textures/UI/MapIcons/';

export function mapIconPaths(icons: Readonly<Record<string, { iconName: string }>>) {
    return Object.values(icons).flatMap(({ iconName }) =>
        iconName && !/[\\/:]/.test(iconName) ? [MAP_ICON_DIR + iconName] : []);
}

export function resolveMapIconMods(mods: readonly PlannerMod[]) {
    const winners = new Map<string, Blob>();
    for (const mod of mods) {
        if (!mod.enabled) continue;
        for (const [path, blob] of mod.textures) {
            if (!path.startsWith(MAP_ICON_DIR)) continue;
            const name = path.slice(MAP_ICON_DIR.length);
            if (!winners.has(name)) winners.set(name, blob);
        }
    }
    return winners;
}

/** The renderer addresses hexes by texture key, independently of a PAK's mount point. */
export function resolveMapMods(mods: readonly PlannerMod[]) {
    const winners = new Map<string, Blob | string>();
    for (const mod of mods) {
        if (!mod.enabled) continue;
        for (const [path, image] of Object.entries(mod.maps)) {
            const key = path.replaceAll('\\', '/').split('/').pop()?.replace(/\.png$/i, '');
            if (key && !winners.has(key)) winners.set(key, image);
        }
    }
    return winners;
}
