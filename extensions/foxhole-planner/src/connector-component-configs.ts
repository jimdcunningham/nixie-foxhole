import legacy from './connector-side-sockets.json' with { type: 'json' };

/** Arc-length fraction, spline-local translation in board units and yaw in radians. */
export interface FoxholeSceneV2ConnectorSideSocket {
    name: string;
    distance: number;
    x: number;
    y: number;
    z: number;
    rotation: number;
}

/** Read compact FoxWatch records and hydrated manifest records identically. */
export function resolveFoxholeConnectorSideSockets(configs: unknown,
    buildSockets: readonly { name?: string | null; n?: string | null; }[] | undefined,
    assetId?: string): FoxholeSceneV2ConnectorSideSocket[] {
    if (!Array.isArray(configs)) return [];
    const previous = assetId && Object.hasOwn(legacy.sockets, assetId)
        ? legacy.sockets[assetId as keyof typeof legacy.sockets] : undefined;
    return configs.flatMap(config => {
        const name = config?.componentName ?? config?.n;
        const distance = config?.distance ?? config?.d;
        const location = config?.relativeLocation ?? config?.loc;
        const rotation = (config?.relativeRotation ?? config?.rot)?.[1];
        if (typeof name !== 'string' || !name.trim() || typeof distance !== 'number' || !(distance > 0 && distance < 1)
            || !Array.isArray(location) || location.length !== 3
            || ![...location, rotation].every(Number.isFinite)) return [];
        // Before the classifier, the static list omitted sockets parked outside the
        // template bounds. Only accept missing names proven by the decoded package.
        const isSocket = config.isBuildSocket ?? config.s
            ?? (buildSockets?.some(socket => (socket.name ?? socket.n) === name)
                || previous?.some(socket => socket.name === name));
        if (isSocket !== true) return [];
        return [{ name, distance, x: location[0] * 0.32, y: location[1] * 0.32, z: location[2] * 0.32,
            rotation: rotation * (Math.PI / 180) }];
    });
}
