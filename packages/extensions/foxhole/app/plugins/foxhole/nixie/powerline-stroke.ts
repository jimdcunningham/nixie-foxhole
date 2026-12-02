export * from '../../../../../../../extensions/foxhole-planner/src/powerline-stroke.ts';

// The legacy board measures the straight span between attached endpoints.
export function isFoxholePowerlineOverLength(
    start: Readonly<{ x: number; y: number; }>,
    end: Readonly<{ x: number; y: number; }>,
    maxLength: number,
): boolean {
    return Number.isFinite(maxLength) && maxLength > 0
        && Math.hypot(end.x - start.x, end.y - start.y) > maxLength + 0.0001;
}
