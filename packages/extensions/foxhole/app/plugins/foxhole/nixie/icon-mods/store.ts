import { catalogImageKey, registerCatalogImageOverrides } from '#nixie/utils/nixie-extension-catalog-images.ts';
import { readFoxholePreviewAsset } from '../../../../utils/scene-v2-preview-assets.ts';
import { getFoxholeMapModStore } from '../map/mod-store.ts';
import { composeIcon, hasBuildingIconOverlays, iconTargets, resolveIconMods, type IconMod } from './mapping.ts';

const ICON_PREFIX = 'foxhole.icon.';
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
            new Map(changes.map(change => [catalogImageKey(change.image), original => composeIcon(original.url, change)])), {
                appliesTo: hasBuildingIconOverlays,
                image: resourceId => resourceId.startsWith(ICON_PREFIX)
                    ? readFoxholePreviewAsset(resourceId.slice(ICON_PREFIX.length))?.browserIcon : undefined,
            }) : undefined;
    }
    const unsubscribe = store.subscribe(apply);
    dispose = () => { unsubscribe(); unregister?.(); };
    apply();
}
