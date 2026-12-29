import english from './placement-messages.json' with { type: 'json' };

// War namespace in Foxhole-CodeStrings. Regenerate with FoxWatch's
// tools/placement-messages whenever the game build changes.
export type FoxholePlacementKey = Exclude<keyof typeof english.messages, `${string}ReticleFormat`>;

const placementIcons = {
    BunkersRequiredForUpgrade3x3: 'nx:grid-nine',
    ConnectorConfigurationInvalid: 'ph:polygon',
    ConnectorRadiusInvalid: 'ph:angle',
    ConnectorTooLong: 'ph:arrows-out-line-horizontal',
    ConnectorTooShort: 'ph:arrows-in-line-horizontal',
    PlacementIsFloating: 'nx:above-ground',
    PlacementObstructed: 'ph:intersect-square',
    PlacementTooCloseToResourceField: 'ph:map-pin-simple-area',
    StructureUnderLandscape: 'nx:terrain',
    TooFarFromFoundation: 'nx:place-on-surface',
    TooFarFromLandscape: 'nx:terrain',
    TooFarFromResourceField: 'ph:path',
    TooManyNearResourceField: 'ph:prohibit',
    TooSteep: 'nx:terrain',
} satisfies Record<FoxholePlacementKey, string>;

export interface FoxholePlacementDiagnostic {
    readonly key: FoxholePlacementKey;
    readonly icon: string;
    readonly message: string;
    readonly detail?: string;
    readonly compactDetail?: string;
    /** Other distinct failures for the active object, in validation order. */
    readonly additional?: readonly FoxholePlacementDiagnostic[];
}

export function placementDiagnostic(key: FoxholePlacementKey, detail?: string): FoxholePlacementDiagnostic {
    const message = key === 'BunkersRequiredForUpgrade3x3' ? 'Center on a 3×3 T3 bunker grid' : english.messages[key];
    return { key, icon: placementIcons[key], message, ...(detail ? { detail } : {}) };
}

export function placementSlopeDiagnostic(actualDeg: number, limitDeg: number, snapped: boolean): FoxholePlacementDiagnostic {
    const format = snapped ? english.messages.TooSteepSnappedReticleFormat : english.messages.TooSteepLandscapeReticleFormat;
    if (!Number.isFinite(actualDeg) || !Number.isFinite(limitDeg)) return placementDiagnostic('TooSteep');
    const measured = actualDeg.toFixed(2);
    const detail = format.replace('{0}', measured).replace('{1}', String(limitDeg));
    return {
        ...placementDiagnostic('TooSteep', detail),
        compactDetail: `${measured}° · ${snapped ? 'Connection maximum' : 'Maximum'} ${limitDeg}°`,
    };
}
