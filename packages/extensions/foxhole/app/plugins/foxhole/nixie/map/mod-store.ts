import { shallowRef } from 'vue';
import type { IconMod } from '../icon-mods/mapping.ts';
import { mapPackId, resolveMapIconMods, resolveMapMods, type PlannerMod } from './mod-stack.ts';
import localforage from 'localforage';
import { FOXHOLE_MAP_REGIONS } from './constants.ts';
import {
    beginShellProgressJob,
    finishShellProgressJob,
    getShellProgressJob,
    registerShellProgressCancelHandler,
    shellProgressJobIdForKind,
    updateShellProgressJob,
} from '#nixie/utils/nixie-shell-progress-queue.ts';

export const FOXHOLE_MAP_MOD_DIR = 'mods/Textures/UI/HexMaps/Processed/';
export const FOXHOLE_MAP_MOD_STORAGE_NAME = 'mapmod';
export const FOXHOLE_MAP_MOD_SHELL_JOB_ID = shellProgressJobIdForKind('map-mod-import');

export interface FoxholeMapModManifestMeta {
    version: number;
    importedAt: string;
    sourcePakName?: string;
    sourcePakBaseDir?: string;
    sourceType?: string;
}

export interface FoxholeMapModManifest extends FoxholeMapModManifestMeta {
    imagesByPath: Record<string, Blob | string>;
}

export interface FoxholeMapModImportProgress {
    active: boolean;
    fileName: string;
    currentFile: string;
    processed: number;
    total: number;
    percent: number;
    error: string | null;
}

export type FoxholeMapModChangeListener = () => void;

const MANIFEST_KEY = 'manifest';
const LEGACY_HEXMAPS_KEY = 'hexmaps';

function createEmptyImportStatus(): FoxholeMapModImportProgress {
    return {
        active: false,
        fileName: '',
        currentFile: '',
        processed: 0,
        total: 0,
        percent: 0,
        error: null,
    };
}

export function getFoxholeMapModTexturePath(textureKey: string): string {
    return `${FOXHOLE_MAP_MOD_DIR}${textureKey}.png`;
}

export function buildFoxholeMapRegionTextureKeyMap(): Record<string, string> {
    const regionTextureKeys: Record<string, string> = {};
    for (const region of FOXHOLE_MAP_REGIONS) {
        if (!region.key || !region.textureKey) {
            continue;
        }
        regionTextureKeys[String(region.key).toLowerCase()] = region.textureKey;
    }
    return regionTextureKeys;
}

/**
 * Device-local mod library and the active hex textures used by the map renderer.
 * Never written into Yjs / project settings — collaborators do not receive these bytes.
 */
export class FoxholeMapModStore {
    readonly packs = shallowRef<readonly PlannerMod[]>([]);
    // World markers have a separate lifetime from the (much larger) terrain images.
    readonly mapIcons = shallowRef(new Map<string, { blob: Blob; url: string }>());
    readonly saving = shallowRef(false);
    readonly loadError = shallowRef(false);
    private readonly storage = localforage.createInstance({ name: 'foxhole-mods', driver: localforage.INDEXEDDB });
    private mapImages = new Map<string, Blob | string>();
    private mapRevision = 0;
    private cancelWorker?: () => void;
    private textureUrlsByKey = new Map<string, string>();
    private objectUrls: string[] = [];
    private listeners = new Set<FoxholeMapModChangeListener>();
    private loadPromise: Promise<void> | null = null;
    private importStatus: FoxholeMapModImportProgress = createEmptyImportStatus();
    private importCancelRequested = false;

    get pakImportStatus(): FoxholeMapModImportProgress {
        return this.importStatus;
    }

    get revision(): string {
        return String(this.mapRevision);
    }

    subscribe(listener: FoxholeMapModChangeListener): () => void {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }

    private emitChange(): void {
        for (const listener of this.listeners) {
            try {
                listener();
            } catch (error) {
                console.warn('[foxhole:map-mod] listener failed:', error);
            }
        }
    }

    private syncShellProgressJob(): void {
        const status = this.importStatus;
        if (!status.active) {
            finishShellProgressJob(FOXHOLE_MAP_MOD_SHELL_JOB_ID);
            return;
        }

        const title = status.fileName
            ? `Importing ${status.fileName}`
            : 'Importing Mod';
        const percent = status.total > 0 ? status.percent : null;

        if (!getShellProgressJob(FOXHOLE_MAP_MOD_SHELL_JOB_ID)) {
            beginShellProgressJob({
                id: FOXHOLE_MAP_MOD_SHELL_JOB_ID,
                kind: 'map-mod-import',
                title,
                currentFile: status.currentFile,
                processed: status.processed,
                total: status.total,
                percent,
                cancellable: true,
            });
            return;
        }

        updateShellProgressJob(FOXHOLE_MAP_MOD_SHELL_JOB_ID, {
            title,
            currentFile: status.currentFile,
            processed: status.processed,
            total: status.total,
            percent,
            error: status.error,
        });
    }

    setPakImportStatus(update: Partial<FoxholeMapModImportProgress> = {}): void {
        const wasActive = this.importStatus.active === true;
        this.importStatus = {
            ...this.importStatus,
            ...update,
        };

        if (this.importStatus.active && !wasActive) {
            this.importCancelRequested = false;
        }

        if (!this.importStatus.active && wasActive) {
            this.importCancelRequested = false;
            finishShellProgressJob(FOXHOLE_MAP_MOD_SHELL_JOB_ID);
        } else if (this.importStatus.active) {
            this.syncShellProgressJob();
        }

        this.emitChange();
    }

