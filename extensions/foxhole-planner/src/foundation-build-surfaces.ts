import type { FoxholeSceneV2AssetMetadata } from './scene-v2-asset-metadata.ts';
import { FOXHOLE_BOARD_UNITS_PER_METRE, foxholeFootprintPolygons, type FoxholeSceneV2Point } from './scene-v2-footprints.ts';
import legacy from './foundation-build-surfaces.v1.json' with { type: 'json' };

interface BuildSurface {
    polygon: FoxholeSceneV2Point[];
    elevation: number;
}

const cache = new WeakMap<FoxholeSceneV2AssetMetadata, readonly BuildSurface[]>();

/** BuildSurface query geometry in board units. Legacy release pins use matching cooked collider data. */
export function foxholeFoundationBuildSurfaces(asset: FoxholeSceneV2AssetMetadata): readonly BuildSurface[] {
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
