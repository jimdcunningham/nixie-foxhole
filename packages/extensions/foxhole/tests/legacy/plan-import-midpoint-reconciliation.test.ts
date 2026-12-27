import assert from 'node:assert/strict';
import test from 'node:test';
import { LegacyPlanImporter } from '../../app/plugins/foxhole/legacy/plan-importer.ts';
import { buildFoxholeItemCatalog, buildFoxholeStructureCatalog } from '../../app/plugins/foxhole/nixie/catalog.ts';
import { getFoxholeManifest } from '../../app/plugins/foxhole/nixie/manifest.ts';
import { resolveConnectorSocketSnapStemRotation } from '../../app/plugins/foxhole/nixie/spline-connector.ts';
import { resolveFoxholeConnectorDisplaySockets } from '../../../../../extensions/foxhole-planner/src/scene-v2-connector-socket-overlays.ts';
import type { FoxholeSplineConnectorState } from '../../app/plugins/foxhole/nixie/spline-connector.ts';
import type { LegacyPlanSave } from '../../app/plugins/foxhole/legacy/plan-types.ts';
import { resolveFoxholeBuildSocketPosition } from '../../app/plugins/foxhole/nixie/structure-socket-resolution.ts';
import { resolveFacilityPipeSideSocketsFromPath } from '../../app/plugins/foxhole/nixie/connector-side-sockets.ts';
import { resolveLegacyPlanSocketName } from '../../app/plugins/foxhole/legacy/plan-socket-id-map.ts';
import { convertNixieSceneV1ToV2 } from '#nixie-internal/desktop-extensions/scene-v2-conversion.ts';
import { convertFoxholeSceneV1NodeToV2 } from '../../app/plugins/foxhole/nixie/scene-v2-conversion.ts';
import { railPathSocket } from '../../../../../extensions/foxhole-planner/src/rail-path-sockets.ts';
import assets from '../../../../../extensions/foxhole-planner/src/scene-v2-assets-node.ts';
import { resolveFoxholeSceneV2SplineAttachments } from '../../../../../extensions/foxhole-planner/src/scene-v2-attachments.ts';
import { sampleFoxholeSceneV2Connector } from '../../../../../extensions/foxhole-planner/src/scene-v2-connector-path.ts';
import type { FoxholeSceneV2SplineConnectorData } from '../../../../../extensions/foxhole-planner/src/scene-v2-spline-connectors.ts';

const manifest = getFoxholeManifest('/foxhole/assets/');
const structureCatalog = buildFoxholeStructureCatalog(manifest);
const itemCatalog = buildFoxholeItemCatalog(manifest);

