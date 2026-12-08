import type { RegionGroundSurfaceSource } from '@nixiejs/foxhole-world';
import type { SpatialTerrainMarqueeCache, SpatialTerrainMarqueeResult, SpatialTerrainMarqueeWork } from '#nixie/plugins/nixie/scene-v2/spatial-terrain-marquee.ts';

type Cutouts = SpatialTerrainMarqueeCache['cutouts'];
type Bounds = { minX: number; minY: number; maxX: number; maxY: number; } | null;
interface PackedCutouts { sizes: Uint32Array; positions: Float64Array; }
export interface TerrainMarqueeRequest {
    ground?: { source: RegionGroundSurfaceSource; bounds: Bounds; };
    cutouts?: PackedCutouts;
    work: SpatialTerrainMarqueeWork;
}
export type TerrainMarqueeResponse = { result: SpatialTerrainMarqueeResult; } | { error: string; };

interface WorkerSlot {
    worker: Worker;
    groundKey?: string;
    cutouts?: Cutouts;
    cancel?: (reason: unknown) => void;
}

export class FoxholeTerrainMarquee {
    readonly #slots: WorkerSlot[] = [];
    #packed?: { source: Cutouts; data: PackedCutouts; };

    query(source: RegionGroundSurfaceSource, revision: string, bounds: Bounds, cutouts: Cutouts,
        work: SpatialTerrainMarqueeWork, signal: AbortSignal): Promise<SpatialTerrainMarqueeResult> | null {
        if (typeof Worker === 'undefined' || signal.aborted) return null;
        const bytes = (source.terrain?.positions.byteLength ?? 0) + (source.water?.positions.byteLength ?? 0) + (source.water?.indices.byteLength ?? 0);
        const groundKey = JSON.stringify([revision, bounds]);
        if (this.#packed?.source !== cutouts) {
            // Avoid cloning tens of thousands of tiny arrays for each worker.
            const sizes = Uint32Array.from(cutouts, volume => volume.length);
            const positions = new Float64Array(3 * sizes.reduce((a, b) => a + b, 0));
            let offset = 0;
            for (const volume of cutouts) {
                for (const point of volume) {
                    positions[offset++] = point[0]!;
                    positions[offset++] = point[1]!;
                    positions[offset++] = point[2]!;
                }
            }
            this.#packed = { source: cutouts, data: { sizes, positions } };
        }
        const parallel = navigator.hardwareConcurrency >= 6 && work.volumes.length >= 500 && bytes <= 48 * 1024 ** 2;
        const middle = parallel ? Math.ceil(work.volumes.length / 2) : work.volumes.length;
        const partitions = parallel ? [work.volumes.slice(0, middle), work.volumes.slice(middle)] : [work.volumes];
        const packed = this.#packed.data;
        const failure = new AbortController();
        const requestSignal = AbortSignal.any([signal, failure.signal]);
        return Promise.all(partitions.map((volumes, index) => this.run(index, groundKey, source, bounds, cutouts, packed,
            { ...work, volumes }, requestSignal))).then(results => ({
            hits: results.flatMap(result => result.hits), bounds: results.flatMap(result => result.bounds),
        }), error => {
            failure.abort(error);
            throw error;
        });
    }

    private async run(index: number, groundKey: string, source: RegionGroundSurfaceSource, bounds: Bounds, cutouts: Cutouts,
        packed: PackedCutouts, work: SpatialTerrainMarqueeWork, signal: AbortSignal): Promise<SpatialTerrainMarqueeResult> {
        this.#slots[index]?.cancel?.(new DOMException('Selection superseded', 'AbortError'));
        const slot = this.#slots[index] ??= { worker: new Worker(new URL('./terrain-marquee.worker.ts', import.meta.url),
            { type: 'module', name: 'foxhole-terrain-selection' }) };
        const { worker } = slot;
        return new Promise((resolve, reject) => {
            const cleanup = () => {
                clearTimeout(timeout);
                signal.removeEventListener('abort', abort);
                worker.onmessage = worker.onerror = worker.onmessageerror = null;
                slot.cancel = undefined;
            };
            const fail = (reason: unknown) => {
                cleanup();
                worker.terminate();
                delete this.#slots[index];
                reject(reason);
            };
            const abort = () => fail(signal.reason);
            const timeout = setTimeout(() => fail(new Error('Terrain selection worker timed out')), 30000);
            slot.cancel = fail;
            signal.addEventListener('abort', abort, { once: true });
            worker.onmessage = ({ data }: MessageEvent<TerrainMarqueeResponse>) => {
                if ('error' in data) {
                    fail(new Error(data.error));
                    return;
                }
                cleanup();
                resolve(data.result);
            };
            worker.onerror = error => fail(new Error(error.message));
            worker.onmessageerror = () => fail(new Error('Could not read terrain selection worker results'));
            try {
                const request: TerrainMarqueeRequest = { work };
                if (slot.groundKey !== groundKey) request.ground = { source, bounds };
                if (slot.cutouts !== cutouts) request.cutouts = packed;
                worker.postMessage(request);
                slot.groundKey = groundKey;
                slot.cutouts = cutouts;
            } catch (error) {
                fail(error);
            }
        });
    }

    destroy(): void {
        for (const slot of this.#slots) {
            if (slot?.cancel) slot.cancel(new DOMException('Terrain released', 'AbortError'));
            else slot?.worker.terminate();
        }
        this.#slots.length = 0;
        this.#packed = undefined;
    }
}
