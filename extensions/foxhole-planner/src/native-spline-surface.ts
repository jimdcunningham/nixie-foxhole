import { samplePolylineArcLengthPoint } from './spline-ribbon-mesh.ts';
import type { ConnectorSplinePathSample } from './spline-ribbon-mesh.ts';
import { NIXIE_EXTENSION_RENDER_PLAN_MAX_MESH_VERTICES, NIXIE_EXTENSION_RENDER_PLAN_MAX_MESH_INDICES } from '@nixiejs/extension-sdk/scene-v2';

/** Native local XYZ in cm (Y points down on the board); image U runs along the road. */
export interface NativeSplineSurfaceMesh {
    lengthCm: number;
    positions: number[];
    uvs: number[];
    indices: number[];
}

export interface NativeSplineSurface {
    version: 1;
    verticalOffsetCm: number;
    groundHeightCm: number;
    body: NativeSplineSurfaceMesh;
}

export function readNativeSplineSurface(value: unknown): NativeSplineSurface | undefined {
    if (!value || typeof value !== 'object') return undefined;
    const surface = value as NativeSplineSurface;
    if (surface.version !== 1 || !Number.isFinite(surface.verticalOffsetCm) || !Number.isFinite(surface.groundHeightCm)) return undefined;
    for (const mesh of [surface.body]) {
        if (!mesh || !Number.isFinite(mesh.lengthCm) || mesh.lengthCm <= 0 || mesh.lengthCm > 100_000
            || !Array.isArray(mesh.positions) || mesh.positions.length < 9 || mesh.positions.length > 6_000 || mesh.positions.length % 3
            || !Array.isArray(mesh.uvs) || mesh.uvs.length !== mesh.positions.length / 3 * 2
            || !Array.isArray(mesh.indices) || mesh.indices.length < 3 || mesh.indices.length > 12_000 || mesh.indices.length % 3
            || ![...mesh.positions, ...mesh.uvs].every(n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1_000_000)
            || !mesh.indices.every(n => Number.isInteger(n) && n >= 0 && n < mesh.positions.length / 3)) return undefined;
    }
    return surface;
}

type Vertex = [number, number, number, number, number];
interface SurfaceProfile { vertices: Vertex[]; indices: Uint32Array; }
const surfaceProfiles = new WeakMap<NativeSplineSurface, Map<number, SurfaceProfile | null>>();
const MAX_SURFACE_PROFILES = 8;

function clip(polygon: Vertex[], axis: number, boundary: number, greater: boolean): Vertex[] {
    const result: Vertex[] = [];
    for (let i = 0; i < polygon.length; i++) {
        const a = polygon[i]!; const b = polygon[(i + 1) % polygon.length]!;
        const insideA = greater ? a[axis]! >= boundary : a[axis]! <= boundary;
        const insideB = greater ? b[axis]! >= boundary : b[axis]! <= boundary;
        if (insideA) result.push(a);
        if (insideA !== insideB) {
            const t = (boundary - a[axis]!) / (b[axis]! - a[axis]!);
            result.push(a.map((n, k) => n + (b[k]! - n) * t) as Vertex);
        }
    }
    return result;
}

/** Stretch the native body end to end; repeat only its surface material. */
export function buildNativeSplineSurfaceMeshData(
    surface: NativeSplineSurface,
    path: ConnectorSplinePathSample,
    materialScale?: readonly number[] | null,
): { positions: Float32Array; uvs: Float32Array; indices: Uint32Array; } | null {
    return buildSampledSurface(surface, path, materialScale, 16);
}