for (const key of ['rail_large_gauge', 'rail_small_gauge']) {
    test(`selects ${key} from full deck coverage after positioning, regardless of input order`, async () => {
        const prefix = key === 'rail_large_gauge' ? 'railtrackspline' : 'smallrailtrackspline';
        const rail = (id: number, x: number, y: number, length: number) => ({
            id, key, x, y, rotation: 0, z: 99, layer: 1,
            bezier: [{ x: 0, y: 0, rotation: 180 }, { x: length, y: 0, rotation: 0 }],
        });
        const slab = (id: number, x: number, y: number) => ({ id, key: 'foundation_2x2', x, y, rotation: 90, layer: 2 });
        const result = await new LegacyPlanImporter({ structureCatalog, itemCatalog }).importSave({
            version: '1.0.5',
            entities: [
                rail(1, -100, 0, 200), // fully supported
                { ...rail(2, 0, 1000, 300), name: 'Transition' },
                rail(3, 0, 2000, 640), // both ends supported, open middle
                rail(4, 0, 3000, 320), // narrow seam
                rail(5, -100, 4000, 200),
                slab(6, 0, 0), slab(7, 0, 1000), slab(8, 0, 2000), slab(9, 640, 2000),
                slab(10, 0, 3000), slab(11, 336, 3000), { ...slab(12, 0, 4000), blueprint: true },
            ],
        });
        const scene = convertNixieSceneV1ToV2(result.boardSnapshots, { nodeConverters: [convertFoxholeSceneV1NodeToV2] });
        const paths = scene.content.entities.flatMap(e => e.components.filter(c => c.componentId === 'spline-connector').map(c => c.data));
        const expected = ['foundation', 'biarc', 'biarc', 'foundation', 'biarc'].map(suffix => prefix + suffix);
        assert.deepEqual(paths.map(p => p.foxholeKey), expected);
        assert.deepEqual(result.stubDocument.nodes.slice(0, 5).map(n => n.resolvedKey), expected);
        assert.equal(result.boardSnapshots[1]?.key, 'Transition');
        const height = paths[0]!.startZ;
        assert.ok(typeof height === 'number' && height > 0 && height !== 99);
        assert.deepEqual(paths.map(p => [p.startZ, p.endZ]), [
            [height, height], [height, undefined], [height, height], [height, height], [undefined, undefined],
        ]);
    });

    test(`uses the height of a sloping ${key} junction even above a deck`, async () => {
        const result = await new LegacyPlanImporter({ structureCatalog, itemCatalog }).importSave({
            version: '1.0.5',
            entities: [
                { id: 1, key, x: 0, y: 0, rotation: 0, bezier: [{ x: 0, y: 0, rotation: 180 }, { x: 600, y: 0, rotation: 0 }],
                    connections: { 2: { 2: 0 } } },
                { id: 2, key, x: 240, y: 0, rotation: 0, bezier: [{ x: 0, y: 0, rotation: 180 }, { x: 180, y: 60, rotation: 0 }],
                    connections: { 0: { 1: 2 } } },
                { id: 3, key: 'foundation_2x2', x: 0, y: 0, rotation: 0 },
                { id: 4, key: 'foundation_2x2', x: 320, y: 0, rotation: 0 },
            ],
        });
        const branch = result.boardSnapshots[1]!.state;
        assert.match(String(branch.foxholeKey), /biarc$/);
        assert.ok(typeof branch.startZ === 'number' && typeof branch.endZ === 'number'
            && branch.startZ > 0 && branch.startZ < branch.endZ);
    });

    test(`restores a recorded ${key} branch as a reciprocal rail-path junction`, async () => {
        const result = await new LegacyPlanImporter({ structureCatalog, itemCatalog }).importSave({
            version: '1.0.5',
            entities: [
                { id: 1, key, x: 0, y: 0, rotation: 0, bezier: [{ x: 0, y: 0, rotation: 180 }, { x: 600, y: 0, rotation: 0 }],
                    connections: { 2: { 2: 0 } } },
                { id: 2, key, x: 240, y: 0, rotation: 0, bezier: [{ x: 0, y: 0, rotation: 180 }, { x: 240, y: 120, rotation: 0 }],
                    connections: { 0: { 1: 2 } } },
                { id: 3, key, x: 360, y: 0, rotation: 0, bezier: [{ x: 0, y: 0, rotation: 180 }, { x: 240, y: 120, rotation: 0 }] },
            ],
        });
        const state = (id: number) => result.boardSnapshots.find(row => row.id === `legacy-${id}`)!.state as FoxholeSplineConnectorState;
        const [station] = Object.keys(state(1).socketAttachments ?? {});
        assert.match(station ?? '', /^RailPath-\d+-f$/);
        assert.deepEqual(state(1).socketAttachments?.[station!], { nodeId: 'legacy-2', socketName: 'BackSocket' });
        assert.deepEqual(state(2).startAttachment, { nodeId: 'legacy-1', socketName: station });
        assert.equal(state(3).startAttachment, undefined);
        assert.equal(result.report.unresolvedSocketFindings.length, 0);
        const scene = convertNixieSceneV1ToV2(result.boardSnapshots, { nodeConverters: [convertFoxholeSceneV1NodeToV2] });
        const [host, spur] = scene.content.entities;
        const links = host?.components.find(component => component.componentId === 'socket-attachments')?.data.attachments;
        const mainSpline = host?.components.find(component => component.componentId === 'spline-connector')?.data as unknown as FoxholeSceneV2SplineConnectorData;
        const spline = spur?.components.find(component => component.componentId === 'spline-connector')?.data;
        assert.deepEqual(links, [{ localSocketName: station, targetEntityId: spur?.entityId, targetSocketName: 'BackSocket' }]);
        assert.equal(spline?.startAttachmentNodeId, host?.entityId);
        assert.equal(spline?.startAttachmentSocketName, station);
        const socket = railPathSocket(mainSpline.foxholeKey, sampleFoxholeSceneV2Connector(mainSpline), station!);
        assert.ok(socket);
        const actual = worldPoint(state(1), socket), branchStart = worldPoint(state(2), state(2).start);
        assert.ok(Math.hypot(actual.x - branchStart.x, actual.y - branchStart.y) < 0.1);
    });

    test(`restores a ${key} branch joining at its end without reversing its tangent`, async () => {
        for (const direction of [1, -1]) {
            // Both branches end at world (0, 360) on a north-south main line.
            const result = await new LegacyPlanImporter({ structureCatalog, itemCatalog }).importSave({
                version: '1.0.5',
                entities: [
                    { id: 1, key, x: 0, y: 0, rotation: 90, bezier: [{ x: 0, y: 0, rotation: 180 }, { x: 600, y: 0, rotation: 180 }],
                        connections: { 2: { 2: 1 } } },
                    { id: 2, key, x: 120, y: 360 - direction * 240, rotation: direction * 90,
                        bezier: [{ x: 0, y: 0, rotation: 180 }, { x: 240, y: direction * 120, rotation: 180 }],
                        connections: { 1: { 1: 2 } } },
                ],
            });
            const scene = convertNixieSceneV1ToV2(result.boardSnapshots, { nodeConverters: [convertFoxholeSceneV1NodeToV2] });
            const entities = scene.content.entities.map(entity => ({ ...entity, revision: 1,
                components: entity.components.map(component => ({ ...component, definitionAvailable: true })) }));
            const [host, spur] = entities;
            const data = spur!.components.find(component => component.componentId === 'spline-connector')!.data as unknown as FoxholeSceneV2SplineConnectorData;
            assert.equal(data.endAttachmentNodeId, host!.entityId);
            assert.equal(data.endAttachmentSocketName, direction === 1 ? 'RailPath-6000-b' : 'RailPath-6000-f');
            // Perturb the endpoint so ignoring the attachment cannot pass.
            const resolved = resolveFoxholeSceneV2SplineAttachments(spur!, { ...data, endX: 0, endRotation: Math.PI },
                { contractVersion: 1, entities }, assets);
            assert.ok(Math.hypot(resolved.endX - 240, resolved.endY - direction * 120) < .1);
            assert.ok(Math.cos(resolved.endRotation - data.endRotation) > .9999);
        }
    });
}

