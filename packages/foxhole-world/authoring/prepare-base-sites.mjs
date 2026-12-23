// Offline potential coverage uses native map origins. Live markers take precedence.
import { readFileSync, writeFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';
import { join } from 'node:path';
const root = process.argv[2];
const unpack = entry => JSON.parse(brotliDecompressSync(readFileSync(join(root, entry.path))));
const sites = {};
for (const region of Object.values(JSON.parse(readFileSync(join(root,'index.json'))).regions)) {
    const world = unpack(unpack(region.manifest).resources[region.id + '/world.json'].resource);
    const markers = [];
    for (const {catalogBinding,placements} of world.prototypes) {
        const key = catalogBinding?.asset;
        const type = /^townbase[123]$/.test(key) ? 55 + Number(key.at(-1))
            : /^(?:garrisonstation|townclargegarrisongs1)$/.test(key) ? 35
            : /^relicbase[123]$/.test(key) ? 45 : null;
        if (!type) continue;
        for (const {matrix} of placements) {
            markers.push([type, Math.round(matrix[12]*100)/100, Math.round(matrix[14]*100)/100]);
        }
    }
    if (markers.length) sites[region.id] = markers;
}
writeFileSync(new URL('../runtime/base-sites.json',import.meta.url),
    '{\n'+Object.entries(sites).map(([key,value])=>'  '+JSON.stringify(key)+': '+JSON.stringify(value)).join(',\n')+'\n}\n');
console.log(Object.keys(sites).length, 'regions with base markers');
