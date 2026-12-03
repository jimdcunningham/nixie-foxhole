import type { NixieTransformFinalizeResultV1 } from '@nixiejs/extension-sdk/scene-v2';
import { NIXIE_TRANSFORM_FINALIZER_MAX_BYTES, parseNixieTransformFinalizeResultV1 } from '@nixiejs/extension-sdk/scene-v2';

// Keep standalone Planner builds compatible with SDK releases that predate diagnostics.
type Point = { x: number; y: number; z: number };
export interface FoxholeSnapDebug {
    probes: Array<Point & { capture: number; release?: number; planar?: boolean; verticalCapture?: number; verticalRelease?: number }>;
    targets: Point[];
}

export type FoxholeSnapResult = NixieTransformFinalizeResultV1 & { snapDebug?: FoxholeSnapDebug };

export function fitSnapDebug(result: FoxholeSnapResult): FoxholeSnapResult {
    if (!result.snapDebug || new TextEncoder().encode(JSON.stringify(result)).byteLength <= NIXIE_TRANSFORM_FINALIZER_MAX_BYTES) return result;
    const { snapDebug: _diagnostics, ...ordinaryResult } = result;
    return ordinaryResult;
}

export const supportsSnapDebug = (() => {
    try {
        return 'snapDebug' in parseNixieTransformFinalizeResultV1({ contractVersion: 1, transform: { x: 0, y: 0 },
            snapDebug: { probes: [{ x: 0, y: 0, z: 0, capture: 28, verticalCapture: 20 }], targets: [] } });
    } catch {
        return false;
    }
})();
