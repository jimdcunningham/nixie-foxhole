// Temporary bridge for the immutable pre-emplacement catalog. Regenerate from
// generate-manifest --strict output. Remove when the next catalog is pinned.
import {readFile, writeFile} from 'node:fs/promises';
const planner = new URL('../../../extensions/foxhole-planner/src/', import.meta.url);
const {assets} = JSON.parse(await readFile(process.argv[2], 'utf8'));
const {catalog} = JSON.parse(await readFile(new URL('catalog-release-pin.json', planner)));
const products = {};
for (const asset of assets.toSorted((a, b) => a.id.localeCompare(b.id))) {
    if (asset.isEmplacedWeapon) products[asset.id] = {isEmplacedWeapon: true};
    if (asset.supportsEmplacedStructures && asset.emplacementLocation) {
        products[asset.id] = {supportsEmplacedStructures: true, emplacementLocation: asset.emplacementLocation};
    }
}
if (!assets.some(a => a.isEmplacedWeapon) || !assets.some(a => a.supportsEmplacedStructures && a.emplacementLocation))
    throw Error('Missing native emplacement data');
await writeFile(new URL('emplacements.generated.json', planner),
    JSON.stringify({sha256: catalog.sha256, products}, null, 2) + '\n');
