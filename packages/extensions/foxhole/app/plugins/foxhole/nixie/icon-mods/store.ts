import { catalogImageKey, registerCatalogImageOverrides } from '#nixie/utils/nixie-extension-catalog-images.ts';
import { getFoxholeMapModStore } from '../map/mod-store.ts';
import { composeIcon, iconTargets, resolveIconMods, type IconMod } from './mapping.ts';

let dispose: (() => void) | undefined;
let paths = new Set<string>();

export function activeIconPaths() {
    return paths;
}

export function activateIconMods(generation: string | undefined, resources: Parameters<typeof iconTargets>[0]) {
    dispose?.();
    dispose = undefined;
    const targets = iconTargets(resources);
    paths = new Set(targets.flatMap(t => [t.base, t.badge]).filter(Boolean));
    if (!generation || !targets.length || typeof window === 'undefined') return;
    const store = getFoxholeMapModStore();
    let previous: readonly IconMod[] = [];
    let unregister: (() => void) | undefined;
    let lastPacks: typeof store.packs.value | undefined;
    function apply() {
        if (lastPacks === store.packs.value) return;
        lastPacks = store.packs.value;
        const enabled = store.packs.value.filter(mod => mod.enabled && [...mod.textures.keys()].some(path => paths.has(path)));
        if (previous.length === enabled.length && previous.every((mod, i) => mod.textures === enabled[i]?.textures)) return;
        previous = enabled;
        unregister?.();
        const changes = resolveIconMods(targets, enabled);
        unregister = changes.length ? registerCatalogImageOverrides('nixie.foxhole-planner', generation!,
            new Map(changes.map(change => [catalogImageKey(change.image), original => composeIcon(original.url, change)]))) : undefined;
    }
    const unsubscribe = store.subscribe(apply);
    dispose = () => { unsubscribe(); unregister?.(); };
    apply();
}
