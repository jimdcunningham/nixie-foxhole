import type { NixieComponentEntitySnapshotV1, NixieSpatialNodeV1, NixieSpatialPlanV1, NixieSpatialEndpointBindingsV1 } from '@nixiejs/extension-sdk/scene-v2';
import { parseNixieSpatialPlanV1 } from '@nixiejs/extension-sdk/scene-v2';
import type { FoxholeSceneV2AssetMetadata } from './scene-v2-asset-metadata.ts';
import type { FoxholeSceneV2SplineConnectorData } from './scene-v2-spline-connectors.ts';
import { trenchFloorPolygon, trenchRoofPolygon } from './trench-connector-pieces.ts';
import { sceneV2TrenchLayers, sceneV2TrenchPieces, trenchConnectedEnds } from './scene-v2-trench-pieces.ts';
import type { TrenchPiece, TrenchPieceFrame } from './trench-connector-pieces.ts';

// Remove once the oldest supported FoxWatch profile includes rope geometry.
import legacyRopes from './trench-ropes.json' with { type: 'json' };
import geometry from './trench-geometry.json' with { type: 'json' };

const roofHeightCm: Readonly<Record<string, number>> = geometry.roofHeightCm;
const floorMetres: Readonly<Record<string, number>> = geometry.floorMetres;

// Remove this compatibility probe once Planner's minimum SDK accepts sectionAngles.
// The 1.15 parser rejects the entire model if it encounters an unknown field.
function supportsSectionAngles() {
    try {
        const plan = parseNixieSpatialPlanV1({ contractVersion: 1, nodes: [{
            id: 'span', kind: 'model-path', resourceId: 'sample.span', unitsPerMetre: 1, meshIndex: 0,
            points: [0, 0, 0, 10, 0, 0], clipPolygons: [[0, -1, 10, -1, 10, 1, 0, 1]], sectionAngles: [0, .2],
        }] });
        return 'sectionAngles' in plan.nodes[0]!;
    } catch {
        return false;
    }
}
export const trenchSectionFitSupported = supportsSectionAngles();

/** The native dig-site GLB has two rigid end frames and two axial ropes. */
export function renderSpatialTrenchDigSite(data: FoxholeSceneV2SplineConnectorData & {
    startZ?: number;
    endZ?: number;
    endpointBindings?: NixieSpatialEndpointBindingsV1;
}, asset?: FoxholeSceneV2AssetMetadata): NixieSpatialPlanV1 | undefined {
    const model = asset?.model;
    if (!model) return undefined;
    const start = { x: data.startX, y: data.startY, z: data.startZ ?? 0, rotation: data.startRotation };
    const end = { x: data.endX, y: data.endY, z: data.endZ ?? 0, rotation: data.endRotation };
    const dx = end.x - start.x, dy = end.y - start.y;
    if (Math.hypot(dx, dy) < 1e-6) return undefined;
    const heading = Math.atan2(dy, dx), length = Math.hypot(dx, dy, end.z - start.z);
    const common = { kind: 'model-path' as const, resourceId: model.resourceId, unitsPerMetre: 32 };
    const bindings = data.endpointBindings?.start || data.endpointBindings?.end
        ? { endpointBindings: data.endpointBindings }
        : {};
    const parts = model.pathProfile?.parts;
    // The frame pivots sit inside the connector. Align the exported mesh by
    // its build sockets so the posts stay on the connector side of each join.
    const socketX = (name: string, fallback: number) =>
        asset?.buildSockets.find(socket => socket.name === name)?.x ?? fallback;
    const back = socketX('BackSocket', parts?.start?.origin[0] ?? -38.4);
    const front = socketX('FrontSocket', parts?.end?.origin[0] ?? 38.4);
    const points = [start.x, start.y, start.z, end.x, end.y, end.z];
    const nodes: NixieSpatialNodeV1[] = [
        { ...common, id: 'dig-site-start', meshIndex: parts?.start?.meshIndex ?? 1,
            points, ...bindings, instanceAlignment: 'upright',
            sourceOrigin: [back, 0, 0],
            instances: [{ distance: 0, rotation: relativeAngle(start.rotation, heading) }] },
        { ...common, id: 'dig-site-end', meshIndex: parts?.end?.meshIndex ?? 0,
            points, ...bindings, instanceAlignment: 'upright',
            sourceOrigin: [front, 0, 0],
            instances: [{ distance: length, rotation: relativeAngle(end.rotation, heading) }] },
    ];
    const corner = (endpoint: typeof start, beyond: number, side: number) => ({
        x: endpoint.x + Math.cos(endpoint.rotation) * beyond - Math.sin(endpoint.rotation) * side,
        y: endpoint.y + Math.sin(endpoint.rotation) * beyond + Math.cos(endpoint.rotation) * side,
    });
    for (const [index, role] of ['leftRope', 'rightRope'].entries()) {
        const part = parts?.[role];
        const side = part?.origin[1] ?? (index === 0 ? -64 : 64);
        const { halfLength, height } = part?.rope ?? legacyRopes[index]!;
        const first = corner(start, -halfLength - back, side), last = corner(end, halfLength - front, side);
        const ropeX = last.x - first.x, ropeY = last.y - first.y;
        const rise = end.z - start.z;
        if (Math.hypot(ropeX, ropeY, rise) < 1e-6) continue;
        const offset = ropePathOffset(ropeX, ropeY, rise, side, height + model.offsetZ);
        nodes.push({ ...common, id: `dig-site-rope-${index + 1}`, meshIndex: part?.meshIndex ?? index + 2,
            points: [first.x + offset.x, first.y + offset.y, start.z + offset.z,
                last.x + offset.x, last.y + offset.y, end.z + offset.z] });
    }
    return { contractVersion: 1, nodes };
}

