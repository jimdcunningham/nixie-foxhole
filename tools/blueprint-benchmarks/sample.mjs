import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Pin once and reuse the IDs across commits. Keep ordinary plans in the sample
// alongside stress cases, including examples whose cost isn't explained by size.
export function sample(rows) {
    const valid = rows.filter(r => !r.error && Number.isInteger(r.sourceEntities) && r.sourceEntities > 0);
    const ranked = valid.sort((a, b) => a.sourceEntities - b.sourceEntities || a.id.localeCompare(b.id));
    const chosen = new Map();
    function pick(row, reason) {
        if (row) chosen.set(row.id, [...(chosen.get(row.id) ?? []), reason]);
    }
    for (const p of [10, 50, 90, 99]) {
        const count = ranked[Math.ceil(ranked.length * p / 100) - 1]?.sourceEntities;
        pick(ranked.find(r => r.sourceEntities >= count && r.moveMs != null), 'p' + p + ' size');
    }
    for (const field of ['distinctBuildings', 'pendingImages', 'bytes', 'connectionEntries', 'sourceEntities']) {
        const best = ranked.reduce((winner, r) => r[field] > (winner?.[field] ?? 0) ? r : winner, undefined);
        pick(best, 'max ' + field);
    }
    return chosen;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const rows = readFileSync(process.argv[2], 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
    const chosen = sample(rows);
    for (const [id, reasons] of chosen) console.log(id, reasons.join(', '));
    writeFileSync(process.argv[3], JSON.stringify([...chosen.keys()], null, 2) + '\n');
}
