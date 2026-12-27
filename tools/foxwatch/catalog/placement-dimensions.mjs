// Regenerate the supplement for the pinned catalog from FoxWatch's decoded packages.
// Remove this once the published products carry footprint provenance, flags and spline dimensions.
import {readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import assets from '../../../extensions/foxhole-planner/src/scene-v2-assets-node.ts';
import {foxholeFootprintMatchesVolume} from '../../../extensions/foxhole-planner/src/scene-v2-footprints.ts';
import {readCatalogPin} from '../../../extensions/foxhole-planner/build/prepare-catalog-input.mjs';

const read = file => JSON.parse(readFileSync(file, 'utf8'));
const bundle = read(process.argv[2] ?? new URL('../tmp/decoded-asset-bundle.active.v1.json', import.meta.url));
const inspection = read(bundle.inspectionPath);
if (inspection.PakFingerprint !== bundle.pakFingerprint || !bundle.pakFingerprint) throw Error('Mismatched FoxWatch bundle');
const load = path => read(join(bundle.bundleRoot, 'packages', path + '.json'));
function defaults(exports) {
    const parent = exports.find(o => o.Type === 'BlueprintGeneratedClass')?.SuperStruct?.ObjectPath;
    return { ...(parent?.startsWith('War/') ? defaults(load(parent.split('.')[0])) : {}),
        ...exports.find(o => o.Name?.startsWith('Default__') && o.Type?.endsWith('_C'))?.Properties };
}
const boxes = {}, overrides = {}, splines = {};
for (const [path, components] of Object.entries(inspection.BlueprintComponents).sort()) {
    if (!path.includes('/Blueprints/Structures/')) continue;
    const exports = load(path.replace(/\.uasset$/, ''));
    const id = exports.find(o => o.Name?.startsWith('Default__') && o.Type?.endsWith('_C'))?.Properties?.CodeName?.toLowerCase();
    const asset = assets[id];
    if (!asset) continue;
    const extent = defaults(exports).ObstructionCheckOverrideExtents;
    if (extent) {
        const values = [extent.X,extent.Y,extent.Z];
        if (!values.every(n => Number.isFinite(n) && n > 0)) throw Error('Invalid extents for '+id);
        overrides[id] = values;
    }
    const footprints = components.filter(c => c.ComponentType === 'SplineConnectorComponent' && c.SplineFootprintShape
        && Object.keys(c.SplineFootprintDimensionsCm).length).map(c => ({
        componentName:c.ComponentName, shape:c.SplineFootprintShape.split('::').at(-1), dimensionsCm:c.SplineFootprintDimensionsCm,
    }));
    if (asset.connector && footprints.length) splines[id] = footprints;
    const dedicated = components.filter(c => c.ComponentType.includes('BuildFootprintBoxComponent'));
    if (!dedicated.length) continue;
    const volumes = asset.structureVolumes.filter(v => v.category === 'footprint');
    if (volumes.length !== dedicated.length || asset.footprintPolygons.length !== volumes.length) throw Error('Catalog mismatch '+id);
    boxes[id] = asset.footprintPolygons.map((p,index) => {
        const v = volumes[index];
        if (!foxholeFootprintMatchesVolume(p,v) || !Number.isFinite(v.z) || !(v.height > 0)) throw Error('Missing volume '+id);
        const candidates = dedicated.filter(c => c.BoxExtent?.every((n,i) => Math.abs(n-[v.width,v.length,v.height][i]) < .01));
        const flags = candidates.map(c => {
            const box = exports.find(o => o.Type === c.ComponentType && (o.Name === c.ComponentName || o.Name === c.ComponentName+'_GEN_VARIABLE'));
            if (!box) throw Error('Missing native box '+id+' '+c.ComponentName);
            return box.Properties?.Info ?? {};
        });
        if (!flags.length || new Set(flags.map(f => JSON.stringify(f))).size !== 1) throw Error('Ambiguous flags '+id+' '+JSON.stringify(v));
        const info = flags[0];
        return {minCm:v.z-v.height,maxCm:v.z+v.height,...(info.bCheckForObstructions === false ? {disabled:true} : {}),
            ...(info.IgnoreMask ? {ignoreMask:info.IgnoreMask} : {})};
    });
}
if (!Object.keys(boxes).length || !Object.keys(splines).length || !Object.keys(overrides).length) throw Error('No native placement data');
const data = {steamBuildId:bundle.steamBuildId, pakFingerprint:bundle.pakFingerprint, catalog:(await readCatalogPin()).catalog.sha256,
    boxes, obstructionOverrideHalfExtentsCm:overrides, splines};
writeFileSync(new URL('../../../extensions/foxhole-planner/src/placement-dimensions.json',import.meta.url),JSON.stringify(data,null,2)+'\n');
