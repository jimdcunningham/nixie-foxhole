import { resolveConnectorBehavior } from './connector-behavior.ts';
import type { FoxholeSceneV2AssetMetadata } from './scene-v2-asset-metadata.ts';
import { isFoxholeSplineConnectorInvalid } from './scene-v2-spline-connectors.ts';
import type { FoxholeSceneV2SplineConnectorData } from './scene-v2-spline-connectors.ts';

type Point = { x: number; y: number; };

/** Preserve the cursor direction when it has a legal span. Otherwise approach
 * the cursor from a legal heading, keeping the opposite endpoint fixed. */
export function clampFoxholeConnectorEndpoint(data: FoxholeSceneV2SplineConnectorData, asset: FoxholeSceneV2AssetMetadata | undefined,
    role: 'start' | 'end', requested: Point): Point | undefined {
    const anchor = role === 'end' ? { x: data.startX, y: data.startY } : { x: data.endX, y: data.endY };
    const proposal = (point: Point): FoxholeSceneV2SplineConnectorData =>
        ({ ...data, [role + 'X']: point.x, [role + 'Y']: point.y });
    const valid = (point: Point) => !isFoxholeSplineConnectorInvalid(proposal(point), asset);
    const behavior = resolveConnectorBehavior(data.foxholeKey, asset?.connector);
    if (valid(requested)) return requested;

    const dx = requested.x - anchor.x, dy = requested.y - anchor.y;
    const reach = Math.hypot(dx, dy);
    const forward = Math.atan2(dy, dx);
    const at = (heading: number, length: number) => ({ x: anchor.x + length * Math.cos(heading), y: anchor.y + length * Math.sin(heading) });
    const shortestTurn = (turn: number) => Math.atan2(Math.sin(turn), Math.cos(turn));
    const socketFacing = data.foxholeKey.includes('pipe') && !behavior.undergroundPipe;
    const endHeading = data.endRotation + (socketFacing ? Math.PI : 0);
    const middle = data.startRotation + shortestTurn(endHeading - data.startRotation) / 2;
    const reversed = role === 'start' ? Math.PI : 0;
    const headings = [middle + reversed, data.startRotation + reversed, endHeading + reversed];

    const atBoundary = (good: Point, outside: Point): Point => {
        let inside = good;
        for (let step = 0; step < 16; step++) {
            const middle = { x: (inside.x + outside.x) / 2, y: (inside.y + outside.y) / 2 };
            if (valid(middle)) inside = middle;
            else outside = middle;
        }
        return inside;
    };
    const onRay = (heading: number): Point | undefined => {
        const limit = data.maxLength;
        const minimum = data.minLength;
        const distances = [Math.max(minimum, Math.min(reach, limit)), (minimum + limit) / 2, limit, minimum];
        for (const distance of distances) {
            if (distance < 0 || distance > data.maxLength || !Number.isFinite(distance)) continue;
            const point = at(heading, distance);
            if (valid(point)) return point;
        }
        return undefined;
    };

    const sameRay = onRay(forward);
    if (sameRay) return atBoundary(sameRay, requested);

    for (const heading of headings) {
        const point = onRay(heading);
        if (point) return atBoundary(point, requested);
    }
    return undefined;
}
