// Structural checks only. No streamed map tiles, live resource sites or terrain queries.
export function placementMetrics(entities, assets, prepare, collect) {
    const start = performance.now();
    const invalid = collect(entities, assets, undefined, undefined, prepare);
    const placementMs = performance.now() - start;
    const scene = prepare(entities, assets);
    const warnings = [];
    let unsupported = 0, overlapping = 0;
    for (const id of invalid) {
        const entry = scene.entries.get(id);
        if (!entry) throw new Error('Missing placement subject ' + id);
        // The editor short-circuits on first contact. Collect every peer and
        // evaluate support independently, outside the timed pass.
        const state = scene.state(entry, false);
        if (!state.foundationSupported) unsupported++;
        if (state.overlapEntityIds.length) overlapping++;
        warnings.push({
            id, asset: entry.asset?.codeName,
            unsupported: !state.foundationSupported, peers: state.overlapEntityIds,
        });
    }
    return { placementMs, placementChecked: scene.entries.size, placementWarnings: warnings.length,
        unsupported, overlapping, placementDetails: warnings };
}