    requestCancelImport(): void {
        if (!this.importStatus.active) {
            return;
        }
        this.importCancelRequested = true;
        this.cancelWorker?.();
    }

    isImportCancelRequested(): boolean {
        return this.importCancelRequested === true;
    }

    setCancelWorker(cancel?: () => void): void {
        this.cancelWorker = cancel;
    }

    getTextureUrl(textureKey: string): string | null {
        return this.textureUrlsByKey.get(textureKey) ?? null;
    }

    hasTexture(textureKey: string): boolean {
        return this.textureUrlsByKey.has(textureKey);
    }

    ensureLoaded(): Promise<void> {
        return this.loadPromise ??= this.restore();
    }

    private async restore() {
        try {
            const installed = await this.storage.getItem<PlannerMod[]>('packs-v1');
            if (installed) {
                this.publish(installed);
                return;
            }
            // Migrate both former stores once. Preserve them for older Studio builds.
            const icons = localforage.createInstance({ name: 'foxhole-icon-mods', driver: localforage.INDEXEDDB });
            const old = await icons.getItem<IconMod[]>('packs-v1') ?? [];
            const packs: PlannerMod[] = old.map(mod => ({ ...mod, maps: {} }));
            const cache = localforage.createInstance({ name: FOXHOLE_MAP_MOD_STORAGE_NAME });
            const meta = await cache.getItem<FoxholeMapModManifestMeta>(MANIFEST_KEY);
            const previous = meta ?? await cache.getItem<FoxholeMapModManifest>(LEGACY_HEXMAPS_KEY);
            if (previous) {
                const maps: PlannerMod['maps'] = {};
                if (meta) {
                    await cache.iterate((value, key) => {
                        if (/\.png$/i.test(key) && (typeof value === 'string' || value instanceof Blob)) maps[key] = value;
                    });
                } else {
                    Object.assign(maps, (previous as FoxholeMapModManifest).imagesByPath);
                }
                if (Object.keys(maps).length) packs.push({
                    id: await mapPackId(maps), name: previous.sourcePakName || 'Imported Map', enabled: true, maps, textures: new Map(),
                });
            }
            if (packs.length) await this.storage.setItem('packs-v1', packs);
            this.publish(packs);
        } catch (error) {
            this.loadError.value = true;
            throw error;
        }
    }

    async update(change: (mods: readonly PlannerMod[]) => readonly PlannerMod[]) {
        if (this.saving.value) throw Error('Another mod change is being saved.');
        this.saving.value = true;
        try {
            await this.ensureLoaded();
            const next = change(this.packs.value);
            if (next === this.packs.value) return;
            // Persist the order, switches and Blob references together in one IndexedDB transaction.
            await this.storage.setItem('packs-v1', next);
            this.publish(next);
        } finally {
            this.saving.value = false;
        }
    }

    private publish(packs: readonly PlannerMod[]) {
        const maps = resolveMapMods(packs);
        if (maps.size !== this.mapImages.size || [...maps].some(([key, value]) => this.mapImages.get(key) !== value)) {
            this.mapImages = maps;
            this.registerMapModTextures();
            this.mapRevision++;
        }
        const icons = resolveMapIconMods(packs);
        const previous = this.mapIcons.value;
        if (icons.size !== previous.size || [...icons].some(([name, blob]) => previous.get(name)?.blob !== blob)) {
            const next = new Map<string, { blob: Blob; url: string }>();
            for (const [name, blob] of icons) {
                const old = previous.get(name);
                next.set(name, old?.blob === blob ? old : { blob, url: URL.createObjectURL(blob) });
            }
            this.mapIcons.value = next;
            for (const [name, old] of previous) {
                if (next.get(name) !== old) URL.revokeObjectURL(old.url);
            }
        }
        this.packs.value = packs;
        this.emitChange();
    }

    private revokeObjectUrls(): void {
        if (typeof URL === 'undefined' || typeof URL.revokeObjectURL !== 'function') {
            this.objectUrls = [];
            return;
        }
        for (const objectUrl of this.objectUrls) {
            try {
                URL.revokeObjectURL(objectUrl);
            } catch {
                // ignore invalid/revoked URLs
            }
        }
        this.objectUrls = [];
    }

    private registerMapModTextures(): void {
        this.revokeObjectUrls();
        this.textureUrlsByKey.clear();
        for (const [textureKey, sourceValue] of this.mapImages) {
            let src: string | null = null;
            if (typeof sourceValue === 'string') {
                src = sourceValue;
            } else if (
                typeof Blob !== 'undefined'
                && sourceValue instanceof Blob
                && typeof URL !== 'undefined'
                && typeof URL.createObjectURL === 'function'
            ) {
                src = URL.createObjectURL(sourceValue);
                this.objectUrls.push(src);
            }

            if (!src) {
                continue;
            }
            this.textureUrlsByKey.set(textureKey, src);
        }
    }

}

let sharedMapModStore: FoxholeMapModStore | null = null;

export function getFoxholeMapModStore(): FoxholeMapModStore {
    if (!sharedMapModStore) {
        sharedMapModStore = new FoxholeMapModStore();
        registerShellProgressCancelHandler('map-mod-import', () => {
            sharedMapModStore?.requestCancelImport();
        });
        void sharedMapModStore.ensureLoaded().catch(error => {
            console.warn('[foxhole:map-mod] Failed to load map mod cache:', error);
        });
    }
    return sharedMapModStore;
}