test('recorded branches retain their fraction when a legacy cubic becomes a wider rail arc', async () => {
    // A semicircle of radius 400 passes through (400, -400). Its legacy cubic
    // passed through (240, -400), well outside the direct projection tolerance.
    const result = await new LegacyPlanImporter({ structureCatalog, itemCatalog }).importSave({
        version: '1.0.5',
        entities: [
            { id: 1, key: 'rail_small_gauge', x: 0, y: 0, rotation: 0,
                bezier: [{ x: 0, y: 0, rotation: 180 }, { x: 0, y: -800, rotation: 0 }],
                connections: { 2: { 2: 0 }, 3: { 3: 0 } } },
            ...[240, 80].map((x, i) => ({ id: i + 2, key: 'rail_small_gauge', x, y: -400, rotation: 90,
                bezier: [{ x: 0, y: 0, rotation: 180 }, { x: 200, y: 0, rotation: 180 }],
                connections: { 0: { 1: i + 2 } } })),
        ],
    });
    const [main, linked, distant] = result.boardSnapshots.map(row => row.state as FoxholeSplineConnectorState);
    const station = linked!.startAttachment?.socketName;
    assert.equal(station, 'RailPath-5000-b');
    assert.equal(main!.socketAttachments?.[station!]?.nodeId, 'legacy-2');
    assert.equal(distant!.startAttachment, undefined);
});

