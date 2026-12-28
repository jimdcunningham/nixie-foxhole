import { activeIconPaths } from '../icon-mods/store.ts';
import { FOXHOLE_MAP_ICONS, FOXHOLE_MAP_REGIONS } from './constants.ts';
import { getFoxholeMapModStore, type FoxholeMapModManifest, type FoxholeMapModImportProgress } from './mod-store.ts';
import { installMods, mapIconPaths, mapPackId, type PlannerMod } from './mod-stack.ts';
import { matchRegionPngs, ModImporter, type RegionPng } from './mod-pak.js';

interface InspectedPak {
    id?: string;
    textures: Map<string, Blob>;
    skipped: number;
    map?: ArrayBuffer;
}

const cancelled = () => new DOMException('Import cancelled', 'AbortError');

async function inspect(file: File, paths: Set<string>): Promise<InspectedPak> {
    const store = getFoxholeMapModStore();
    const worker = new Worker(new URL('../icon-mods/import.worker.ts', import.meta.url), { type: 'module' });
    try {
        return await new Promise<InspectedPak>((resolve, reject) => {
            store.setCancelWorker(() => reject(cancelled()));
            worker.onerror = () => reject(Error('Could not read ' + file.name));
            worker.onmessage = ({ data }) => data.error ? reject(Error(data.error)) : resolve(data);
            worker.postMessage({ file, paths });
        });
    } finally {
        worker.terminate();
        store.setCancelWorker();
    }
}

async function decodeMaps(name: string, contents: ArrayBuffer | RegionPng[]) {
    const store = getFoxholeMapModStore();
    let maps: PlannerMod['maps'] = {};
    // Stage the decoder output. Neither a failed decode nor cancellation touches the installed stack.
    const game = {
        data: { foxhole: { maps: FOXHOLE_MAP_REGIONS } },
        foxholeMap: {
            isImportCancelRequested: () => store.isImportCancelRequested(),
            saveMapModCache: async (manifest: FoxholeMapModManifest) => { maps = manifest.imagesByPath; },
        },
    };
    const onProgress = (progress: Record<string, unknown>) => {
        const { currentFile, processed, total, percent } = progress as Partial<FoxholeMapModImportProgress>;
        store.setPakImportStatus({ currentFile, processed, total, percent });
    };
    const result = Array.isArray(contents)
        ? await ModImporter.importPngFiles({ game, files: contents, onProgress })
        : await ModImporter.importPak({ game, contents, fileName: name, onProgress });
    if (store.isImportCancelRequested()) throw cancelled();
    if (!result.pngCount) throw Error('No usable maps found in ' + name);
    return { maps, skipped: result.processedCount - result.pngCount };
}

/** Import PAKs in file-picker order, grouping loose map PNGs into one mod. */
export async function importPlannerMods(files: readonly File[]) {
    const store = getFoxholeMapModStore();
    if (store.pakImportStatus.active || store.saving.value) throw Error('Another mod change is in progress.');
    const catalogPaths = activeIconPaths();
    const paths = new Set([...catalogPaths, ...mapIconPaths(FOXHOLE_MAP_ICONS)]);
    const pngs = files.filter(file => /\.png$/i.test(file.name));
    const { matched, skippedPngs } = matchRegionPngs(pngs, FOXHOLE_MAP_REGIONS);
    const jobs: (File | RegionPng[])[] = [];
    for (const file of files) {
        if (/\.pak$/i.test(file.name)) jobs.push(file);
        else if (!pngs.includes(file)) throw Error('Choose Foxhole PAKs or map PNGs.');
        else if (file === matched[0]?.file) jobs.push(matched);
    }
    const packs: PlannerMod[] = [];
    let skipped = 0;
    if (!jobs.length) return { packs, skipped, skippedPngs };
    try {
        for (const job of jobs) {
            const name = Array.isArray(job) ? (job.length === 1 ? job[0]!.file.name : 'Map PNGs (' + job.length + ')') : job.name;
            const prefix = jobs.length > 1 ? (packs.length + 1) + '/' + jobs.length + ' · ' : '';
            store.setPakImportStatus({ active: true, fileName: prefix + name, currentFile: 'Reading textures…',
                processed: 0, total: 0, percent: 0, error: null });
            const pak = Array.isArray(job) ? undefined : await inspect(job, paths);
            const source = Array.isArray(job) ? job : pak?.map;
            const decoded = source ? await decodeMaps(name, source) : undefined;
            if (store.isImportCancelRequested()) throw cancelled();
            skipped += (pak?.skipped ?? 0) + (decoded?.skipped ?? 0);
            const id = pak?.id ?? await mapPackId(decoded!.maps);
            if (store.isImportCancelRequested()) throw cancelled();
            packs.push({ name, enabled: true, id,
                maps: decoded?.maps ?? {}, textures: pak?.textures ?? new Map() });
        }
        if (packs.some(pack => pack.textures.size) && catalogPaths !== activeIconPaths()) throw Error('Planner catalog changed. Import the mods again.');
        const unique = installMods([], packs);
        await store.update(current => installMods(current, unique));
        return { packs: unique, skipped, skippedPngs };
    } finally {
        store.setPakImportStatus({ active: false });
    }
}