// A sweep pitches the GLB's lateral and vertical offsets with the path. Subtract
// those offsets and restore the tie height vertically against the upright posts.
function ropePathOffset(dx: number, dy: number, dz: number, side: number, height: number) {
    const length = Math.hypot(dx, dy, dz);
    const x = dx / length, y = -dy / length, z = dz / length;
    // Match Studio's initial sweep basis, including its alternate up vector
    // for near-vertical previews. Studio's scene Y is reversed from Planner Y.
    const vertical = Math.abs(z) >= 0.9;
    const width = vertical ? Math.hypot(z, x) : Math.hypot(x, y);
    const sx = (vertical ? -z : y) / width;
    const sy = vertical ? 0 : -x / width;
    const sz = vertical ? x / width : 0;
    return {
        x: -side * sx - height * (sy * z - sz * y),
        y: side * sy + height * (sz * x - sx * z),
        z: height - side * sz - height * (sx * y - sy * x),
    };
}

function relativeAngle(angle: number, heading: number): number {
    return Math.atan2(Math.sin(angle - heading), Math.cos(angle - heading));
}

/** Native V1 pieces and independently rotated handles, with the actual source mesh/materials. */
export function renderSpatialTrench(entity: NixieComponentEntitySnapshotV1, data: FoxholeSceneV2SplineConnectorData & {
    startZ?: number;
    endZ?: number;
    endpointBindings?: NixieSpatialEndpointBindingsV1;
}, asset: FoxholeSceneV2AssetMetadata, settings: Readonly<Record<string, unknown>> = {}): NixieSpatialPlanV1 | undefined {
    const profile = asset.model?.pathProfile;
    if (!asset.model || !profile)
        return undefined;
    const start = { x: data.startX, y: data.startY, rotation: data.startRotation }, end = { x: data.endX, y: data.endY, rotation: data.endRotation };
    const dx = end.x - start.x, dy = end.y - start.y, length = Math.hypot(dx, dy);
    if (length < 1e-6)
        return undefined;
    const angle = Math.atan2(dy, dx), c = Math.cos(angle), s = Math.sin(angle), height = (data.endZ ?? 0) - (data.startZ ?? 0), length3 = Math.hypot(dx, dy, height);
    const layers = sceneV2TrenchLayers(asset);
    // Clip in the straight source frame. The host maps both the skin and
    // the complete ribs onto the two wall lines after clipping.
    const sectionAngle = (rotation: number) => Math.asin(Math.max(-Math.SQRT1_2,
        Math.min(Math.SQRT1_2, Math.sin(rotation - angle))));
    const angles: [number,number] = [sectionAngle(start.rotation), sectionAngle(end.rotation)];
    // Short opposing bends can cross at the outside lip. Limit just
    // enough of the turn to keep the two ends ordered.
    const reach = geometry.roofBay.halfWidth * Math.abs(Math.sin(angles[0]) - Math.sin(angles[1]));
    if (reach >= length) {
        const scale = Math.max(0, length - .5) / reach;
        angles[0] = Math.asin(Math.sin(angles[0]) * scale);
        angles[1] = Math.asin(Math.sin(angles[1]) * scale);
    }
    const fit = trenchSectionFitSupported && profile.parts.roofBay && angles.some(v => Math.abs(v) > 1e-7)
        ? { sectionAngles: angles } : undefined;
    const roofClip = () => {
        // Oversize across the span so only the two socket planes cut geometry.
        const margin = 2 * geometry.roofBay.halfWidth;
        const edge = (p: typeof start, sign: number) => ({ x:p.x - s*margin*sign, y:p.y + c*margin*sign });
        return [edge(start,-1),edge(end,-1),edge(end,1),edge(start,1)];
    };
    const framesById = new Map(layers.map(frame => [frame.id, frame]));
    const { back, front } = trenchConnectedEnds(data);
    const pieces = sceneV2TrenchPieces(entity, data, asset, layers, start, end, settings);
    const groups = new Map<string, {
        frame: TrenchPieceFrame;
        pieces: TrenchPiece[];
        instances: Array<{
            distance: number;
            rotation: number;
            offset: [
                number,
                number,
                number
            ];
        }>;
    }>();
    for (const piece of pieces) {
        if (piece.positions.length < 6)
            continue;
        const frame = framesById.get(piece.textureUrl);
        if (!frame || !profile.parts[frame.id])
            throw Error('Missing exported trench piece: ' + piece.textureUrl);
        let next = 1;
        while (next < piece.uvs.length / 2 && Math.hypot(piece.uvs[next * 2]! - piece.uvs[0]!, piece.uvs[next * 2 + 1]! - piece.uvs[1]!) < 1e-8)
            next++;
        if (next === piece.uvs.length / 2)
            continue;
        const lx = (piece.uvs[next * 2]! - piece.uvs[0]!) * frame.width! / 2, ly = (piece.uvs[next * 2 + 1]! - piece.uvs[1]!) * frame.height! / 2;
        const heading = Math.atan2(piece.positions[next * 2 + 1]! - piece.positions[1]!, piece.positions[next * 2]! - piece.positions[0]!) - Math.atan2(ly, lx), cos = Math.cos(heading), sin = Math.sin(heading);
        const px = frame.offsetX! / 2 + (piece.uvs[0]! - frame.anchorX!) * frame.width! / 2, py = frame.offsetY! / 2 + (piece.uvs[1]! - frame.anchorY!) * frame.height! / 2;
        const x = piece.positions[0]! - cos * px + sin * py, y = piece.positions[1]! - sin * px - cos * py;
        const t = Math.max(0, Math.min(1, ((x - start.x) * dx + (y - start.y) * dy) / (length * length))), ox = x - start.x - dx * t, oy = y - start.y - dy * t;
        const family = piece.id.startsWith('wall:') || piece.id.startsWith('dirt:') ? piece.id.split(':').slice(0, 2).join(':') : piece.id.startsWith('mod:') ? piece.id.split(':').slice(0, 3).join(':') : '';
        const key = frame.id + family;
        let group = groups.get(key);
        if (!group) {
            group = { frame, pieces: [], instances: [] };
            groups.set(key, group);
        }
        group.pieces.push(piece);
        const lift = (roofHeightCm[frame.id] ?? 0) * 0.32;
        group.instances.push({ distance: t * length3, rotation: heading - angle, offset: [ox * c + oy * s, -ox * s + oy * c, lift] });
    }
    const common = { kind: 'model-path' as const, resourceId: asset.model.resourceId, unitsPerMetre: 32, points: [start.x, start.y, data.startZ ?? 0, end.x, end.y, data.endZ ?? 0], ...(data.endpointBindings?.start || data.endpointBindings?.end ? { endpointBindings: data.endpointBindings } : {}) };
    const nodes: NixieSpatialNodeV1[] = [];
    for (const group of groups.values()) {
        // Older catalogs only contain the short spline section.
        const roof = profile.parts.roofBay ?? profile.parts['piece-trencht3roof01'];
        if (roof && group.frame.id === 'piece-trencht3roofsurface') {
            const polygon = fit ? roofClip() : trenchRoofPolygon(start, end);
            const distances = polygon.map(p => (p.x - start.x) * c + (p.y - start.y) * s);
            let from = Math.min(0, ...distances);
            let to = Math.max(length, ...distances);
            if (profile.parts.roofBay) {
                // Centre a seam on the middle rib (or a bay between two).
                // Include whole repeats upstream of the angled clip.
                const ribs = [...groups.values()].filter(g => g.frame.id.startsWith('piece-trencht3rooftrim')
                    && g.frame.id.endsWith('top')).reduce((sum,g) => sum + g.instances.length, 0);
                const pitch = geometry.roofBay.length * length / length3;
                const seam = length / 2 - (ribs % 2 ? 0 : pitch / 2);
                from = seam - Math.ceil((seam - from) / pitch) * pitch;
                // Leave a complete panel beyond each end for grade projection
                // and keep both deformation anchors strictly inside the sweep.
                from -= pitch;
                to += pitch;
            }
            const point = (d: number) => [start.x + c * d, start.y + s * d, (data.startZ ?? 0) + height * d / length];
            for (const meshIndex of roof.meshIndices ?? [roof.meshIndex]) {
                nodes.push({ ...common, ...fit, id: 'trench-roof-' + meshIndex, meshIndex,
                    points: [...point(from), ...point(to)],
                    deformationAnchors: [-from * length3 / length, (length - from) * length3 / length],
                    clipPolygons: [polygon.flatMap(p => [p.x, p.y])] });
            }
            continue;
        }
        for (const meshIndex of profile.parts[group.frame.id]!.meshIndices ?? [profile.parts[group.frame.id]!.meshIndex]) {
            const rib = fit && group.frame.id.startsWith('piece-trencht3rooftrim');
            nodes.push({ ...common, ...(rib ? fit : {}), id: 'trench-piece-' + nodes.length, meshIndex, sourceOrigin: [0, 0, 0], instances: group.instances,
                clipPolygons: rib ? [roofClip().flatMap(p => [p.x,p.y])] : group.pieces.map(p => p.positions) });
        }
    }
    if (settings['nixie.scene.roadCrossing'] === true) return { contractVersion: 1, nodes };
    if (settings['foxhole.structure.hideFloors'] !== true) {
        const floor = profile.parts.floor;
        if (!floor)
            throw Error('Missing trench floor prototype');
        // Centre a single slab along the grade. Shift only when a skewed
        // socket needs more coverage, extending the sweep for oversized cuts.
        const polygon = trenchFloorPolygon(start, end, layers, back, front);
        const distances = polygon.map(p => (p.x - start.x) * c + (p.y - start.y) * s);
        const low = Math.min(0, ...distances), high = Math.max(length, ...distances);
        const span = (floorMetres[data.foxholeKey.toLowerCase()] ?? 0) * common.unitsPerMetre * length / length3;
        const from = Math.min(low, Math.max(high - span, (length - span) / 2));
        const point = (d: number) => [start.x + c * d, start.y + s * d, (data.startZ ?? 0) + height * d / length];
        nodes.unshift({ ...common, id: 'trench-floor', meshIndex: floor.meshIndex,
            points: [...point(from), ...point(high)],
            deformationAnchors: [-from * length3 / length, (length - from) * length3 / length],
            clipPolygons: [polygon.flatMap(p => [p.x, p.y])] });
    }
    const deformationPathId = nodes.find(node => node.kind === 'model-path' && node.id !== 'trench-floor')?.id;
    return { contractVersion: 1, nodes, groundCutouts: [{
        polygon: trenchFloorPolygon(start, end, layers, back, front).flatMap(p => [p.x, p.y]),
        minZ: -64, maxZ: 0, ...(deformationPathId ? { deformationPathId } : {}),
    }] };
}
