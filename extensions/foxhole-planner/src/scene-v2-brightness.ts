export function readFoxholeBrightness(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(4, value)) : 1;
}

export function foxholePlanarBrightness(value: unknown, blueprint = false): { brightness?: number; } {
    const brightness = readFoxholeBrightness(value) * (blueprint ? 2.15 : 1);
    return brightness === 1 ? {} : { brightness };
}
