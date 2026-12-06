interface FoxholeRegionWarState {
    availableMapKeys?: readonly string[];
    warStart?: number;
    resistanceStart?: number | null;
}

export function isFoxholeRegionUnavailable(regionKey: string, availableMapKeys?: readonly string[]): boolean {
    // The home regions are accessible in-game even when the War API omits them.
    return availableMapKeys !== undefined
        && regionKey !== 'HomeRegionC' && regionKey !== 'HomeRegionW'
        && !availableMapKeys.includes(regionKey);
}

export function shouldSuppressFoxholeRegionWarData(
    region: { key: string; showForResistance: boolean; },
    war: FoxholeRegionWarState | null | undefined,
): boolean {
    const resistanceStart = war?.resistanceStart;
    const inResistance = resistanceStart != null && Number.isFinite(resistanceStart)
        && resistanceStart >= (war?.warStart ?? -Infinity);
    return isFoxholeRegionUnavailable(region.key, war?.availableMapKeys)
        || (inResistance && !region.showForResistance);
}
