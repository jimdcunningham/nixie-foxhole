import type { NixieComponentEntitySnapshotV1, NixieExtensionRenderNodeV1 } from '@nixiejs/extension-sdk/scene-v2';
import type { FoxholeSceneV2AssetMetadata } from './scene-v2-asset-metadata.ts';
import type { FoxholeSceneV2SplineConnectorData } from './scene-v2-spline-connectors.ts';
import { foxholeSceneV2ConnectorEndpoints } from './scene-v2-connector-path.ts';
import { buildTrenchBuildSiteMesh, isTrenchConnectorBuildSite, isTrenchConnectorViable, trenchConnectorCorners } from './trench-connector.ts';
import { centeredPolygonUvs, polygonCentroid, trenchFloorPolygon } from './trench-connector-pieces.ts';
import { sceneV2TrenchLayers, sceneV2TrenchPieces, trenchConnectedEnds } from './scene-v2-trench-pieces.ts';
import { FOXHOLE_HEIGHT_RENDER_LANES, FOXHOLE_STRUCTURE_RENDER_LANES, FOXHOLE_TRENCH_RENDER_LANES, foxholeRenderLane } from './render-lanes.ts';
import { foxholePlanarBrightness } from './scene-v2-brightness.ts';
import { foxholeBakedTint } from './scene-v2-tint.ts';

export function renderPlanarTrench(
    entity: NixieComponentEntitySnapshotV1,
    data: FoxholeSceneV2SplineConnectorData,
    asset: FoxholeSceneV2AssetMetadata,
    floor: FoxholeSceneV2AssetMetadata['renderLayers'][string] | undefined,
    settings: Readonly<Record<string, unknown>>,
): NixieExtensionRenderNodeV1[] {
    const { start, end } = foxholeSceneV2ConnectorEndpoints(data);
    const invalid = !isTrenchConnectorViable(start, end, settings['nixie.scene.roadCrossing'] === true);
    const tint = invalid ? 0xff4444 : data.blueprint ? 0x335cff : foxholeBakedTint(data.tint);
    const brightness = foxholePlanarBrightness(data.brightness, data.blueprint);

    if (isTrenchConnectorBuildSite(data.foxholeKey)) {
        // Approximate BPTrenchConnectorBuildSite's FortDirtDecal04 with a
        // terrain-following stain. No excavation or finished crossing decal.
        const corners = trenchConnectorCorners(start, end);
        return [{
            id: 'dig-site-soil', kind: 'graphics',
            presentation: { contractVersion: 1, groundOverlay: true, excludeFromBounds: true },
            commands: [1.24, 1.12, 1, 0.88, 0.76].flatMap((width, i) => {
                const points = corners.map((p, index) => {
                    const pivot = index === 0 || index === 3 ? start : end;
                    return { x: pivot.x + (p.x - pivot.x) * width, y: pivot.y + (p.y - pivot.y) * width };
                });
                return [
                    { op: 'polygon' as const, close: true, points },
                    { op: 'fill' as const, color: 0x211e18, alpha: [0.024, 0.042, 0.066, 0.072, 0.048][i]! },
                ];
            }),
        }, { id: 'trench-dig-site', kind: 'mesh',
            resourceId: `foxhole.asset.${data.foxholeKey}`,
            ...foxholeRenderLane(FOXHOLE_HEIGHT_RENDER_LANES.trench),
            ...buildTrenchBuildSiteMesh(start, end), tint, ...brightness }];
    }

    const layers = sceneV2TrenchLayers(asset);
    const { back, front } = trenchConnectedEnds(data);
    const pieces = sceneV2TrenchPieces(entity, data, asset, layers, start, end, settings);
    const concrete = data.foxholeKey === 'trenchconnectort3';
    if (floor && settings['nixie.scene.roadCrossing'] !== true && settings['foxhole.structure.hideFloors'] !== true) {
        const polygon = trenchFloorPolygon(start, end, layers, back, front);
        const heading = Math.atan2(end.y - start.y, end.x - start.x);
        pieces.unshift({
            id: 'floor', textureUrl: 'floor', alpha: 1,
            positions: polygon.flatMap(point => [point.x, point.y]),
            uvs: centeredPolygonUvs(polygon, floor.width - (concrete ? 16 : 0),
                floor.height - (concrete ? 8 : 0), heading, polygonCentroid(trenchConnectorCorners(start, end))),
        });
    }
    return pieces.filter(piece => piece.positions.length >= 6).map(piece => {
        const lane = piece.id === 'floor' ? FOXHOLE_STRUCTURE_RENDER_LANES.floor
            : piece.id.startsWith('floorcover') ? FOXHOLE_STRUCTURE_RENDER_LANES.floorDetail
            : concrete && piece.id.startsWith('cap:dirtcorner') ? FOXHOLE_TRENCH_RENDER_LANES.concreteSeam
            : piece.id.startsWith('dirt:') || piece.id.startsWith('cap:dirt') ? FOXHOLE_STRUCTURE_RENDER_LANES.bunkerDirt
            : /^(?:detail:|cap:corner)/.test(piece.id) ? (concrete ? FOXHOLE_TRENCH_RENDER_LANES.concreteDetail : FOXHOLE_TRENCH_RENDER_LANES.corners)
            : piece.id.startsWith('mod:') ? FOXHOLE_STRUCTURE_RENDER_LANES.trenchDefense
            : FOXHOLE_TRENCH_RENDER_LANES.walls;
        return {
            id: `trench-${piece.id}`, kind: 'mesh', resourceId: (piece.id === 'floor' ? floor! : asset.renderLayers[piece.textureUrl]!).resourceId,
            ...foxholeRenderLane(lane),
            positions: piece.positions, uvs: piece.uvs, alpha: piece.alpha, tint, ...brightness,
            indices: Array.from({ length: piece.positions.length / 2 - 2 }, (_, index) => [0, index + 1, index + 2]).flat(),
        };
    });
}
