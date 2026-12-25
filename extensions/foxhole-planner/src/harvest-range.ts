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
