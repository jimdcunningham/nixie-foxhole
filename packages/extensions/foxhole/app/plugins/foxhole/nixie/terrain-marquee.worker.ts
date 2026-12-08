import { evaluateSpatialTerrainMarquee } from '#nixie/plugins/nixie/scene-v2/spatial-terrain-marquee.ts';
import type { SpatialTerrainMarqueeCache } from '#nixie/plugins/nixie/scene-v2/spatial-terrain-marquee.ts';
import { createRegionGroundSurface } from '../../../../../../foxhole-world/runtime/region-ground-surface.mjs';
import type { TerrainMarqueeRequest, TerrainMarqueeResponse } from './terrain-marquee.ts';

let terrain: SpatialTerrainMarqueeCache['terrain'] = [];
let cutouts: SpatialTerrainMarqueeCache['cutouts'] = [];
let prepared: SpatialTerrainMarqueeCache | undefined;
let cameraKey: string | undefined;
const scope = self as unknown as { onmessage: (event: MessageEvent<TerrainMarqueeRequest>) => void; postMessage(value: TerrainMarqueeResponse): void; };

scope.onmessage = ({ data }) => {
    try {
        if (data.ground) {
            terrain = [createRegionGroundSurface(data.ground.source, data.ground.bounds)];
            prepared = undefined;
        }
        if (data.cutouts) {
            const { sizes, positions } = data.cutouts;
            let offset = 0;
            cutouts = Array.from(sizes, size => Array.from({ length: size }, () => {
                const point = [positions[offset]!, positions[offset + 1]!, positions[offset + 2]!];
                offset += 3;
                return point;
            }));
            prepared = undefined;
        }
        const key = JSON.stringify(data.work.camera);
        if (cameraKey !== key) {
            cameraKey = key;
            if (prepared) prepared.windows = undefined;
        }
        prepared ??= { terrain, cutouts, volumes: new WeakMap() };
        scope.postMessage({ result: evaluateSpatialTerrainMarquee(data.work, prepared) });
    } catch (error) {
        scope.postMessage({ error: error instanceof Error ? error.message : String(error) });
    }
};
