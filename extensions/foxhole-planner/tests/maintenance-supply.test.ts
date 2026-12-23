import type { NixieComponentEntitySnapshotV1 } from '@nixiejs/extension-sdk';
import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeFoxholeMaintenanceFilters, resolveFoxholeMaintenanceCoverage, resolveFoxholeMaintenanceRanges } from '../src/maintenance-supply.ts';
import type { FoxholeMaintenanceCandidate } from '../src/maintenance-supply.ts';
import { renderFoxholeStructureRangeOverlays } from '../src/scene-v2-structure-range-overlays.ts';
import type { FoxholeSceneV2AssetMetadata } from '../src/scene-v2-asset-metadata.ts';

test('maintenance filters retain old planner exclusions and bound the range', () => {
    assert.deepEqual(normalizeFoxholeMaintenanceFilters(undefined), { range: 100, exclusions: [] });
    assert.deepEqual(normalizeFoxholeMaintenanceFilters({ range: 130, exclusions: ['defenses', 'factories', 'facility', 'unknown'] }),
        { range: 100, exclusions: ['defense', 'facility'] });
    assert.equal(normalizeFoxholeMaintenanceFilters({ range: -20 }).range, 0);
    assert.equal(normalizeFoxholeMaintenanceFilters({ range: NaN }).range, 100);
});

const tunnel: FoxholeMaintenanceCandidate = { id: 'tunnel', assetId: 'maintenancetunnel', category: 'misc', x: 100, y: 200, drain: 1, operational: true };
const near = (id: string, patch: Partial<FoxholeMaintenanceCandidate> = {}): FoxholeMaintenanceCandidate => ({
    ...tunnel, id, assetId: 'factory', category: 'facility', x: tunnel.x + 50 * 32, drain: 2, ...patch,
});
test('coverage includes the tunnel, filters categories, and excludes out-of-range or inactive structures', () => {
    const candidates = [tunnel, near('boundary'), near('outside', { x: tunnel.x + 50 * 32 + 1 }),
        near('excluded', { category: 'defense' }), near('packaged', { operational: false }), near('no-decay', { drain: 0 })];
    const result = resolveFoxholeMaintenanceCoverage(tunnel, candidates, { range: 50, exclusions: ['defenses'] });
    assert.deepEqual(result.structures.map(entry => entry.id), ['tunnel', 'boundary']);
    assert.equal(result.suppliesPerHour, 3);
    assert.deepEqual(resolveFoxholeMaintenanceCoverage(tunnel, candidates, { range: 0, exclusions: ['misc'] }).structures, [tunnel]);
    assert.equal(resolveFoxholeMaintenanceCoverage({ ...tunnel, operational: false }, candidates, {}).structures.length, 0);
});
test('the Supply overlay follows saved range and selection policy without changing other assets', () => {
    const ranges = [{ type: 'preventDecay', max: 100 }, { type: 'build', max: 20 }];
    assert.deepEqual(resolveFoxholeMaintenanceRanges('MaintenanceTunnel', ranges, { range: 25 }), [{ type: 'preventDecay', max: 25 }, ranges[1]]);
    assert.deepEqual(resolveFoxholeMaintenanceRanges('other', ranges, { range: 25 }), ranges);
    const asset = { codeName: 'MaintenanceTunnel', ranges: [ranges[0]], isVehicle: false } as FoxholeSceneV2AssetMetadata;
    const settings = { 'foxhole.ranges.supply': true, 'foxhole.ranges.selectionOnly': true };
    const nodes = renderFoxholeStructureRangeOverlays(asset, settings, { destroyed: false, packaged: false }, { range: 25 });
    assert.match(JSON.stringify(nodes), /"radius":800/);
    assert.ok(!JSON.stringify(nodes).includes('"radius":3200'));
    assert.deepEqual(renderFoxholeStructureRangeOverlays(asset, settings, { destroyed: false, packaged: false }, { range: 0 }), []);
    assert.deepEqual(renderFoxholeStructureRangeOverlays(asset, settings, { destroyed: true, packaged: false }, { range: 25 }), []);
});

test('the real tunnel renderer consumes the saved maintenance component', async () => {
    const { renderFoxholeSceneV2Entity } = await import('../src/scene-v2-renderers.ts');
    const entity: NixieComponentEntitySnapshotV1 = { entityId: 'tunnel', revision: 1, components: [
        { ownerId: 'nixie.foxhole-planner', componentId: 'asset', version: 1, definitionAvailable: true,
            data: { catalogId: 'foxhole.structures', assetId: 'maintenancetunnel' } },
        { ownerId: 'nixie.foxhole-planner', componentId: 'maintenance-supply', version: 1, definitionAvailable: true,
            data: { range: 17, exclusions: ['facility'] } },
    ] };
    const plan = renderFoxholeSceneV2Entity(entity, { contractVersion: 1, entities: [entity], settings: { 'foxhole.ranges.supply': true } });
    assert.match(JSON.stringify(plan), /"radius":544/);
    assert.ok(!JSON.stringify(plan).includes('"radius":3200'));
});