function worldPoint(state: FoxholeSplineConnectorState, local: { x: number; y: number; }) {
    const cos = Math.cos(state.rotation);
    const sin = Math.sin(state.rotation);
    return { x: state.x + local.x * cos - local.y * sin, y: state.y + local.x * sin + local.y * cos };
}

function displayedSide(pipe: FoxholeSplineConnectorState) {
    const data = { ...pipe, blueprint: false,
        startX: pipe.start.x, startY: pipe.start.y, startRotation: pipe.start.rotation, startHandleLength: pipe.start.handleLength,
        endX: pipe.end.x, endY: pipe.end.y, endRotation: pipe.end.rotation, endHandleLength: pipe.end.handleLength };
    const side = resolveFoxholeConnectorDisplaySockets(data, assets[pipe.foxholeKey]!).find(entry => entry.socket.name === 'RightSocket');
    assert.ok(side);
    return side;
}

test('legacy pipe side IDs retain their physical side in Nixie', () => {
    const sockets = resolveFacilityPipeSideSocketsFromPath({
        points: [{ x: 0, y: 0 }, { x: 100, y: 0 }],
        lengths: [0, 100],
        totalLength: 100,
    }, assets.facilitypipe!.connector!.sideSockets!);
    // The legacy IDs refer to the positive and negative normal, respectively.
    for (const key of ['pipeline', 'pipeline_insulation']) {
        for (const [id, legacyY] of [[1, 4.8], [2, -4.8]] as const) {
            const name = resolveLegacyPlanSocketName(key, id);
            const socket = sockets.find(candidate => candidate.name === name);
            assert.ok(socket);
            assert.ok(Math.abs(socket.y - legacyY) < 1e-9, `${key} socket ${id} mapped to the opposite side`);
        }
    }
});

test('repositions an underground pipe endpoint connected to a ground pipe midpoint', async () => {
    const save: LegacyPlanSave = {
        version: '1.0.5',
        entities: [
            { id: 11, key: 'pipeline', x: 230.936, y: -5.547, rotation: 0, layer: 0, sortOffset: 7,
                bezier: [{ x: 0, y: 0, rotation: 180 }, { x: 1.064, y: 132.878, rotation: 0 }],
                connections: { 1: { 12: 1 } } },
            { id: 12, key: 'pipeline_underground', x: 166.936, y: -149.547, rotation: 0, layer: 0, sortOffset: 6,
                bezier: [{ x: 0, y: 0, rotation: 180 }, { x: 91, y: 211, rotation: 179.541 }],
                connections: { 1: { 11: 1 } } },
        ],
    };
    const result = await new LegacyPlanImporter({ structureCatalog, itemCatalog }).importSave(save);
    const pipe = result.boardSnapshots.find(snapshot => snapshot.id === 'legacy-11')?.state as FoxholeSplineConnectorState;
    const underground = result.boardSnapshots.find(snapshot => snapshot.id === 'legacy-12')?.state as FoxholeSplineConnectorState;
    assert.ok(pipe && underground);

    const side = displayedSide(pipe);
    const target = worldPoint(pipe, side);
    assert.deepEqual(underground.socketAttachments?.FrontSocket, { nodeId: 'legacy-11', socketName: 'RightSocket' });
    const actual = worldPoint(underground, underground.end);
    assert.ok(Math.hypot(target.x - actual.x, target.y - actual.y) < 0.75,
        `underground pipe endpoint is ${Math.hypot(target.x - actual.x, target.y - actual.y).toFixed(3)} px from pipe side socket`);
});

