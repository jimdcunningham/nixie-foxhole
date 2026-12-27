import { samplePointAlongSplinePath } from '@nixiejs/extension-sdk/scene-v2';
import type { FoxholeSceneV2ConnectorSideSocket } from './connector-component-configs.ts';

/** Component transforms are local to the spline frame at an arc-length fraction. */
export function resolveFacilityPipeSideSocketsFromPath(path: {
    points: readonly { x: number; y: number; }[];
    lengths: readonly number[];
    totalLength: number;
}, sockets: readonly FoxholeSceneV2ConnectorSideSocket[], startZ = 0, endZ = 0) {
    return sockets.flatMap(socket => {
        const point = samplePointAlongSplinePath(path.points, path.lengths, path.totalLength * socket.distance);
        if (!point) return [];
        const cos = Math.cos(point.tangent), sin = Math.sin(point.tangent);
        return [{
            name: socket.name,
            x: point.x + cos * socket.x - sin * socket.y,
            y: point.y + sin * socket.x + cos * socket.y,
            z: startZ + (endZ - startZ) * socket.distance + socket.z,
            rotation: point.tangent + socket.rotation,
        }];
    });
}
