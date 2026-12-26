import maps from '#foxhole-scene-v2-maps';
import { createFixedRailIndex } from './fixed-rail-index.ts';

export const { fixedRailNetwork, nearbyFixedRailRegions, fixedRailRegionId, readFixedRailEndpoint } = createFixedRailIndex(maps);
