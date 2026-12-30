import type { NixieSpatialPlanV1 } from '@nixiejs/extension-sdk/scene-v2';
import type { FoxholeSceneV2AssetMetadata } from './scene-v2-asset-metadata.ts';
import { createFoxholeStructureFloorMaskPoints, createFoxholeTrenchEmplacementMaskPolygons, isFoxholeTrenchEmplacementCodeName } from './structure-floor-mask.ts';
import { triangulateStructureRegion } from './scene-v2-structural-clips.ts';

// Adding independently visible berms to a static model must not replace its
// native excavation mesh or turn its selection polygon into a placement mask.
export function hasStructuralAssembly(asset: FoxholeSceneV2AssetMetadata): boolean {
    const profile = asset.model?.structuralProfile;
    return !!profile && (!profile.fills?.length || !!profile.modifications?.length || Object.keys(profile.layers).length > 0);
}

/** Use native culling meshes for static models and socket-aware openings for assembled structures. */
export function structuralGroundCutouts(asset: FoxholeSceneV2AssetMetadata, occupied: ReadonlySet<string>): NonNullable<NixieSpatialPlanV1['groundCutouts']> {
    const floor = asset.renderLayers.floor ?? asset.renderLayers.floormesh ?? {width:160,height:160,offsetX:0,offsetY:0};
    const assembled = hasStructuralAssembly(asset);
    if (!assembled && asset.landscapeHoles?.length) {
        if (asset.landscapeCullTriangles?.length) {
            // The mask mesh defines the visual outline. The overlap volumes provide the vertical range for terrain intersection.
            const minZ = Math.min(...asset.landscapeHoles.map(hole => hole.z - hole.height)) * .32;
            const maxZ = Math.max(...asset.landscapeHoles.map(hole => hole.z + hole.height)) * .32;
            return asset.landscapeCullTriangles.map(polygon => ({ polygon, minZ, maxZ }));
        }
        return asset.landscapeHoles.map(hole => {
            const sides = hole.shape === 'octagon' ? 8 : 16;
            const outline = hole.shape === 'box' ? [[-1, -1], [1, -1], [1, 1], [-1, 1]]
                : Array.from({ length: sides }, (_, i) => {
                    const angle = i * 2 * Math.PI / sides;
                    return [Math.cos(angle), Math.sin(angle)];
                });
            const rotation = hole.rotation * Math.PI / 180;
            const cos = Math.cos(rotation), sin = Math.sin(rotation);
            const polygon = outline.flatMap(([x, y]) => [
                (hole.x + x! * hole.width * cos - y! * hole.length * sin) * .32,
                (hole.y + x! * hole.width * sin + y! * hole.length * cos) * .32,
            ]);
            return { polygon, minZ: (hole.z - hole.height) * .32, maxZ: (hole.z + hole.height) * .32 };
        });
    }
    if (!asset.bunker || !assembled) return [];
    const id = asset.codeName.toLowerCase();
    let regions: Array<Array<{ x: number; y: number }>>;
    if (isFoxholeTrenchEmplacementCodeName(id)) {
        regions = createFoxholeTrenchEmplacementMaskPolygons(id, floor, 160, 'floor', occupied);
    } else {
        let outline = createFoxholeStructureFloorMaskPoints(id, floor, 160, occupied);
        if (!outline.length) {
            const rect = (x: number, y: number, centerY = 0) => [{ x: -x, y: centerY - y }, { x, y: centerY - y }, { x, y: centerY + y }, { x: -x, y: centerY + y }];
            if (/^trencht[123]$/.test(id)) outline = rect(160, 48);
            else if (/^fortcornert[123]$/.test(id)) outline = [{x:-80,y:-80},{x:80,y:-80},{x:80,y:-16},{x:-16,y:80},{x:-80,y:80}];
            else if (/^fortbaset[123]$/.test(id)) outline = rect(80, 160, 80);
            // Radar bunkers have the standard square floor, but lack a selection polygon.
            else if (/^fortradart[123]$/.test(id) || asset.profileType?.toLowerCase() === 'fort') outline = rect(80, 80);
            else {
                regions = (asset.selectionPolygons ?? []).flatMap(p => triangulateStructureRegion(p.shape.filter((_,i)=>i%2===0)
                    .map((x,i)=>({x:x*32,y:p.shape[i*2+1]!*32}))));
                return regions.map(region=>({polygon:region.flatMap(p=>[p.x,p.y]),minZ:-64,maxZ:0}));
            }
        }
        regions = triangulateStructureRegion(outline);
    }
    // Native trench/bunker floors lie 160 cm below the surface. The extra depth
    // keeps their thickness inside the excavation, without cutting ground above raised structures.
    return regions.map(region => ({ polygon: region.flatMap(p => [p.x, p.y]), minZ: -64, maxZ: 0 }));
}
