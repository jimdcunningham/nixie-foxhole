import type { NixieComponentEntitySnapshotV1 } from '@nixiejs/extension-sdk/scene-v2';
import { foxholeFoundationBuildSurfaces } from './foundation-build-surfaces.ts';
import type { FoxholeSceneV2AssetMetadata } from './scene-v2-asset-metadata.ts';
import { FOXHOLE_BOARD_UNITS_PER_METRE, type FoxholeSceneV2Point } from './scene-v2-footprints.ts';
import type { createFoxholeSpatialProjection } from './scene-v2-spatial-transforms.ts';

// Conservative Planner allowance for the narrow, approximately one-metre seam in the placement recordings.
// Foxhole's actual gap and height tolerances have not been established.
export const FOXHOLE_FOUNDATION_SEAM_WIDTH = FOXHOLE_BOARD_UNITS_PER_METRE;
export const FOXHOLE_FOUNDATION_SEAM_HEIGHT_TOLERANCE = FOXHOLE_BOARD_UNITS_PER_METRE / 100;
const epsilon = 1e-5;

export interface FoxholeLevelFoundationDeck {
    entityId: string;
    polygon: FoxholeSceneV2Point[];
    elevation: number;
}

export function projectFoxholeLevelFoundationDecks(entity: NixieComponentEntitySnapshotV1,
    asset: FoxholeSceneV2AssetMetadata, projection: ReturnType<typeof createFoxholeSpatialProjection>): FoxholeLevelFoundationDeck[] {
    const decks: FoxholeLevelFoundationDeck[] = [];
    for (const surface of foxholeFoundationBuildSurfaces(asset)) {
        const points = surface.polygon.map(({ x, y }) => projection.toWorld(entity, [x, y, surface.elevation]));
        const elevation = points[0]![2];
        if (points.every(point => point.every(Number.isFinite) && Math.abs(point[2] - elevation) <= epsilon)) {
            decks.push({ entityId: entity.entityId, polygon: points.map(([x, y]) => ({ x, y })), elevation });
        }
    }
    return decks;
}

function deckEdges(polygon: readonly FoxholeSceneV2Point[]) {
    const area = polygon.reduce((sum, a, index) => {
        const b = polygon[(index + 1) % polygon.length]!;
        return sum + a.x * b.y - a.y * b.x;
    }, 0);
    if (Math.abs(area) <= epsilon) return [];
    const orientation = Math.sign(area);
    return polygon.flatMap((a, index) => {
        const b = polygon[(index + 1) % polygon.length]!;
        const length = Math.hypot(b.x - a.x, b.y - a.y);
        if (length <= epsilon) return [];
        const tx = (b.x - a.x) / length;
        const ty = (b.y - a.y) / length;
        return [{ a, b, length, tx, ty, nx: orientation * ty, ny: -orientation * tx }];
    });
}

/** Fill only the narrow strip between facing, overlapping deck edges. Leave outside edges and cutouts open. */
export function foxholeFoundationSeams(decks: readonly FoxholeLevelFoundationDeck[]) {
    const prepared = decks.map(deck => ({ ...deck, edges: deckEdges(deck.polygon) }));
    const seams: Array<{ polygon: FoxholeSceneV2Point[]; elevation: number }> = [];
    for (const [index, left] of prepared.entries()) {
        for (let rightIndex = index + 1; rightIndex < prepared.length; rightIndex++) {
            const right = prepared[rightIndex]!;
            if (left.entityId === right.entityId || Math.abs(left.elevation - right.elevation) > FOXHOLE_FOUNDATION_SEAM_HEIGHT_TOLERANCE) continue;
            for (const a of left.edges) {
                for (const b of right.edges) {
                    if (a.nx * b.nx + a.ny * b.ny > -0.9998) continue;
                    const alongA = (point: FoxholeSceneV2Point) => (point.x - a.a.x) * a.tx + (point.y - a.a.y) * a.ty;
                    const bStart = alongA(b.a), bEnd = alongA(b.b);
                    const start = Math.max(0, Math.min(bStart, bEnd));
                    const end = Math.min(a.length, Math.max(bStart, bEnd));
                    if (end - start <= epsilon) continue;
                    const onA = (d: number) => ({ x: a.a.x + a.tx * d, y: a.a.y + a.ty * d });
                    const onB = (d: number) => {
                        const t = (d - bStart) / (bEnd - bStart);
                        return { x: b.a.x + (b.b.x - b.a.x) * t, y: b.a.y + (b.b.y - b.a.y) * t };
                    };
                    const polygon = [onA(start), onA(end), onB(end), onB(start)];
                    const edgeGap = (near: FoxholeSceneV2Point, far: FoxholeSceneV2Point) =>
                        (far.x - near.x) * a.nx + (far.y - near.y) * a.ny;
                    const distances = [edgeGap(polygon[0]!, polygon[3]!), edgeGap(polygon[1]!, polygon[2]!)];
                    if (Math.min(...distances) < -epsilon || Math.max(...distances) <= epsilon
                        || Math.max(...distances) > FOXHOLE_FOUNDATION_SEAM_WIDTH + epsilon) continue;
                    seams.push({ polygon, elevation: Math.max(left.elevation, right.elevation) });
                }
            }
        }
    }
    return seams;
}
