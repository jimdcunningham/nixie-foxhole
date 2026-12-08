export interface RegionGroundSurfaceSource {
    frame?: { x: number; y: number; scale: number; };
    terrain: { meta: { components: { name: string; size: number; offset: number; }[]; }; positions: Float32Array; } | null;
    water: { positions: Float32Array; indices: Uint16Array | Uint32Array; maximum?: number; } | null;
    maximum?: number;
}

type Bounds = { minX: number; minY: number; maxX: number; maxY: number; };
export function createRegionGroundSurface(source: RegionGroundSurfaceSource, bounds: Bounds | null): {
    worldBounds(): Bounds | null;
    groundMaximum(): number | undefined;
    groundElevation(x: number, y: number): number | null;
    groundHeightRange(minX: number, minY: number, maxX: number, maxY: number): { min: number; max: number; } | null | undefined;
};
