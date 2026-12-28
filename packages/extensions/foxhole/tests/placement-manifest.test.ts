import assert from 'node:assert/strict';
import test from 'node:test';
import { foxholeManifestSchema as publisher } from '../../../foxhole-schema/src/manifest-schema.ts';
import { foxholeManifestSchema as planner } from '../app/plugins/foxhole/nixie/manifest-schema.ts';

const text = { id: 'fixture', fallback: 'Fixture' };
const manifest = (fields: object) => ({
    schemaVersion: '1.0.0', source: { kind: 'foxwatch' }, localizations: [],
    assets: [{ id: 'fixture', codeName: 'Fixture', name: text, description: text, categoryId: 'structures', ...fields }],
});

for (const [name, schema] of Object.entries({ publisher, planner })) {
    test(name + ' preserves native placement fields including false and zero', () => {
        const polygon = {
            source: 'dedicated', shape: [-1,-1, 1,-1, 1,1, -1,1],
            bCheckForLandscape: true, bCheckForObstructions: false, ignoreMask: 0,
        };
        const [asset] = schema.parse(manifest({
            footprintPolygons: [polygon],
            structureVolumes: [{ footprintIndex: 0, splineAnchor: 'center' }],
            obstructionOverrideHalfExtentsCm: [12, 15, 20],
        })).assets;
        assert.deepEqual(asset!.footprintPolygons, [polygon]);
        assert.equal(asset!.structureVolumes[0]!.footprintIndex, 0);
        assert.equal(asset!.structureVolumes[0]!.splineAnchor, 'center');
        assert.deepEqual(asset!.obstructionOverrideHalfExtentsCm, [12, 15, 20]);
        assert.ok(schema.safeParse(manifest({})).success);
        assert.ok(!schema.safeParse(manifest({ structureVolumes: [{ footprintIndex: -1 }] })).success);
        assert.ok(!schema.safeParse(manifest({ obstructionOverrideHalfExtentsCm: [1, 0, 2] })).success);
    });
}
