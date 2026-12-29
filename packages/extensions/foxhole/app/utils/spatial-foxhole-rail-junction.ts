import { Vector3 } from '@pixi/3d';
import type { Matrix4 } from '@pixi/3d';
import type { SpatialPathCutout } from '#nixie-internal/app/plugins/nixie/scene-v2/spatial-path-model.ts';

type Point = readonly [number, number, number];
export interface SpatialRailDeck {
    points: readonly Point[];
    halfWidth: number;
}
type Plane = readonly [x: number, y: number, grade: number, offset: number];
interface JunctionVolume {
    bounds: readonly [minX: number, minY: number, maxX: number, maxY: number];
    planes: readonly Plane[];
}

const JOIN_HEIGHT_TOLERANCE = 16;
const END_OVERLAP = 2;

function railFootprint(deck: SpatialRailDeck): JunctionVolume[] {
    const points = deck.points.filter((point, i, all) => !i || Math.hypot(point[0] - all[i - 1]![0], point[1] - all[i - 1]![1]) > 1e-6);
    const normals = points.slice(1).map((to, i) => {
        const from = points[i]!;
        const dx = to[0] - from[0], dy = to[1] - from[1], length = Math.hypot(dx, dy);
        return [-dy / length, dx / length] as const;
    });
    const offsets = points.map((_, i) => {
        const before = normals[i - 1] ?? normals[i]!, after = normals[i] ?? before;
        if (!after) return [0, 0] as const;
        const dot = before[0] * after[0] + before[1] * after[1];
        const scale = deck.halfWidth / Math.max(.5, 1 + dot);
        return [(before[0] + after[0]) * scale, (before[1] + after[1]) * scale] as const;
    });
    return normals.map((_, i) => {
        const [x, y, z] = points[i]!, [endX, endY, endZ] = points[i + 1]!;
        const [sx, sy] = offsets[i]!, [ex, ey] = offsets[i + 1]!;
        const dx = endX - x, dy = endY - y, length = Math.hypot(dx, dy);
        // Overlap terminal seams by a small amount so a cut cannot leave a sliver at the socket.
        const startPadding = i === 0 ? END_OVERLAP / length : 0;
        const endPadding = i === normals.length - 1 ? END_OVERLAP / length : 0;
        const ax = x - dx * startPadding, ay = y - dy * startPadding;
        const bx = endX + dx * endPadding, by = endY + dy * endPadding;
        const corners = [[ax - sx, ay - sy], [bx - ex, by - ey], [bx + ex, by + ey], [ax + sx, ay + sy]];
        const xs = corners.map(p => p[0]!), ys = corners.map(p => p[1]!);
        const planes: Plane[] = corners.map(([ax, ay], j) => {
            const [bx, by] = corners[(j + 1) % corners.length]!;
            const dx = bx! - ax!, dy = by! - ay!;
            return [-dy, dx, 0, dy * ax! - dx * ay!];
        });
        const rise = (endZ - z) / (length * length);
        const zx = dx * rise, zy = dy * rise, base = z - zx * x - zy * y;
        planes.push([-zx, -zy, 1, JOIN_HEIGHT_TOLERANCE - base], [zx, zy, -1, JOIN_HEIGHT_TOLERANCE + base]);
        return { bounds: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], planes };
    });
}

function distance(plane: Plane, p: number[]) {
    return plane[0] * p[13]! + plane[1] * p[14]! + plane[2] * p[16]! + plane[3];
}

function cutPolygon(polygon: number[][], planes: readonly Plane[], outside: number[][][]): void {
    // Most candidate faces are either entirely buried or miss a side of the deck.
    // Preserve the original polygon on a miss, without allocating a clipped copy.
    let contained = true;
    for (const plane of planes) {
        let hits = 0;
        for (const point of polygon) if (distance(plane, point) >= 0) hits++;
        if (!hits) {
            outside.push(polygon);
            return;
        }
        if (hits !== polygon.length) contained = false;
    }
    if (contained) return;
    let inside = polygon;
    for (const plane of planes) {
        if (inside.length < 3) break;
        const remaining: number[][] = [], rejected: number[][] = [];
        for (let i = 0; i < inside.length; i++) {
            const a = inside[i]!, b = inside[(i + 1) % inside.length]!;
            const da = distance(plane, a), db = distance(plane, b);
            const aInside = da >= 0, bInside = db >= 0;
            (aInside ? remaining : rejected).push(a);
            if (aInside !== bInside) {
                const t = da / (da - db);
                const crossing = a.map((value, axis) => value + (b[axis]! - value) * t);
                remaining.push(crossing);
                rejected.push(crossing);
            }
        }
        if (rejected.length >= 3) outside.push(rejected);
        inside = remaining;
    }
}

function faceNormal(a: number[], b: number[], c: number[]) {
    const ux = b[13]! - a[13]!, uy = b[14]! - a[14]!, uz = b[15]! - a[15]!;
    const vx = c[13]! - a[13]!, vy = c[14]! - a[14]!, vz = c[15]! - a[15]!;
    return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx] as const;
}

