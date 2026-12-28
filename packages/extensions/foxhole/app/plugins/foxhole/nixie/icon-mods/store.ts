import localforage from 'localforage';
import { shallowRef } from 'vue';
import { catalogImageKey, registerCatalogImageOverrides } from '#nixie/utils/nixie-extension-catalog-images.ts';
import { maxPakBytes } from './limits.ts';
import { composeIcon, iconTargets, resolveIconMods, type IconMod, type Targets } from './mapping.ts';

const storage = localforage.createInstance({ name: 'foxhole-icon-mods', driver: localforage.INDEXEDDB });
const storageKey = 'packs-v1';
export const iconMods = shallowRef<readonly IconMod[]>([]);
export const iconTargetsActive = shallowRef<Targets>([]);
export const savingIcons = shallowRef(false);
export const iconLoadError = shallowRef(false);
let active: string | undefined;
let unregister: (() => void) | undefined;
let loaded: Promise<void> | undefined;

function apply() {
    unregister?.();
    unregister = undefined;
    if (!active) return;
    const changes = resolveIconMods(iconTargetsActive.value, iconMods.value);
    if (!changes.length) return;
    unregister = registerCatalogImageOverrides('nixie.foxhole-planner', active,
        new Map(changes.map(change => [catalogImageKey(change.image), original => composeIcon(original.url, change)])));
}

async function restore() {
    try {
        iconMods.value = await storage.getItem<IconMod[]>(storageKey) ?? [];
        apply();
    } catch {
        iconLoadError.value = true;
    }
}

export function activateIconMods(generation: string | undefined, resources: Parameters<typeof iconTargets>[0]) {
    active = generation;
    iconTargetsActive.value = iconTargets(resources);
    if (active) loaded ??= restore();
    apply();
}

async function save(change: () => Promise<readonly IconMod[]>) {
    if (savingIcons.value) throw Error('Another icon pack is being saved.');
    savingIcons.value = true;
    try {
        await loaded;
        if (iconLoadError.value) throw Error('Cannot read the icon packs on this device.');
        const next = await change();
        // A single IndexedDB transaction keeps the previous selection on failure.
        await storage.setItem(storageKey, next);
        iconMods.value = next;
        apply();
    } finally {
        savingIcons.value = false;
    }
}

export function updateIconMods(next: readonly IconMod[]) {
    return save(async () => next);
}

let cancel: (() => void) | undefined;
export function cancelIconImport() { cancel?.(); }
export const importingIcons = shallowRef(false);

export async function importIconMod(file: File) {
    if (file.size > maxPakBytes) throw Error('Choose an icon pack under 128 MB.');
    if (!file.name.toLowerCase().endsWith('.pak')) throw Error('Select a Foxhole .pak file.');
    const generation = active;
    const paths = new Set(iconTargetsActive.value.flatMap(t => [t.base, t.badge]).filter(Boolean));
    let message = '';
    await save(async () => {
        const worker = new Worker(new URL('./import.worker.ts', import.meta.url), { type: 'module' });
        const result = await new Promise<Pick<IconMod, 'id' | 'textures'> & { skipped: number }>((resolve, reject) => {
            importingIcons.value = true;
            cancel = () => reject(new DOMException('Cancelled', 'AbortError'));
            worker.onerror = () => reject(Error('Could not process this icon pack.'));
            worker.onmessage = ({ data }) => data.error ? reject(Error(data.error)) : resolve(data);
            worker.postMessage({ file, paths });
        }).finally(() => {
            worker.terminate();
            cancel = undefined;
            importingIcons.value = false;
        });
        if (!active || generation !== active) throw Error('The Planner catalog changed. Try importing again.');
        const { textures, id, skipped } = result;
        message = textures.size + ' matching textures' + (skipped ? ', ' + skipped + ' unsupported' : '') + '.';
        return [{ id, textures, name: file.name, enabled: true }, ...iconMods.value.filter(mod => mod.id !== id)];
    });
    return message;
}
