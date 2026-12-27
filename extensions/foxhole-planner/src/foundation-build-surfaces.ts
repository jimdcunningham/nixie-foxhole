import type { NixieComponentEntitySnapshotV1 as Entity } from '@nixiejs/extension-sdk/scene-v2';
import type { FoxholeSceneV2AssetMetadata } from './scene-v2-asset-metadata.ts';
import { FOXHOLE_BOARD_UNITS_PER_METRE, foxholeFootprintPolygons, foxholePointInPolygon, type FoxholeSceneV2Point } from './scene-v2-footprints.ts';
import type { createFoxholeSpatialProjection, FoxholeSpatialPoint } from './scene-v2-spatial-transforms.ts';
import legacy from './foundation-build-surfaces.v1.json' with { type: 'json' };

export const FOXHOLE_FOUNDATION_HEIGHT_TOLERANCE = FOXHOLE_BOARD_UNITS_PER_METRE / 100;

interface BuildSurface {
    polygon: FoxholeSceneV2Point[];
    elevation: number;
}

type SurfaceSource = Pick<FoxholeSceneV2AssetMetadata, 'codeName' | 'foundationBuildSurfaces'>;
const cache = new WeakMap<SurfaceSource, readonly BuildSurface[]>();

/** BuildSurface query geometry in board units. Legacy release pins use matching cooked collider data. */
export function foxholeFoundationBuildSurfaces(asset: SurfaceSource): readonly BuildSurface[] {
    const cached = cache.get(asset);
    if (cached) return cached;
    const fallback = Object.hasOwn(legacy.surfaces, asset.codeName)
        ? legacy.surfaces[asset.codeName as keyof typeof legacy.surfaces] : [];
    const surfaces = (asset.foundationBuildSurfaces ?? fallback).flatMap(source => {
        const [polygon] = foxholeFootprintPolygons({ footprintPolygons: [source] });
        return polygon && Number.isFinite(source.elevationMetres)
            ? [{ polygon, elevation: source.elevationMetres * FOXHOLE_BOARD_UNITS_PER_METRE }] : [];
    });
    cache.set(asset, surfaces);
    return surfaces;
}

export function isFoxholeFoundationUsable(entity: Entity): boolean {
    const appearance = entity.components.find(component => component.ownerId === 'nixie.foxhole-planner'
        && component.componentId === 'appearance' && component.definitionAvailable)?.data;
    return !appearance?.destroyed && !appearance?.packaged && !appearance?.blueprint;
}

/** Resolve the highest authored deck at a world XY within the requested height range. */
export function foxholeFoundationSurfaceAt(foundation: Entity, asset: FoxholeSceneV2AssetMetadata,
    projection: ReturnType<typeof createFoxholeSpatialProjection>, boundaryTolerance?: number) {
    const authored = foxholeFoundationBuildSurfaces(asset);
    if (!authored.length || !isFoxholeFoundationUsable(foundation)) return;
    const u = projection.toWorld(foundation, [1, 0, 0]);
    const v = projection.toWorld(foundation, [0, 1, 0]);
    const origin = projection.toWorld(foundation, [0, 0, 0]);
    const normalX = (u[1] - origin[1]) * (v[2] - origin[2]) - (u[2] - origin[2]) * (v[1] - origin[1]);
    const normalY = (u[2] - origin[2]) * (v[0] - origin[0]) - (u[0] - origin[0]) * (v[2] - origin[2]);
    const normalZ = (u[0] - origin[0]) * (v[1] - origin[1]) - (u[1] - origin[1]) * (v[0] - origin[0]);
    if (Math.abs(normalZ) < 1e-6) return;
    const surfaces = authored.map(surface => ({ polygon: surface.polygon,
        point: projection.toWorld(foundation, [0, 0, surface.elevation]) }));

    return ([x, y]: FoxholeSpatialPoint, minimum = -Infinity, maximum = Infinity): number | undefined => {
        let found: number | undefined;
        for (const { point: a, polygon } of surfaces) {
            const z = a[2] - (normalX * (x - a[0]) + normalY * (y - a[1])) / normalZ;
            if (!Number.isFinite(z) || z > maximum || z <= (found ?? minimum)) continue;
            const local = projection.toLocal(foundation, [x, y, z]);
            if (foxholePointInPolygon({ x: local[0], y: local[1] }, polygon, true, boundaryTolerance)) found = z;
        }
        return found;
    };
}