function isDeckTop(a: number[], b: number[], c: number[]): boolean {
    if (a[15]! < a[16]! - 1 || b[15]! < b[16]! - 1 || c[15]! < c[16]! - 1) return false;
    const [nx, ny, nz] = faceNormal(a, b, c);
    return Math.abs(nz) > Math.hypot(nx, ny);
}

// Swept meshes are emitted in route order. Reject whole runs of triangles
// before visiting their individual faces. Keep the original clipping order.
const BLOCK_INDICES = 64 * 3;
function collectCandidates(vertices: number[][], indices: ArrayLike<number>, start: number,
    volumes: JunctionVolume[], candidates: JunctionVolume[]) {
    const end = Math.min(start + BLOCK_INDICES, indices.length);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = start; i < end; i++) {
        const vertex = vertices[indices[i]!]!;
        minX = Math.min(minX, vertex[13]!);
        minY = Math.min(minY, vertex[14]!);
        maxX = Math.max(maxX, vertex[13]!);
        maxY = Math.max(maxY, vertex[14]!);
    }
    candidates.length = 0;
    for (const volume of volumes) {
        const bounds = volume.bounds;
        if (maxX < bounds[0] || maxY < bounds[1] || minX > bounds[2] || minY > bounds[3]) continue;
        candidates.push(volume);
    }
}

/** Remove buried walls and buttresses in the neighboring deck footprint. Keep the running surface continuous. */
export function createFoxholeRailJunctionCutout(neighbors: readonly SpatialRailDeck[], matrix: Matrix4,
    start: readonly number[], end: readonly number[], preserveDeck: boolean): SpatialPathCutout | undefined {
    const volumes = neighbors.flatMap(railFootprint);
    if (!volumes.length) return undefined;
    const world = new Vector3();
    return (vertices, indices, centerAt) => {
        // Append world XYZ and track grade after the path builder's render attributes and arc weight.
        for (const vertex of vertices) {
            const weight = vertex[12]!;
            const center = centerAt(weight);
            const dx = start[0]! * (1 - weight) + end[0]! * weight;
            const dy = start[1]! * (1 - weight) + end[1]! * weight;
            const dz = start[2]! * (1 - weight) + end[2]! * weight;
            world.set(center[0]! + dx, center[1]! + dy, center[2]! + dz).applyAffineMatrix4(matrix);
            const grade = world.z;
            world.set(vertex[0]! + dx, vertex[1]! + dy, vertex[2]! + dz).applyAffineMatrix4(matrix);
            vertex.push(world.x, world.y, world.z, grade);
        }
        const output: number[][] = [], triangles: number[] = [];
        const mapped = new Map<number[], number>();
        const indexOf = (vertex: number[]) => {
            const existing = mapped.get(vertex);
            if (existing !== undefined) return existing;
            const index = output.length;
            mapped.set(vertex, index);
            output.push(vertex);
            return index;
        };
        const candidates: JunctionVolume[] = [];
        let pieces: number[][][] = [], scratch: number[][][] = [];
        for (let i = 0; i < indices.length; i += 3) {
            if (i % BLOCK_INDICES === 0) collectCandidates(vertices, indices, i, volumes, candidates);
            const a = vertices[indices[i]!]!, b = vertices[indices[i + 1]!]!, c = vertices[indices[i + 2]!]!;
            let face: number[][] | undefined;
            if (candidates.length && (!preserveDeck || !isDeckTop(a, b, c))) {
                const minX = Math.min(a[13]!, b[13]!, c[13]!), maxX = Math.max(a[13]!, b[13]!, c[13]!);
                const minY = Math.min(a[14]!, b[14]!, c[14]!), maxY = Math.max(a[14]!, b[14]!, c[14]!);
                for (const { bounds, planes } of candidates) {
                    if (maxX < bounds[0] || maxY < bounds[1] || minX > bounds[2] || minY > bounds[3]) continue;
                    if (!face) {
                        face = [a, b, c];
                        pieces.length = 0;
                        pieces.push(face);
                    }
                    scratch.length = 0;
                    for (const piece of pieces) cutPolygon(piece, planes, scratch);
                    const previous = pieces;
                    pieces = scratch;
                    scratch = previous;
                    if (pieces.length > 2048) throw new Error('The rail junction exceeds the clipping budget.');
                    if (!pieces.length) break;
                }
            }
            if (!face) {
                triangles.push(indexOf(a), indexOf(b), indexOf(c));
            } else {
                for (const piece of pieces) {
                    const first = piece[0]!;
                    for (let j = 1; j < piece.length - 1; j++) {
                        const second = piece[j]!, third = piece[j + 1]!;
                        // Two neighboring footprint segments can leave a zero-width polygon on their shared edge.
                        if (piece !== face && Math.hypot(...faceNormal(first, second, third)) < 1e-8) continue;
                        triangles.push(indexOf(first), indexOf(second), indexOf(third));
                    }
                }
            }
            if (triangles.length > 600_000 || output.length > 600_000) throw new Error('The rail junction exceeds the geometry budget.');
        }
        return { vertices: output, indices: triangles };
    };
}