import { baseProviderRadii } from '../src/maintenance-supply.ts';
import { inspectFoxholeSceneV2Structure } from '../src/scene-v2-inspector.ts';
import assets from '#foxhole-scene-v2-assets';
import { readFileSync } from 'node:fs';
import { parseNixieInspectorResultV1, parseNixieInspectorProviderV1 } from '@nixiejs/extension-sdk/scene-v2';

test('base overlays, bounded inspector groups and upkeep use the same provider radius', () => {
    const manifest = JSON.parse(readFileSync(new URL('../nixie.extension.json', import.meta.url), 'utf8'));
    const provider = parseNixieInspectorProviderV1(manifest.contributes.inspectorProviders.find((p: { systemId: string }) => p.systemId === 'inspect.structure'));
    for (const [assetId, radius] of Object.entries(baseProviderRadii)) {
        assert.equal(provider.nearby?.radiusByValue?.radii[assetId], radius * 32);
        const appearance = { destroyed: false, packaged: false };
        for (const key of ['garrison', 'supply']) {
            const nodes = renderFoxholeStructureRangeOverlays(assets[assetId], { ['foxhole.ranges.' + key]: true,
                'foxhole.ranges.selectionOnly': false }, appearance);
            assert.ok(JSON.stringify(nodes).includes('"radius":' + radius * 32), assetId);
        }
        const subject = { entityId: 'base', revision: 1, components: [
            { ownerId: 'nixie.foxhole-planner', componentId: 'asset', version: 1, definitionAvailable: true,
                data: { assetId, catalogId: 'foxhole.structures' } },
        ] };
        const result = inspectFoxholeSceneV2Structure({ contractVersion: 1, subject, nearby: {
            origin: { x: 0, y: 0 }, truncated: false, entities: [], groups: [{ values: ['maintenancetunnel', false, false], count: 3 }],
        } } as Parameters<typeof inspectFoxholeSceneV2Structure>[0]);
        const tab = parseNixieInspectorResultV1(result).layout?.tabs.find(tab => tab.id === 'coverage');
        assert.deepEqual(tab?.readouts?.[0]?.rows.map(row => [row.label, row.value]), [
            ['Garrison Range', radius + ' m'], ['Supply Range', radius + ' m'],
        ]);
        assert.ok(JSON.stringify(tab).includes('x3'));
        const base = { ...tunnel, assetId };
        const neighbor = { ...tunnel, id: 'near', x: tunnel.x + radius * 32 };
        assert.equal(resolveFoxholeMaintenanceCoverage(base, [neighbor, { ...neighbor, id: 'far', x: neighbor.x + 1 }], {}).structures.length, 2);
    }
});

test('map coverage handles all town tiers, safe houses, relics, duplicates and destroyed markers', async () => {
    const { worldBaseCoverage } = await import('../src/maintenance-supply.ts');
    const sites = [35,45,56,57,58,99].map((iconType, index) => ({ iconType, x: index / 10, y: .2 }));
    assert.deepEqual(worldBaseCoverage([...sites, ...sites]).map(site => site.radius), [100,150,150,150,150]);
    assert.deepEqual(worldBaseCoverage([sites[0]!, { ...sites[0]!, flags: 4 }]), []);
});

test('offline King�s Cage provides town bases and safe houses without war data', async () => {
    const { worldBaseCoverage } = await import('../src/maintenance-supply.ts');
    const sites = JSON.parse(readFileSync(new URL('../../../packages/foxhole-world/runtime/base-sites.json', import.meta.url), 'utf8'));
    const markers = sites.kingscage.map(([iconType, x, z]: [number, number, number]) =>
        ({ iconType, x: .5 + x / 2184, y: .5 - z / 1890 }));
    const coverage = worldBaseCoverage(markers);
    assert.equal(coverage.filter(site => site.radius === 150).length, 3);
    assert.equal(coverage.filter(site => site.radius === 100).length, 4);
});

test('Supply immediately precedes Storage for tunnels and base providers', () => {
    for (const assetId of ['maintenancetunnel', ...Object.keys(baseProviderRadii)]) {
        const subject = { entityId: 'provider', revision: 1, components: [
            { ownerId: 'nixie.foxhole-planner', componentId: 'asset', version: 1, definitionAvailable: true,
                data: { assetId, catalogId: 'foxhole.structures' } },
            { ownerId: 'nixie.foxhole-planner', componentId: 'cargo', version: 1, definitionAvailable: true, data: {} },
        ] };
        const result = inspectFoxholeSceneV2Structure({ contractVersion: 1, subject } as Parameters<typeof inspectFoxholeSceneV2Structure>[0]);
        const tabs = result.layout?.tabs.map(tab => tab.label) ?? [];
        assert.ok(tabs.includes('Supply'), assetId);
        assert.equal(tabs[tabs.indexOf('Supply') + 1], 'Storage', assetId);
    }
});
