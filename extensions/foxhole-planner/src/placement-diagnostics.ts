import english from './placement-messages.json' with { type: 'json' };

// War namespace in Foxhole-CodeStrings. Regenerate with FoxWatch's
// tools/placement-messages whenever the game build changes.
export type FoxholePlacementKey = Exclude<keyof typeof english.messages, `${string}ReticleFormat`>;
export interface FoxholePlacementDiagnostic {
    readonly key: FoxholePlacementKey;
    readonly message: string;
    readonly detail?: string;
    /** Other distinct failures for the active object, in validation order. */
    readonly additional?: readonly FoxholePlacementDiagnostic[];
}

export function placementDiagnostic(key: FoxholePlacementKey, detail?: string): FoxholePlacementDiagnostic {
    return { key, message: english.messages[key], ...(detail ? { detail } : {}) };
}

export function placementSlopeDiagnostic(actualDeg: number, limitDeg: number, snapped: boolean): FoxholePlacementDiagnostic {
    const format = snapped ? english.messages.TooSteepSnappedReticleFormat : english.messages.TooSteepLandscapeReticleFormat;
    const detail = Number.isFinite(actualDeg) && Number.isFinite(limitDeg)
        ? format.replace('{0}', actualDeg.toFixed(2)).replace('{1}', String(limitDeg)) : undefined;
    return placementDiagnostic('TooSteep', detail);
}