test('an isolated valve follows the authored side offset without moving the pipe', async () => {
    const result = await new LegacyPlanImporter({ structureCatalog, itemCatalog }).importSave({
        version: '1.0.5',
        entities: [
            { id: 1, key: 'pipeline_valve', x: 160, y: 9.5, rotation: 90, connections: { 0: { 2: 1 } } },
            { id: 2, key: 'pipeline', x: 0, y: 0, rotation: 0, connections: { 1: { 1: 0 } },
                bezier: [{ x: 0, y: 0, rotation: 180 }, { x: 320, y: 0, rotation: 180 }] },
        ],
    });
    const [valve, pipe] = result.boardSnapshots.map(row => row.state as FoxholeSplineConnectorState);
    assert.deepEqual([pipe!.x, pipe!.y, pipe!.end.x, pipe!.end.y], [0, 0, 320, 0]);
    assert.ok(Math.hypot(valve!.x - 160, valve!.y - 4.8) < 1e-6);
    assert.deepEqual(valve!.socketAttachments?.BackSocket, { nodeId: 'legacy-2', socketName: 'RightSocket' });
    assert.equal(result.report.unresolvedSocketFindings.length, 0);
});

test('a rigid overhead span supplies the heading of the ground pipe and its side branch', async () => {
    const result = await new LegacyPlanImporter({ structureCatalog, itemCatalog }).importSave({
        version: '1.0.5',
        entities: [
            { id: 1, key: 'stationary_harvester_coal', x: 0, y: -100, rotation: 0, connections: { 0: { 2: 0 } } },
            { id: 2, key: 'pipeline_overhead', x: 0, y: 0, rotation: 0, width: 320,
                connections: { 0: { 1: 0 }, 1: { 3: 0 } } },
            { id: 3, key: 'pipeline', x: 320, y: 0, rotation: 0, connections: { 0: { 2: 1 }, 1: { 4: 0 } },
                bezier: [{ x: 0, y: 0, rotation: 180 }, { x: 240, y: 100, rotation: 180 }] },
            { id: 4, key: 'pipeline', x: 440, y: 70, rotation: 90, connections: { 0: { 3: 1 } },
                bezier: [{ x: 0, y: 0, rotation: 180 }, { x: 160, y: 0, rotation: 180 }] },
        ],
    });
    const state = (id: number) => result.boardSnapshots.find(row => row.id === 'legacy-' + id)!.state as FoxholeSplineConnectorState;
    const overhead = state(2), main = state(3), branch = state(4);
    const heading = Math.atan2(overhead.end.y - overhead.start.y, overhead.end.x - overhead.start.x);
    assert.ok(Math.abs(heading) > 0.01);
    assert.ok(Math.abs(main.start.rotation - heading) < 1e-6);
    const target = worldPoint(main, displayedSide(main)), actual = worldPoint(branch, branch.start);
    assert.ok(Math.hypot(target.x - actual.x, target.y - actual.y) < 1e-6);
    assert.equal(result.report.unresolvedSocketFindings.length, 0);
});

test('a valve follows a branch after both the main pipe and its outlet settle', async () => {
    const entities: NonNullable<LegacyPlanSave['entities']> = [
        { id: 1, key: 'stationary_harvester_coal', x: 0, y: 0, rotation: 0, connections: { 0: { 2: 0 } } },
        { id: 2, key: 'pipeline', x: 100, y: 100, rotation: 0,
            bezier: [{ x: 0, y: 0, rotation: 180 }, { x: 320, y: 0, rotation: 0 }],
            connections: { 0: { 1: 0 }, 1: { 3: 0 } } },
        { id: 3, key: 'pipeline', x: 100, y: 150, rotation: 45,
            bezier: [{ x: 0, y: 0, rotation: 180 }, { x: 240, y: 120, rotation: 0 }],
            connections: { 0: { 2: 1 }, 1: { 4: 0 }, 3: { 5: 0 } } },
        { id: 4, key: 'pipeline_valve', x: 150, y: 250, rotation: 0, connections: { 0: { 3: 1 } } },
        { id: 5, key: 'stationary_harvester_coal', x: 400, y: 500, rotation: 0, connections: { 0: { 3: 3 } } },
    ];
    const importer = new LegacyPlanImporter({ structureCatalog, itemCatalog });
    for (const rows of [entities, [...entities].reverse()]) {
        const result = await importer.importSave({ version: '1.0.5', entities: rows });
        const state = (id: number) => result.boardSnapshots.find(row => row.id === 'legacy-' + id)!.state as FoxholeSplineConnectorState;
        const main = state(2), branch = state(3), valve = state(4);
        const target = worldPoint(main, displayedSide(main)), actual = worldPoint(branch, branch.start);
        assert.ok(Math.hypot(target.x - actual.x, target.y - actual.y) < 1e-6);
        const position = worldPoint(branch, displayedSide(branch));
        assert.ok(Math.hypot(position.x - valve.x, position.y - valve.y) < 1e-6);
        assert.deepEqual(valve.socketAttachments?.BackSocket, { nodeId: 'legacy-3', socketName: 'RightSocket' });
        assert.equal(result.report.unresolvedSocketFindings.length, 0);
    }
});

