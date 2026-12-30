// node tools/foxwatch/catalog/trench-geometry.mjs <decoded bundle directory>
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('../../../packages/extensions/foxhole/public/foxhole/assets/', import.meta.url);
const { assets } = JSON.parse(readFileSync(new URL('models/manifest.v1.json', root), 'utf8'));
const blueprint = JSON.parse(readFileSync(join(process.argv[2],
    'packages/War/Content/Blueprints/Structures/Trenches/Modifications/BPTrenchConnectorT3Roof.json'), 'utf8'));
const configs = blueprint.find(x => x.Name === 'SplineConnector_GEN_VARIABLE').Properties.MeshConfigs;
const roofHeightCm = {};
for (const config of configs) {
    const z = config.RelativeTransform.Translation.Z;
    for (const mesh of config.Mesh ? [config.Mesh] : config.Meshes) {
        const key = 'piece-' + mesh.ObjectPath.split('/').at(-1).split('.')[0].toLowerCase();
        if (!assets.trenchconnectort3.pathProfile.parts[key] || !Number.isFinite(z)
            || (key in roofHeightCm && roofHeightCm[key] !== z)) throw Error('Invalid roof component ' + key);
        roofHeightCm[key] = z;
    }
}
const floorMetres = {};
for (const [id, model] of Object.entries(assets)) {
    const parts = model.pathProfile?.parts;
    if (!parts?.floor || !parts.wallleft) continue;
    const bytes = readFileSync(new URL(model.path, root));
    const doc = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
    const bounds = doc.meshes[parts.floor.meshIndex].primitives.map(p => doc.accessors[p.attributes.POSITION]);
    const length = Math.max(...bounds.map(b => b.max[0])) - Math.min(...bounds.map(b => b.min[0]));
    if (!(length > 0)) throw Error('Missing floor bounds ' + id);
    floorMetres[id] = length;
}
writeFileSync(new URL('../../../extensions/foxhole-planner/src/trench-geometry.json', import.meta.url),
    JSON.stringify({ floorMetres, roofHeightCm }, null, 2) + '\n');
