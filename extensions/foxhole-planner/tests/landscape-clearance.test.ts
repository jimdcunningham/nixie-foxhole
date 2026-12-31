import assert from 'node:assert/strict';
import test from 'node:test';
import type { NixieComponentEntitySnapshotV1 as Entity } from '@nixiejs/extension-sdk/scene-v2';
import { hasLandscapeClearance, landscapeClearanceFailure as check } from '../src/landscape-clearance.ts';
import { createFoxholeSpatialProjection, type FoxholeSpatialPoint } from '../src/scene-v2-spatial-transforms.ts';
import type { FoxholeLandscapeProbe } from '../src/scene-v2-asset-metadata.ts';
import { FOXHOLE_BOARD_UNITS_PER_METRE as metre } from '../src/scene-v2-footprints.ts';
import assets from '../src/scene-v2-assets-node.ts';
import pin from '../src/catalog-release-pin.json' with { type: 'json' };
import supplement from '../src/landscape-probes.json' with { type: 'json' };

const cm = metre / 100;
const identity = (point: FoxholeSpatialPoint) => point;
const generated: Record<string, FoxholeLandscapeProbe[]> = supplement.probes;

test('every active native probe on the pinned catalog respects its individual boundaries', t => {
    let checked = 0;
    for (const [id, asset] of Object.entries(assets)) {
        const probes = generated[id] ?? [];
        if (pin.catalog.sha256 !== supplement.catalog) {
            const active = asset.landscapeProbes?.filter(p => p.bDoLandscapeChecks !== false
                && (p.maxHeightAboveLandscapeCm != null || p.maxDepthBelowLandscapeCm != null));
            assert.deepEqual(active ?? [], probes, id + ' native probes must match the extraction');
        }
        assert.equal(hasLandscapeClearance(asset), probes.length > 0, id);
        assert.equal(check(asset, identity, () => 0), undefined, id + ' flat ground');
        if (!probes.length) {
            assert.equal(check(asset, identity, () => { throw Error('unexpected height query on ' + id); }), undefined);
        }
        for (const probe of probes) {
            const atProbe = (height: number) => check(asset, identity, (x, y) =>
                x === probe.x * cm && y === probe.y * cm ? (height + probe.z) * cm : null);
            const above = probe.maxHeightAboveLandscapeCm, below = probe.maxDepthBelowLandscapeCm;
            const label = id + '/' + probe.name;
            if (above != null) {
                assert.equal(atProbe(-above), undefined, label);
                assert.equal(atProbe(-above - .01), 'PlacementIsFloating', label);
            } else assert.equal(atProbe(-10000), undefined, label);
            if (below != null) {
                assert.equal(atProbe(below), undefined, label);
                assert.equal(atProbe(below + .01), 'TooFarFromLandscape', label);
            } else assert.equal(atProbe(10000), undefined, label);
            checked++;
        }
    }
    assert.equal(checked, Object.values(generated).flat().length);
    t.diagnostic(`${Object.keys(assets).length} assets, ${checked} active probes`);
});

test('rigid gate rotation clears the hillside while the gate itself stays level', () => {
    const gate = assets.gatet1!;
    const origin = [120, -35, 64] as const;
    const sample = (yaw: number, grade: number) => {
        const entity: Entity = { entityId: 'preview', revision: 0, components: [
            { ownerId: 'nixie.core', componentId: 'transform', version: 1, definitionAvailable: true,
                data: { x: origin[0], y: origin[1], rotation: yaw, scaleX: 1, scaleY: 1 } },
            { ownerId: 'nixie.core', componentId: 'spatial-transform', version: 1, definitionAvailable: true,
                data: { elevation: origin[2], rotationX: 0, rotationY: 0, scaleZ: 1 } },
        ] };
        const projection = createFoxholeSpatialProjection([entity]);
        return check(gate, point => projection.toWorld(entity, point), x => origin[2] + (x - origin[0]) * grade);
    };
    // At 6.5% the gate's high corner just touches the bottom of the landscape box.
    assert.equal(sample(0, .065), undefined);
    assert.equal(sample(0, .066), 'StructureUnderLandscape');
    assert.equal(sample(Math.PI, .1), 'StructureUnderLandscape');
    assert.equal(sample(Math.PI / 2, .1), undefined);
    assert.equal(check(gate, identity, (x, y) => x === 0 && y === 0 ? 53 * cm : 0), 'StructureUnderLandscape');
    assert.equal(check(gate, identity, x => x < 0 ? -3 * metre : metre), 'StructureUnderLandscape');
    assert.equal(check(gate, identity, x => x < 0 ? -3 * metre : 0), 'PlacementIsFloating');
});

test('catalog data takes priority and unsupported or missing terrain never creates a rejection', () => {
    const gate = assets.gatet1!;
    const probe = { name: 'local', x: 100, y: 50, z: 20, maxHeightAboveLandscapeCm: 0 };
    const asset = { ...gate, landscapeProbes: [probe], footprintPolygons: [] };
    assert.equal(check(asset, identity, (x, y) => x === metre && y === metre / 2 ? 19 * cm : null), 'PlacementIsFloating');
    assert.equal(check(asset, identity, () => 20 * cm), undefined);
    assert.equal(check(asset, identity, () => 100 * metre), undefined);
    assert.equal(hasLandscapeClearance(), false);
    for (const override of [
        { landscapeProbes: [] }, { requiresFoundation: true }, { isItem: true }, { isWorldStructure: true },
        { isDestroyed: true }, { isBreached: true }, { isVehicle: true }, { connector: { spline: true } },
        { landscapeProbes: [{ ...probe, bDoLandscapeChecks: false }] },
        { landscapeProbes: [{ ...probe, maxSurfaceSamplePaddingCm: 4 }] },
        { landscapeProbes: [{ ...probe, maxHeightAboveLandscapeCm: -1 }] },
        { landscapeProbes: [{ ...probe, x: NaN }] },
    ]) {
        assert.equal(hasLandscapeClearance({ ...gate, ...override } as typeof gate), false);
    }
    for (const height of [null, undefined, NaN, Infinity, -Infinity]) assert.equal(check(gate, identity, () => height), undefined);
    assert.equal(check(gate, () => [NaN, 0, 0], () => { throw Error('invalid projection'); }), undefined);
    const mismatch = { ...gate, structureVolumes: [] };
    assert.equal(check(mismatch, identity, () => metre), undefined);
    assert.equal(check({ ...assets.storagebox!, codeName: 'unknown' }, identity, () => 100 * metre), undefined);
});
