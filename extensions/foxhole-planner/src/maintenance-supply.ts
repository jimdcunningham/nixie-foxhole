export const FOXHOLE_MAINTENANCE_CATEGORIES = [
    'defense', 'bunker', 'misc', 'facility', 'mining', 'power', 'liquids', 'foundation', 'shippables',
] as const;

export interface FoxholeMaintenanceFilters {
    range: number;
    exclusions: string[];
}

const categoryAliases: Record<string, string> = {
    defenses: 'defense', entrenchments: 'bunker', factories: 'facility', harvesters: 'mining', foundations: 'foundation',
};

// Planning radii in metres (Foxhole Wiki, individual base pages). These show
// potential coverage without inferring faction, spawn activity or base upgrades.
export const baseProviderRadii: Readonly<Record<string, number>> = {
    fortbaset1: 80, fortbaset2: 80, fortbaset3: 80, forwardbase1: 80,
    garrisonstation: 100, townclargegarrisongs1: 100,
    townbase1: 150, townbase2: 150, townbase3: 150,
    relicbase1: 150, relicbase2: 150, relicbase3: 150,
};

export function baseProviderRadius(key: unknown): number | undefined {
    const id = typeof key === 'string' ? key.toLowerCase() : '';
    return Object.hasOwn(baseProviderRadii, id) ? baseProviderRadii[id] : undefined;
}

export function worldBaseCoverage(icons: readonly { iconType: string | number; flags?: number; x: number; y: number }[]) {
    const sites = new Map<string, { x: number; y: number; radius: number }>();
    for (const { iconType, flags, x, y } of icons) {
        const type = Number(iconType);
        const id = type === 35 ? 'garrisonstation' : type >= 45 && type <= 47 ? 'relicbase1'
            : type >= 56 && type <= 58 ? 'townbase' + (type - 55) : undefined;
        const radius = baseProviderRadius(id);
        if (!radius || !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) continue;
        const key = x + ',' + y;
        if ((flags ?? 0) & 0x04) sites.delete(key);
        else sites.set(key, { x, y, radius });
    }
    return [...sites.values()];
}

export function isFoxholeMaintenanceTunnel(key: unknown): boolean {
    return typeof key === 'string' && key.replaceAll('_', '').toLowerCase() === 'maintenancetunnel';
}

export function normalizeFoxholeMaintenanceFilters(value: unknown): FoxholeMaintenanceFilters {
    const source = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
    const range = typeof source.range === 'number' && Number.isFinite(source.range) ? source.range : 100;
    return {
        range: Math.round(Math.max(0, Math.min(100, range))),
        exclusions: [...new Set(Array.isArray(source.exclusions)
            ? source.exclusions.flatMap(key => {
                const canonical = typeof key === 'string' ? categoryAliases[key] ?? key : '';
                return (FOXHOLE_MAINTENANCE_CATEGORIES as readonly string[]).includes(canonical) ? [canonical] : [];
            })
            : [])],
    };
}

/** Unknown legacy fields remain preserved by the converter rather than claiming complete parity. */
export function supportsFoxholeMaintenanceFilters(value: unknown): boolean {
    if (value === undefined || value === null) {
        return true;
    }
    if (typeof value !== 'object' || Array.isArray(value)) {
        return false;
    }
    const source = value as Record<string, unknown>;
    return Object.keys(source).every(key => key === 'range' || key === 'exclusions')
        && (source.range === undefined || (typeof source.range === 'number' && Number.isInteger(source.range) && source.range >= 0 && source.range <= 100))
        && (source.exclusions === undefined || (Array.isArray(source.exclusions) && source.exclusions.every(key =>
            typeof key === 'string' && (FOXHOLE_MAINTENANCE_CATEGORIES as readonly string[]).includes(categoryAliases[key] ?? key))));
}

/** Only the maintenance envelope changes; unrelated ranges retain their authored geometry. */
export function resolveFoxholeMaintenanceRanges<T extends { type: string; max?: number | null; }>(
    key: unknown, ranges: readonly T[], filters: unknown,
): T[] {
    if (!isFoxholeMaintenanceTunnel(key)) {
        return [...ranges];
    }
    const { range } = normalizeFoxholeMaintenanceFilters(filters);
    return ranges.map(entry => entry.type === 'preventDecay' ? { ...entry, max: range } : entry);
}

export interface FoxholeMaintenanceCandidate {
    id: string;
    assetId: string;
    category: string;
    x: number;
    y: number;
    /** Base maintenance supplies per hour; zero means this asset does not decay. */
    drain: number;
    operational: boolean;
}

/** Whether an in-range neighboring structure consumes supplies under these filters. */
export function includesFoxholeMaintenanceNeighbor(
    candidate: Pick<FoxholeMaintenanceCandidate, 'operational' | 'drain' | 'category'>,
    exclusions: readonly string[],
): boolean {
    return candidate.operational && candidate.drain > 0 && !exclusions.includes(candidate.category);
}

/** Positions are in board pixels (32 px/m). Each tunnel is estimated independently. */
export function resolveFoxholeMaintenanceCoverage(
    tunnel: FoxholeMaintenanceCandidate, candidates: readonly FoxholeMaintenanceCandidate[], filters: unknown,
): { structures: FoxholeMaintenanceCandidate[]; suppliesPerHour: number; } {
    if (!tunnel.operational) {
        return { structures: [], suppliesPerHour: 0 };
    }
    const radius = baseProviderRadius(tunnel.assetId);
    const { range, exclusions } = radius ? { range: radius, exclusions: [] as string[] } : normalizeFoxholeMaintenanceFilters(filters);
    const unique = new Map([[tunnel.id, tunnel], ...candidates.map(candidate => [candidate.id, candidate] as const)]);
    const structures = [...unique.values()].filter(candidate => candidate.operational && (
        candidate.id === tunnel.id || (includesFoxholeMaintenanceNeighbor(candidate, exclusions)
            && range > 0 && Math.hypot(candidate.x - tunnel.x, candidate.y - tunnel.y) <= range * 32)
    ));
    return { structures, suppliesPerHour: structures.reduce((total, candidate) => total + candidate.drain, 0) };
}