test('aligns imported power-line endpoints to fixed power sockets', async () => {
    const result = await new LegacyPlanImporter({ structureCatalog, itemCatalog }).importSave({
        version: '1.0.5',
        entities: [
            { id: 1, key: 'power_box', x: 0, y: 0, rotation: 0, connections: { 0: { 2: 0 } } },
            { id: 2, key: 'power_line', x: 100, y: 0, rotation: 0,
                bezier: [{ x: 0, y: 0, rotation: 180 }, { x: 100, y: 0, rotation: 0 }],
                connections: { 0: { 1: 0 }, 1: { 3: 0 } } },
            { id: 3, key: 'power_box', x: 250, y: 0, rotation: 0, connections: { 0: { 2: 1 } } },
        ],
    });
    const box = result.boardSnapshots.find(snapshot => snapshot.id === 'legacy-1')?.state as { x: number; y: number; foxholeKey: string; };
    const line = result.boardSnapshots.find(snapshot => snapshot.id === 'legacy-2')?.state as FoxholeSplineConnectorState;
    const socket = structureCatalog.structureByKey[box.foxholeKey]?.buildSockets.find(candidate => candidate.name === 'PowerSocket');
    assert.ok(box && line && socket);
    const position = resolveFoxholeBuildSocketPosition(socket)!;
    const target = { x: box.x + position.x * 0.32, y: box.y + position.y * 0.32 };
    const actual = worldPoint(line, line.start);
    assert.ok(Math.hypot(target.x - actual.x, target.y - actual.y) < 0.75);
    assert.deepEqual(line.startAttachment, { nodeId: 'legacy-1', socketName: 'PowerSocket' });
    const otherBox = result.boardSnapshots.find(snapshot => snapshot.id === 'legacy-3')?.state as { x: number; y: number; };
    const otherTarget = { x: otherBox.x + position.x * 0.32, y: otherBox.y + position.y * 0.32 };
    const otherActual = worldPoint(line, line.end);
    assert.ok(Math.hypot(otherTarget.x - otherActual.x, otherTarget.y - otherActual.y) < 0.75);
    assert.deepEqual(line.endAttachment, { nodeId: 'legacy-3', socketName: 'PowerSocket' });
});

test('disconnects an impossible pipe side link while keeping fixed structures in place', async () => {
    const result = await new LegacyPlanImporter({ structureCatalog, itemCatalog }).importSave({
        version: '1.0.5',
        entities: [
            { id: 1, key: 'stationary_harvester_coal', x: 0, y: 0, rotation: 0, connections: { 0: { 4: 0 } } },
            { id: 2, key: 'stationary_harvester_coal', x: 200, y: 0, rotation: 0, connections: { 0: { 4: 3 } } },
            { id: 3, key: 'stationary_harvester_coal', x: 1000, y: 0, rotation: 0, connections: { 0: { 4: 1 } } },
            { id: 4, key: 'pipeline', x: 0, y: 0, rotation: 0,
                bezier: [{ x: 0, y: 0, rotation: 180 }, { x: 200, y: 0, rotation: 0 }],
                connections: { 0: { 1: 0 }, 3: { 2: 0 }, 1: { 3: 0 } } },
        ],
    });
    for (const id of [1, 2, 3]) {
        const state = result.boardSnapshots.find(snapshot => snapshot.id === `legacy-${id}`)?.state as { socketAttachments?: Record<string, unknown>; };
        if (id === 3) {
            assert.deepEqual(state.socketAttachments, {});
        } else {
            assert.ok(state.socketAttachments?.PipeInput0);
        }
    }
    assert.equal(result.boardSnapshots.find(snapshot => snapshot.id === 'legacy-4')?.state.socketAttachments?.RightSocket, undefined);
    assert.equal(result.report.unresolvedSocketFindings.at(-1)?.reason, 'misaligned_after_import');
    assert.equal(result.report.hasReportableFindings, true);
    assert.equal(result.report.issueCount, 1);
});

