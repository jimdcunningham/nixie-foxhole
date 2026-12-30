import type { FoxholeSpatialPoint } from './scene-v2-spatial-transforms.ts';

// The rendered resting curve is also the clearance estimate until FoxWatch
// exposes a native cable sweep. Wind animation never affects placement.
export const POWERLINE_SEGMENTS = 32;

export function powerlinePath(start: FoxholeSpatialPoint, end: FoxholeSpatialPoint) {
    const dx = end[0] - start[0], dy = end[1] - start[1], dz = end[2] - start[2];
    const distance = Math.hypot(dx, dy);
    const sag = Math.max(0, Math.min(distance * 0.04, Math.min(start[2], end[2]) * 0.4));
    const at = (t: number): FoxholeSpatialPoint => [
        start[0] + dx * t, start[1] + dy * t, start[2] + dz * t - 4 * sag * t * (1 - t),
    ];
    return { distance, at };
}
