import type { FoxholeSceneV2AssetMetadata } from './scene-v2-asset-metadata.ts';

// CharMoveComp.DepthOffset overrides from the native blueprint defaults (build 26058282), in centimetres.
// Buoyancy is a dimensionless factor. Missing depth overrides retain the preserved blueprint origin.
const depthOffsets: Record<string, number> = {
    Motorboat: 70,
    LargeShipBaseShip: 70,
    LargeShipBattleshipAircraftW: 70,
    LargeShipBattleshipC: 70,
    LargeShipBattleshipW: 70,
    LargeShipDestroyerC: 70,
    LargeShipAircraftC: 70,
    LargeShipDestroyerW: 70,
    LargeShipLiquidShip: 70,
    LargeShipResourceShip: 70,
    LargeShipSubmarineW: 70,
    ScoutVehicleUtilityW: 3,
};

/** Convert the native floating reference into the exported, grounded model's scene-unit coordinates. */
export function foxholeAquaticWaterline(asset: FoxholeSceneV2AssetMetadata): number | undefined {
    if (!['naval', 'aquatic'].includes(asset.category) && !Object.hasOwn(depthOffsets, asset.codeName)) return;
    const origin = asset.model?.blueprintOrigin?.z;
    if (origin === undefined || !Number.isFinite(origin)) return;
    return origin + (depthOffsets[asset.codeName] ?? 0) * 32 / 100;
}

export function foxholeModelWaterStencils(asset: FoxholeSceneV2AssetMetadata): number[][] {
    const triangles = asset.waterStencils ?? [];
    const { model } = asset;
    let turn = false;
    if (triangles.length && model && model.width > model.depth && ['naval', 'aquatic'].includes(asset.category)) {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const triangle of triangles) {
            for (let vertex = 0; vertex < triangle.length; vertex += 3) {
                const x = triangle[vertex]!, y = triangle[vertex + 1]!;
                minX = Math.min(minX, x);
                maxX = Math.max(maxX, x);
                minY = Math.min(minY, y);
                maxY = Math.max(maxY, y);
            }
        }
        // Some native hulls and their stencil meshes run along Y. FoxWatch turns
        // the exported hull by 270° to face X, but catalog masks can retain Y.
        // Turn only when the long axis clearly exceeds the exported hull's beam.
        turn = maxY - minY > Math.max(maxX - minX, model.depth) * 1.25
            && maxX - minX <= model.depth * 1.1;
    }
    const origin = model?.blueprintOrigin;
    const waterline = foxholeAquaticWaterline(asset);
    return triangles.map(triangle => triangle.map((value, index) => {
        if (index % 3 === 0) return (turn ? triangle[index + 1]! : value) + (origin?.x ?? 0);
        if (index % 3 === 1) return (turn ? -triangle[index - 1]! : value) + (origin?.y ?? 0);
        return waterline ?? value + (origin?.z ?? 0);
    }));
}