test('leaves unrelated structural links to their existing import rules', async () => {
    const result = await new LegacyPlanImporter({ structureCatalog, itemCatalog }).importSave({
        version: '1.0.5',
        entities: [
            { id: 1, key: 'stationary_harvester_coal', x: 0, y: 0, rotation: 0, connections: { 0: { 2: 0 } } },
            { id: 2, key: 'stationary_harvester_coal', x: 200, y: 0, rotation: 0, connections: { 0: { 1: 0 } } },
        ],
    });
    assert.deepEqual(result.boardSnapshots.find(snapshot => snapshot.id === 'legacy-1')?.state.socketAttachments?.PipeInput0,
        { nodeId: 'legacy-2', socketName: 'PipeInput0' });
    assert.equal(result.report.unresolvedSocketFindings.length, 0);
});

test('cascades a pipe-side correction through connected small structures', async () => {
    const entities: NonNullable<LegacyPlanSave['entities']> = [
        { id: 1, key: 'stationary_harvester_coal', x: 0, y: 0, rotation: 0, connections: { 0: { 2: 0 } } },
        { id: 2, key: 'pipeline', x: 100, y: 100, rotation: 0,
            bezier: [{ x: 0, y: 0, rotation: 180 }, { x: 200, y: 0, rotation: 0 }],
            connections: { 0: { 1: 0 }, 1: { 3: 0 } } },
        { id: 3, key: 'pipeline_valve', x: 0, y: 200, rotation: 0,
            connections: { 0: { 2: 1 }, 1: { 4: 0 } } },
        { id: 4, key: 'pipeline_valve', x: 0, y: 250, rotation: 0,
            connections: { 0: { 3: 1 } } },
    ];
    const importer = new LegacyPlanImporter({ structureCatalog, itemCatalog });
    const result = await importer.importSave({ version: '1.0.5', entities });
    const baseline = await importer.importSave({ version: '1.0.5', entities: entities.map(entity => ({ ...entity, connections: {} })) });
    const state = (id: number, snapshots = result.boardSnapshots) => snapshots.find(snapshot => snapshot.id === `legacy-${id}`)?.state as FoxholeSplineConnectorState;
    const firstValve = state(3);
    const secondValve = state(4);
    assert.ok(Math.hypot(firstValve.x - state(3, baseline.boardSnapshots).x,
        firstValve.y - state(3, baseline.boardSnapshots).y) > 1);
    assert.ok(Math.hypot(secondValve.x - state(4, baseline.boardSnapshots).x,
        secondValve.y - state(4, baseline.boardSnapshots).y) > 1);
    const firstFront = structureCatalog.structureByKey[firstValve.foxholeKey]?.buildSockets.find(socket => socket.name === 'FrontSocket');
    const secondBack = structureCatalog.structureByKey[secondValve.foxholeKey]?.buildSockets.find(socket => socket.name === 'BackSocket');
    assert.ok(firstFront && secondBack);
    const firstPosition = resolveFoxholeBuildSocketPosition(firstFront);
    const secondPosition = resolveFoxholeBuildSocketPosition(secondBack);
    assert.ok(firstPosition && secondPosition);
    const firstWorld = worldPoint(firstValve, { x: firstPosition.x * 0.32, y: firstPosition.y * 0.32 });
    const secondWorld = worldPoint(secondValve, { x: secondPosition.x * 0.32, y: secondPosition.y * 0.32 });
    assert.ok(Math.hypot(firstWorld.x - secondWorld.x, firstWorld.y - secondWorld.y) < 0.75);
    assert.deepEqual(secondValve.socketAttachments?.BackSocket, { nodeId: 'legacy-3', socketName: 'FrontSocket' });
    assert.equal(result.report.unresolvedSocketFindings.length, 0);
});

