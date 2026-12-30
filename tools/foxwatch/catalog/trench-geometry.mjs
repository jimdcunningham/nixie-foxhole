// node tools/foxwatch/catalog/trench-geometry.mjs <decoded bundle directory>
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MeshoptDecoder } from 'meshoptimizer';
await MeshoptDecoder.ready;

// Side panels consist of two irregular end rings. Measure the span shared
// by all boards so the projecting ends can overlap at every joint.
function wallCore(doc, binary, index, offsetX) {
    const xs = [];
    for (const primitive of doc.meshes[index].primitives) {
        const acc = doc.accessors[primitive.attributes.POSITION];
        const view = doc.bufferViews[acc.bufferView], compressed = view.extensions?.EXT_meshopt_compression;
        if (acc.componentType !== 5126) throw Error('Unexpected wall position encoding');
        let data = binary.subarray(view.byteOffset ?? 0);
        if (compressed) {
            data = Buffer.alloc(view.byteLength);
            const start = compressed.byteOffset ?? 0;
            MeshoptDecoder.decodeGltfBuffer(data, compressed.count, compressed.byteStride,
                binary.subarray(start, start + compressed.byteLength), compressed.mode, compressed.filter);
        }
        for (let i = 0; i < acc.count; i++)
            xs.push(data.readFloatLE((acc.byteOffset ?? 0) + i * (view.byteStride ?? 12)) * 32 + offsetX);
    }
    const left = Math.max(...xs.filter(x => x < 0)), right = Math.min(...xs.filter(x => x >= 0));
    if (right - left <= (Math.max(...xs) - Math.min(...xs)) / 2) throw Error('Wall requires a new seam profile');
    return [left, right];
}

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
const roofBytes = readFileSync(new URL(assets.trencht3.path, root));
const roofDoc = JSON.parse(roofBytes.subarray(20, 20 + roofBytes.readUInt32LE(12)));
// Bind the tagged cap components to exported node names by side. Blender
// suffixes depend on export order, and RoofEndFront itself is a full bay.
const roofCaps = {};
for (const [id, model] of Object.entries(assets)) {
    if (!model.structuralProfile?.modifications?.some(part => part.variantId === 'trenchroof')) continue;
    const source = JSON.parse(readFileSync(join(process.argv[2],
        'packages/War/Content/Blueprints/Structures/Trenches/Modifications/BP' + model.codeName + 'Roof.json'), 'utf8'));
    const bytes = readFileSync(new URL(model.path, root));
    const doc = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
    for (const { Properties: part } of source) {
        if (!part?.StaticMesh || !part.ComponentTags?.includes('RoofVisibility')) continue;
        const side = part.ComponentTags.find(tag => /^(Side|Dirt)(Front|Back|Left|Right)$/.test(tag))
            ?.replace(/^(Side|Dirt)/, '').toLowerCase();
        if (!side) continue;
        const mesh = part.StaticMesh.ObjectPath.split('/').at(-1).split('.')[0];
        if (!configs.some(config => config.Mesh?.ObjectPath === part.StaticMesh.ObjectPath)) continue;
        const matches = doc.nodes.filter(node => {
            if (node.mesh == null || node.name.split('.')[0] !== mesh) return false;
            const { min, max } = doc.accessors[doc.meshes[node.mesh].primitives[0].attributes.POSITION];
            const x = min[0] + max[0], z = min[2] + max[2];
            return side === (Math.abs(x) > Math.abs(z) ? (x > 0 ? 'front' : 'back') : (z > 0 ? 'right' : 'left'));
        });
        if (matches.length !== 1) throw Error('Ambiguous roof cap: ' + id + ':' + side);
        (roofCaps[id] ??= {})[side] = matches[0].name;
    }
    if (!roofCaps[id]) throw Error('Missing tagged roof caps: ' + id);
}
const bay = roofDoc.meshes.find(m => m.name.split('.')[0] === 'TrenchT3RoofLongEnd');
const bounds = roofDoc.accessors[bay.primitives[0].attributes.POSITION];
const roofBay = { length: (bounds.max[0] - bounds.min[0]) * 32,
    halfWidth: Math.max(Math.abs(bounds.max[2]), Math.abs(bounds.min[2])) * 32 };
const floorMetres = {};
const wallCores = {};
for (const [id, model] of Object.entries(assets)) {
    const parts = model.pathProfile?.parts;
    if (!parts?.floor || !parts.wallleft) continue;
    const bytes = readFileSync(new URL(model.path, root));
    const doc = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
    const bounds = doc.meshes[parts.floor.meshIndex].primitives.map(p => doc.accessors[p.attributes.POSITION]);
    const length = Math.max(...bounds.map(b => b.max[0])) - Math.min(...bounds.map(b => b.min[0]));
    if (!(length > 0)) throw Error('Missing floor bounds ' + id);
    floorMetres[id] = length;
    const wall = JSON.parse(readFileSync(join(process.argv[2],
        'packages/War/Content/Blueprints/Structures/Trenches/BPTrenchConnectorT' + id.at(-1) + '.json'), 'utf8'))
        .find(x => x.Name === 'WallLeft_GEN_VARIABLE' && x.Properties?.StaticMesh);
    const key = 'piece-' + wall.Properties.StaticMesh.ObjectPath.split('/').at(-1).split('.')[0].toLowerCase();
    wallCores[key] = wallCore(doc, bytes.subarray(28 + bytes.readUInt32LE(12)), parts[key].meshIndex, model.offsetX);
}
writeFileSync(new URL('../../../extensions/foxhole-planner/src/trench-geometry.json', import.meta.url),
    JSON.stringify({ floorMetres, roofHeightCm, wallCores, roofBay, roofCaps }, null, 2) + '\n');
