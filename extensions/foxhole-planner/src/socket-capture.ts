import type { NixieTransformFinalizeRequestV1 } from '@nixiejs/extension-sdk/scene-v2';

// Inverse canvas scale at the zoom levels where the original defaults hit their bounds.
const SOCKET_CAPTURE_NEAR_RENDER_SCALE = 7 / 3;
const SOCKET_CAPTURE_FAR_RENDER_SCALE = 5;

export function socketCaptureReach(range: { minimum: number; maximum: number }, renderScale = 0): number {
    const progress = Math.max(0, Math.min(1, (renderScale - SOCKET_CAPTURE_NEAR_RENDER_SCALE)
        / (SOCKET_CAPTURE_FAR_RENDER_SCALE - SOCKET_CAPTURE_NEAR_RENDER_SCALE)));
    return range.minimum + Math.max(0, range.maximum - range.minimum) * progress;
}

export function socketTolerances(settings: NixieTransformFinalizeRequestV1['context']['settings']) {
    const read = (key: string, fallback: number, min: number, max: number): number => {
        const raw = settings?.[`nixie.foxhole-planner.socket.${key}`];
        const value = typeof raw === 'string' ? Number(raw) : NaN;
        return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
    };
    return {
        minimum: read('minimum-capture', 56, 1, 640),
        maximum: read('maximum-capture', 120, 1, 640),
        releaseBuffer: read('release-buffer', 14, 0, 200),
    };
}