test('keeps a facility fixed while cascading a corrected pipe midpoint through a valve', async () => {
    const entities: NonNullable<LegacyPlanSave['entities']> = [
        { id: 45, key: 'stationary_harvester_coal', x: 0, y: 0, rotation: 0, connections: { 0: { 13: 0 } } },
        { id: 13, key: 'pipeline', x: 100, y: 100, rotation: 0,
            bezier: [{ x: 0, y: 0, rotation: 180 }, { x: 200, y: 0, rotation: 0 }],
            connections: { 0: { 45: 0 }, 1: { 49: 0 } } },
        { id: 49, key: 'pipeline_valve', x: 0, y: 200, rotation: 0, connections: { 0: { 13: 1 }, 1: { 53: 3 } } },
        { id: 53, key: 'pipeline', x: 150, y: 250, rotation: 0,
            bezier: [{ x: 0, y: 0, rotation: 180 }, { x: 140, y: 0, rotation: 0 }],
            connections: { 3: { 49: 1 } } },
    ];
    const importer = new LegacyPlanImporter({ structureCatalog, itemCatalog });
    const result = await importer.importSave({ version: '1.0.5', entities });
    const baseline = await importer.importSave({ version: '1.0.5', entities: entities.map(entity => ({ ...entity, connections: {} })) });
    const state = (id: number, snapshots = result.boardSnapshots) => snapshots.find(snapshot => snapshot.id === `legacy-${id}`)?.state as FoxholeSplineConnectorState;
    const factory = state(45);
    const valve = state(49);
    const pipe = state(13);
    const branch = state(53);
    assert.ok(factory && valve && pipe && branch);
    assert.deepEqual({ x: factory.x, y: factory.y }, { x: state(45, baseline.boardSnapshots).x, y: state(45, baseline.boardSnapshots).y });
    assert.ok(Math.hypot(valve.x - state(49, baseline.boardSnapshots).x, valve.y - state(49, baseline.boardSnapshots).y) > 1,
        'valve should follow the corrected midpoint instead of staying at its legacy position');
    const side = displayedSide(pipe);
    const sideWorld = worldPoint(pipe, side);
    assert.ok(Math.hypot(sideWorld.x - valve.x, sideWorld.y - valve.y) < 0.75);
    assert.ok(valve.socketAttachments?.BackSocket);
    const valveBack = structureCatalog.structureByKey[valve.foxholeKey]?.buildSockets.find(socket => socket.name === 'BackSocket');
    assert.ok(valveBack);
    const facingError = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b - Math.PI), Math.cos(a - b - Math.PI)));
    assert.ok(facingError(pipe.rotation + side.rotation, valve.rotation + (Number(valveBack.rotation ?? 0) * Math.PI / 180)) < 1e-3,
        'the moved valve should rotate so its back socket faces the pipe midpoint');
    assert.ok(branch.socketAttachments?.FrontSocket);
    const valveFront = structureCatalog.structureByKey[valve.foxholeKey]?.buildSockets.find(socket => socket.name === 'FrontSocket');
    assert.ok(valveFront);
    const frontPosition = resolveFoxholeBuildSocketPosition(valveFront);
    assert.ok(frontPosition);
    const frontWorld = worldPoint(valve, { x: frontPosition.x * 0.32, y: frontPosition.y * 0.32 });
    const branchWorld = worldPoint(branch, branch.end);
    assert.ok(Math.hypot(frontWorld.x - branchWorld.x, frontWorld.y - branchWorld.y) < 0.75,
        'the branch pipe should follow the moved valve');
    assert.ok(facingError(valve.rotation + (Number(valveFront.rotation ?? 0) * Math.PI / 180),
        resolveConnectorSocketSnapStemRotation('end', branch.end.rotation, branch.rotation, branch.foxholeKey)) < 1e-3,
    'the branch pipe handle should turn to face the valve socket');
    assert.equal(result.report.unresolvedSocketFindings.length, 0);
});
