import { isLandscapeCheckSocketInput } from '@nixiejs/foxhole-schema';

// A partial render index says nothing about the availability of other variants.
// Preserve their serialized form, including explicit generated sprite URLs.
export function preserveUntargetedVariants(result, original, partial) {
    const changed = new Set(partial.assets.map(asset => asset.id));
    const previous = new Map(original.assets.map(asset => [asset.id, asset]));
    for (const asset of result.assets) {
        const before = previous.get(asset.id);
        if (!before || changed.has(asset.id)) continue;
        for (const key of ['destroyed', 'packaged']) {
            if (Object.hasOwn(before, key)) asset[key] = before[key];
        }
    }
}

// Socket and collision edits require no renders. Bypass icon, recipe and
// localization processing so a partial checkout cannot change unrelated data.
export function refreshPlacement(original, source, ids, {socket, probe, polygon, volume, connector}) {
    if (!ids.size) throw Error('Placement refresh requires explicit --only IDs');
    const targets = new Map(original.assets.map(asset => [asset.id, asset]));
    const extracted = new Map(source.assets.map(asset => [asset.id, asset]));
    for (const id of ids) {
        const target = targets.get(id);
        const input = extracted.get(id);
        if (!target || !input || !Array.isArray(input.buildSockets) || !Array.isArray(input.footprintPolygons)
            || input.buildSockets.some(entry => !entry.name)) {
            throw Error('Missing native placement data for ' + id);
        }
        target.buildSockets = input.buildSockets.filter(s => !isLandscapeCheckSocketInput(s, input.landscapeProbes)).map(socket);
        if (input.buildGhostSockets?.length) target.buildGhostSockets = input.buildGhostSockets.map(socket);
        else delete target.buildGhostSockets;
        if (input.landscapeProbes?.length) target.landscapeProbes = input.landscapeProbes.map(probe);
        else delete target.landscapeProbes;
        target.footprintPolygons = input.footprintPolygons.map(polygon);
        // Volume indices address this exact polygon list. Never pair it with a previous extraction.
        target.structureVolumes = input.structureVolumes?.map(volume);
        target.obstructionOverrideHalfExtentsCm = input.obstructionOverrideHalfExtentsCm;
        target.connector = connector(input.connector);
    }
    return original;
}
