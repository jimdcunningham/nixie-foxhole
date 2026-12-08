import { terrainSurfaceSampler } from '../authoring/terrain-surface.mjs';
import { waterSurfaceSampler } from './water-surface.mjs';

export function sampleRegionTopSurface(frame, terrain, water, waterMaxHeight, x, y) {
 const scale = frame?.scale ?? 1;
 if (!(scale > 0) || !Number.isFinite(scale)) return undefined;
 const nx = frame ? (x - frame.x) / scale : x, nz = frame ? -(y - frame.y) / scale : y;
 if (Math.abs(nz) > 945 || Math.abs(nx) + Math.abs(nz) * 0.577777778 > 1092) return null;
 const height = terrain ? terrain(nx, nz) : null;
 const floor = height !== null && Number.isFinite(height * scale) ? height : -Infinity;
 if (water && !(waterMaxHeight + 0.01 <= floor)) {
  const pad = Number.isFinite(floor) ? 8 * Number.EPSILON * Math.max(1, Math.abs(floor)) : 0;
  const top = water(nx, nz, floor - pad);
  if (top !== null && Number.isFinite(top * scale) && top > floor) return top * scale;
 }
 return floor === -Infinity ? null : floor * scale;
}

export function regionGroundHeightRange(frame, terrain, water, minX, minY, maxX, maxY) {
 const scale = frame?.scale ?? 1;
 if (!(scale > 0) || !Number.isFinite(scale)) return undefined;
 const x0 = frame ? (minX - frame.x) / scale : minX, x1 = frame ? (maxX - frame.x) / scale : maxX;
 const z0 = frame ? -(maxY - frame.y) / scale : minY, z1 = frame ? -(minY - frame.y) / scale : maxY;
 const land = terrain ? terrain.heightRange?.(x0, z0, x1, z1) : null;
 const waterRange = water ? water.heightRange?.(x0, z0, x1, z1) : null;
 if (land === undefined || waterRange === undefined) return undefined;
 if (!land && !waterRange) return null;
 return { min: Math.min(land?.min ?? Infinity, waterRange?.min ?? Infinity) * scale,
  max: Math.max(land?.max ?? -Infinity, waterRange?.max ?? -Infinity) * scale };
}

/** Rebuild the native sample functions from immutable region assets in a worker. */
export function createRegionGroundSurface({ frame, terrain, water, maximum }, bounds) {
 const land = terrain && terrainSurfaceSampler(terrain.meta, terrain.positions);
 const waves = water && waterSurfaceSampler(water.positions, water.indices);
 return {
  worldBounds: () => bounds,
  groundMaximum: () => maximum,
  groundElevation: (x, y) => sampleRegionTopSurface(frame, land, waves, water?.maximum, x, y) ?? null,
  groundHeightRange: (minX, minY, maxX, maxY) => regionGroundHeightRange(frame, land, waves, minX, minY, maxX, maxY),
 };
}
