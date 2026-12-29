// Planning estimate from game-kitchen/app/plugins/foxhole/data.js, resourcefield.ranges.
// FoxWatch currently exports node scatter and use areas, neither is a harvester
// placement radius. Retire this fallback when native placement limits ship.
export const estimatedHarvestRange = { type: 'resourceField', min: 15, max: 27 } as const;

export function harvestRangeFor(key: string | null | undefined) {
    switch (key?.toLowerCase()) {
        case 'salvagefield':
        case 'componentsfield':
        case 'sulfurfield':
        case 'coalfield':
            return estimatedHarvestRange;
    }
}

// https://foxhole.wiki.gg/wiki/Resource_Field — replace when a native limit
// is exposed. MaxConcurrentNodes counts resource piles, not harvesters.
const harvestersPerField = 3;
export type HarvestSite = { kind: string; x: number; y: number };
export type Harvester = HarvestSite & { id: string };

type HarvestFailure = 'TooFarFromResourceField' | 'PlacementTooCloseToResourceField' | 'TooManyNearResourceField';

export function validateHarvesters(harvesters: readonly Harvester[], sites: readonly HarvestSite[],
    unitsPerMetre: number, report: (id: string, reason: HarvestFailure) => void) {
    // A placed field and a live map marker can represent the same site.
    const fields = new Map<string, { site: HarvestSite; count: number }>();
    for (const site of sites) {
        fields.set([site.kind.toLowerCase(), site.x, site.y].join(':'), { site, count: 0 });
    }
    for (const harvester of harvesters) {
        const kind = harvester.kind.toLowerCase();
        const range = harvestRangeFor(kind);
        if (!range) continue; // Oil wells have no evidenced placement band.
        let nearest: { site: HarvestSite; count: number } | undefined;
        let best = Infinity;
        let insideMinimum = false;
        for (const field of fields.values()) {
            if (field.site.kind.toLowerCase() !== kind) continue;
            const distance = Math.hypot(field.site.x - harvester.x, field.site.y - harvester.y) / unitsPerMetre;
            if (distance < range.min) insideMinimum = true;
            if (distance >= range.min && distance <= range.max && distance < best) {
                nearest = field;
                best = distance;
            }
        }
        // Charge one site only. Preserve the first three in scene order.
        if (!nearest || ++nearest.count > harvestersPerField) {
            report(harvester.id, nearest ? 'TooManyNearResourceField'
                : insideMinimum ? 'PlacementTooCloseToResourceField' : 'TooFarFromResourceField');
        }
    }
}
