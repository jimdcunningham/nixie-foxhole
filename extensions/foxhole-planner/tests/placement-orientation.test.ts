import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { assets } from '../build/catalog-node.ts';
import { foxholePlacementAlignment, foxholePlacementPitch, foxholePlacementSlope } from '../src/placement-orientation.ts';
import { createFoxholeSpatialProjection } from '../src/scene-v2-spatial-transforms.ts';
import type { FoxholeSceneV2BuildSocketMetadata as Socket } from '../src/scene-v2-asset-metadata.ts';
import { FOXHOLE_BOARD_UNITS_PER_METRE } from '../src/scene-v2-footprints.ts';

const pair: Socket[] = [-80, 80].map(x => ({ name: String(x), rotation: x < 0 ? Math.PI : 0, x, y: 0, maxRotationDeg: 18 }));

test('a preview overrides the legacy supplement and the built structure, without using yaw freedoms as pitch', () => {
    const asset = { ...assets.trencht1!, buildSockets: pair };
    assert.deepEqual(foxholePlacementPitch({ ...asset, buildGhostSockets: pair }), { startX: -80, endX: 80, limitDeg: 18 });
    for (const ghost of [[], pair.slice(0, 1), pair.map(s => ({ ...s, maxRotationDeg: 0, maxZRotationDeg: 90 })),
        pair.map(s => ({ ...s, slopeRotationMode: 'None' })), pair.map(s => ({ ...s, y: s.x, x: 0 })),
        [...pair, ...pair.map(s => ({ ...s, y: s.x, x: 0 }))]]) {
        assert.equal(foxholePlacementAlignment({ ...asset, buildGhostSockets: ghost }), 'upright');
    }
    for (const flag of ['isItem', 'isVehicle', 'isWorldStructure']) {
        assert.equal(foxholePlacementAlignment({ ...asset, [flag]: true }), undefined);
    }
});

test('projected grade uses world endpoints, is symmetric and leaves exactly the native limit valid', () => {
    const asset = assets.trenchempt1!;
    for (const angle of [0, 15, -15, 15.07, -15.08]) {
        const parent = { entityId: 'parent', revision: 0, components: [
            { ownerId: 'nixie.core', componentId: 'transform', version: 2, definitionAvailable: true,
                data: { position: { x: 200, y: -150, z: 100 }, scale: { x: 2, y: 2, z: 2 },
                    rotation: { x: angle * Math.PI / 180, y: 0, z: Math.PI / 2 } } },
        ] };
        const child = { entityId: 'child', revision: 0, components: [
            { ownerId: 'nixie.core', componentId: 'hierarchy', version: 1, definitionAvailable: true, data: { parentId: 'parent', order: 0 } },
        ] };
        const projection = createFoxholeSpatialProjection([parent, child]);
        const result = foxholePlacementSlope(asset, point => projection.toWorld(child, point))!;
        assert.ok(Math.abs(result.angleDeg - Math.abs(angle)) < 1e-7, String(angle));
        assert.equal(result.limitDeg, 15);
        assert.equal(result.tooSteep, Math.abs(angle) > 15);
    }
    assert.equal(foxholePlacementSlope(assets.trenchintt1!, () => assert.fail()), undefined);
    assert.equal(foxholePlacementSlope(asset, () => [0, 0, 0]), undefined);
});

const manifest = process.env.FOXWATCH_SOCKET_MANIFEST;
test('the pinned compatibility data agrees with all generated preview families, dig sites and tiers', {
    skip: !manifest && 'set FOXWATCH_SOCKET_MANIFEST to the generated manifest with build ghosts',
}, () => {
    const source: { id: string; codeName: string; upgradeStructureCodeName?: string; isDestroyed?: boolean;
        canBlueprint?: boolean; buildGhostSockets?: Socket[]; buildSockets: Socket[] }[] = JSON.parse(readFileSync(manifest!, 'utf8')).assets;
    const expected = new Map<string, Socket[]>();
    for (const ghost of source) {
        const ends = ghost.buildGhostSockets?.filter(s => s.maxRotationDeg && s.maxRotationDeg > 0);
        if (!ends?.length) continue;
        assert.equal(ends.length, 2, ghost.id);
        for (const site of source.filter(a => !a.canBlueprint && !a.isDestroyed && a.upgradeStructureCodeName === ghost.codeName)) {
            expected.set(site.id, ends);
        }
        for (let tier: typeof ghost | undefined = ghost; tier; tier = source.find(a => a.codeName === tier!.upgradeStructureCodeName)) {
            assert.ok(!expected.has(tier.id), tier.id);
            expected.set(tier.id, ends);
        }
    }
    assert.ok(expected.size >= 8);
    for (const a of source) {
        const asset = assets[a.id];
        if (!asset) { assert.ok(!expected.has(a.id), a.id); continue; }
        const ends = expected.get(a.id);
        const xs = ends?.map(s => s.x * FOXHOLE_BOARD_UNITS_PER_METRE / 100);
        const pitch = ends && xs ? { startX: Math.min(...xs), endX: Math.max(...xs), limitDeg: ends[0]!.maxRotationDeg } : undefined;
        assert.deepEqual(foxholePlacementPitch(asset), pitch, a.id + ' (pin)');
        const scaled = (s: Socket) => ({ ...s, x: s.x * FOXHOLE_BOARD_UNITS_PER_METRE / 100, y: s.y * FOXHOLE_BOARD_UNITS_PER_METRE / 100 });
        assert.deepEqual(foxholePlacementPitch({ ...asset, codeName: 'fixture', buildSockets: a.buildSockets.map(scaled),
            buildGhostSockets: a.buildGhostSockets?.map(scaled) }), pitch, a.id + ' (new metadata)');
    }
});
