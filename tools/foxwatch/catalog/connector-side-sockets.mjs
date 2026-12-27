// Regenerate with node tools/foxwatch/catalog/connector-side-sockets.mjs <pinned manifest> [decoded bundle receipt].
// Remove this supplement on the first catalog pin carrying classified component configs.
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {catalogInputPath, prepareCatalogInput, readCatalogPin} from '../../../extensions/foxhole-planner/build/prepare-catalog-input.mjs';
import {resolveFoxholeConnectorSideSockets} from '../../../extensions/foxhole-planner/src/connector-component-configs.ts';

const pin = await readCatalogPin();
const {catalog} = await prepareCatalogInput({pin, output: catalogInputPath(), readOnly: true});
const manifest = catalog.data.privateFiles['manifest.v1.json'];
const bytes = readFileSync(process.argv[2]);
if (!manifest.endsWith('/' + createHash('sha256').update(bytes).digest('hex') + '.json')) throw Error('Manifest does not match catalog');
const assets = new Map(JSON.parse(bytes).assets.map(asset => [asset.id, asset]));
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const bundle = read(process.argv[3] ?? new URL('../tmp/decoded-asset-bundle.active.v1.json', import.meta.url));
const inspection = read(bundle.inspectionPath);
if (!bundle.pakFingerprint || bundle.pakFingerprint !== inspection.PakFingerprint) throw Error('Mismatched FoxWatch bundle');
const sockets = {};
for (const [path, components] of Object.entries(inspection.BlueprintComponents).sort()) {
    const builds = components.filter(component => component.ComponentType === 'BuildSocketComponent');
    const configs = components.flatMap(component => component.SplineComponentConfigs ?? [])
        .filter(config => config.Distance > 0 && config.Distance < 1 && builds.some(socket => socket.ComponentName === config.ComponentName));
    if (!configs.length) continue;
    const objects = read(join(bundle.bundleRoot, 'packages', path.replace(/\.uasset$/, '.json')));
    const id = objects.find(object => object.Name?.startsWith('Default__') && object.Type?.endsWith('_C'))?.Properties?.CodeName?.toLowerCase();
    const asset = assets.get(id);
    if (!asset) continue;
    const matches = resolveFoxholeConnectorSideSockets(asset.connector?.configs, builds.map(socket => ({name: socket.ComponentName})));
    for (const config of configs) {
        const socket = matches.find(socket => socket.name === config.ComponentName);
        if (!socket || socket.distance !== config.Distance
            || ![socket.x, socket.y, socket.z].every((value, i) => Math.abs(value / 0.32 - config.RelativeLocation[i]) < 0.001)
            || Math.abs(socket.rotation * 180 / Math.PI - config.RelativeRotation[1]) >= 0.001) throw Error('Conflicting spline transform for ' + id);
    }
    sockets[id] = matches;
}
if (!Object.keys(sockets).length) throw Error('No spline sockets recovered');
writeFileSync(new URL('../../../extensions/foxhole-planner/src/connector-side-sockets.json', import.meta.url),
    JSON.stringify({steamBuildId: bundle.steamBuildId, manifest, sockets}, null, 2) + '\n');