function buildSampledSurface(
    surface: NativeSplineSurface, path: ConnectorSplinePathSample, materialScale: readonly number[] | null | undefined,
    sectionLength: number,
): { positions: Float32Array; uvs: Float32Array; indices: Uint32Array; } | null {
    const bodyLength = path.totalLength;
    if (bodyLength <= .001 || path.points.length < 2) return null;
    const scale = Number(materialScale?.[1]);
    const bodyUvScale = bodyLength / .32 * (Number.isFinite(scale) && scale > 0 ? scale : 1 / surface.body.lengthCm);
    const strips = Math.max(1, Math.ceil(bodyLength / sectionLength));
    const profile = readSurfaceProfile(surface, strips);
    if (!profile) {
        return sectionLength < path.totalLength ? buildSampledSurface(surface, path, materialScale, sectionLength * 2) : null;
    }
    if (!profile.indices.length) return null;
    const positions = new Float32Array(profile.vertices.length * 2);
    const uvs = new Float32Array(positions.length);
    const frames = new Map<number, { x: number; y: number; nx: number; ny: number; }>();
    for (const [index, vertex] of profile.vertices.entries()) {
        let frame = frames.get(vertex[0]);
        if (!frame) {
            const fraction = Math.max(0, Math.min(1, vertex[0] / surface.body.lengthCm));
            const point = samplePolylineArcLengthPoint(path, fraction * bodyLength)!;
            frame = { x: point.x, y: point.y, nx: -Math.sin(point.tangent), ny: Math.cos(point.tangent) };
            frames.set(vertex[0], frame);
        }
        const across = vertex[1] * .32;
        positions[index * 2] = frame.x + frame.nx * across;
        positions[index * 2 + 1] = frame.y + frame.ny * across;
        uvs[index * 2] = vertex[3] * bodyUvScale;
        uvs[index * 2 + 1] = vertex[4];
    }
    return { positions, uvs, indices: profile.indices.slice() };
}

/** The ground trim and axial subdivisions depend only on the source and strip count. */
function readSurfaceProfile(surface: NativeSplineSurface, strips: number): SurfaceProfile | null {
    let cache = surfaceProfiles.get(surface);
    if (!cache) surfaceProfiles.set(surface, cache = new Map());
    const cached = cache.get(strips);
    if (cached !== undefined) {
        cache.delete(strips);
        cache.set(strips, cached);
        return cached;
    }
    const profile = buildSurfaceProfile(surface, strips);
    if (cache.size >= MAX_SURFACE_PROFILES) cache.delete(cache.keys().next().value!);
    cache.set(strips, profile);
    return profile;
}

function buildSurfaceProfile(surface: NativeSplineSurface, strips: number): SurfaceProfile | null {
    const mesh = surface.body;
    const vertices: Vertex[] = [];
    const indices: number[] = [];
    const byAttributes = new Map<string, number>();
    const append = (vertex: Vertex) => {
        const key = vertex.map(value => value.toFixed(7)).join(',');
        const existing = byAttributes.get(key);
        if (existing !== undefined) return existing;
        const index = vertices.length;
        vertices.push(vertex);
        byAttributes.set(key, index);
        return index;
    };
    for (let index = 0; index < mesh.indices.length; index += 3) {
        const triangle = mesh.indices.slice(index, index + 3).map(vertex => [
            ...mesh.positions.slice(vertex * 3, vertex * 3 + 3),
            ...mesh.uvs.slice(vertex * 2, vertex * 2 + 2),
        ] as Vertex);
        const aboveGround = clip(triangle, 2, surface.groundHeightCm - surface.verticalOffsetCm, true);
        if (aboveGround.length < 3) continue;
        const min = Math.min(...aboveGround.map(vertex => vertex[0]));
        const max = Math.max(...aboveGround.map(vertex => vertex[0]));
        const first = Math.max(0, Math.floor(min / mesh.lengthCm * strips));
        const last = Math.min(strips - 1, Math.floor(max / mesh.lengthCm * strips));
        for (let strip = first; strip <= last; strip++) {
            const polygon = clip(clip(aboveGround, 0, strip / strips * mesh.lengthCm, true),
                0, (strip + 1) / strips * mesh.lengthCm, false);
            for (let j = 1; j + 1 < polygon.length; j++) {
                const a = polygon[0]!; const b = polygon[j]!; const c = polygon[j + 1]!;
                if (Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) < 1e-7) continue;
                indices.push(append(a), append(b), append(c));
                if (vertices.length > NIXIE_EXTENSION_RENDER_PLAN_MAX_MESH_VERTICES
                    || indices.length > NIXIE_EXTENSION_RENDER_PLAN_MAX_MESH_INDICES) return null;
            }
        }
    }
    return { vertices, indices: new Uint32Array(indices) };
}
