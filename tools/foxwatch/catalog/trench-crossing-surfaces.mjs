// Run with node --experimental-strip-types against the active FoxWatch bundle.
// Keep native class membership and inherited footprints together until the
// published catalog includes both on connector products.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assets from '../../../extensions/foxhole-planner/src/scene-v2-assets-node.ts';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const bundle = read(new URL('../tmp/decoded-asset-bundle.active.v1.json', import.meta.url));
const inspection = read(bundle.inspectionPath);
if (inspection.PakFingerprint !== bundle.pakFingerprint) throw Error('Mismatched FoxWatch inspection');
const blueprint = path => read(join(bundle.bundleRoot, 'packages', path + '.json'));
function nativeClass(exports) {
    const parent = exports.find(entry => entry.Type === 'BlueprintGeneratedClass')?.SuperStruct;
    if (parent?.ObjectPath === '/Script/War') return parent.ObjectName;
    if (parent?.ObjectPath?.startsWith('War/')) return nativeClass(blueprint(parent.ObjectPath.split('.')[0]));
}

const surfaces = {};
for (const [path, components] of Object.entries(inspection.BlueprintComponents)) {
    const spline = components.find(c => c.ComponentType === 'SplineConnectorComponent');
    if (!spline) continue;
    const exports = blueprint(path.replace(/\.uasset$/, ''));
    const type = nativeClass(exports);
    if (type !== "Class'RailwayTrack'" && type !== "Class'BuiltRoad'") continue;
    const id = exports.find(entry => entry.Name.startsWith('Default__'))?.Properties?.CodeName?.toLowerCase();
    if (!assets[id]?.connector) continue;
    const dimensionsCm = spline.SplineFootprintDimensionsCm;
    if (!dimensionsCm?.CapsuleRadius || !dimensionsCm.CapsuleHalfHeight) throw Error('Missing build span for ' + id);
    surfaces[id] = { componentName: spline.ComponentName, shape: spline.SplineFootprintShape.split('::').at(-1), dimensionsCm };
}
if (!Object.keys(surfaces).length) throw Error('No player paving found');
writeFileSync(new URL('../../../extensions/foxhole-planner/src/trench-crossing-surfaces.json', import.meta.url),
    JSON.stringify(Object.fromEntries(Object.entries(surfaces).sort()), null, 2) + '\n');
