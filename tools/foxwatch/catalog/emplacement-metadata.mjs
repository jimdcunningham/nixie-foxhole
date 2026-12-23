// Temporary bridge for the immutable pre-emplacement catalog. Regenerate from
// generate-manifest --strict output. Remove when the next catalog is pinned.
import {readFile, writeFile} from 'node:fs/promises';
import {loadPlannerCatalog} from '../../../extensions/foxhole-planner/build/prepare-catalog-input.mjs';
import {buildRuntimeCatalog} from '../../../extensions/foxhole-planner/build/runtime-catalog.mjs';
const planner = new URL('../../../extensions/foxhole-planner/src/', import.meta.url);
const {assets} = JSON.parse(await readFile(process.argv[2], 'utf8'));
const {pin, bytes} = await loadPlannerCatalog();
const runtimeSha256 = buildRuntimeCatalog(bytes).receipt.sha256;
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
    JSON.stringify({sha256: pin.catalog.sha256, runtimeSha256, products}, null, 2) + '\n');
