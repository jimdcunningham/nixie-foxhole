import assert from 'node:assert/strict';
import test from 'node:test';
import * as PIXI from 'pixi.js';
import assets from '../../../../../extensions/foxhole-planner/src/scene-v2-assets-node.ts';
import { renderFoxholeConnectorGuides, sampleFoxholeConnectorGuide, allowsFoxholeConnectorGuideRotation } from '../../../../../extensions/foxhole-planner/src/scene-v2-connector-guides.ts';
import { resolveFoxholeConnectorDisplaySockets, renderFoxholeConnectorSocketOverlays } from '../../../../../extensions/foxhole-planner/src/scene-v2-connector-socket-overlays.ts';
import { NixieExtensionRenderPlanHost } from '../../../../nixie/app/plugins/nixie/scene-v2/render-plan-host.ts';
import { composeNixieSceneV2RenderPlans } from '../../../../nixie/desktop-extensions/scene-v2-render-plan-composition.ts';
import { renderDiagramRoute } from '../../../../../extensions/scene-v2-diagram/src/scene-v2.ts';

import { createFoxholeSceneV2SplineProductData } from '../../../../../extensions/foxhole-planner/src/scene-v2-connector-products.ts';
import type { FoxholeSceneV2SplineConnectorData } from '../../../../../extensions/foxhole-planner/src/scene-v2-spline-connectors.ts';
import { resolveFacilityPipeSideSocketsFromPath } from '../../../../../extensions/foxhole-planner/src/connector-side-sockets.ts';

const close = (a: number, b: number, label: string) => assert.ok(Math.abs(a - b) < 1e-6, label + ': ' + a + ' != ' + b);
const product = (key: string) => createFoxholeSceneV2SplineProductData(key, assets[key]!.connector!) as unknown as FoxholeSceneV2SplineConnectorData;

test('catalog connector guides follow the span and keep their actual endpoint and rotation handles', () => {
    let cases = 0;
    for (const [key, asset] of Object.entries(assets)) {
        if (!asset.connector?.spline) continue;
        const initial = product(key);
        for (const curveT of [0, 0.5, 1]) {
            const data = { ...initial, curveT, endX: (initial.minLength + initial.maxLength) / 2 };
            const path = sampleFoxholeConnectorGuide(data, asset);
            close(path.points[0]!.x, 0, key);
            close(path.points.at(-1)!.x, data.endX, key);
            for (const point of path.points) close(point.y, 0, key);
            const group = renderFoxholeConnectorGuides(data, asset)[0]!;
            assert.deepEqual(group.presentation, { contractVersion: 1, selectionOnly: true, excludeFromBounds: true });
            assert.ok(group.kind === 'group');
            const handles = group.children[1]!;
            assert.ok(handles.kind === 'graphics');
            const circles = handles.commands.filter(command => command.op === 'circle');
            assert.deepEqual(circles.filter(circle => circle.radius === 7).map(circle => [circle.x, circle.y]), [[0, 0], [data.endX, 0]]);
            const rotations = allowsFoxholeConnectorGuideRotation(data, asset);
            assert.equal(circles.length, rotations ? 4 : 2, key);
            if (rotations) {
                const [start, end] = circles.filter(circle => circle.radius === 6);
                close(start!.x, 36, key);
                close(Math.hypot(end!.x - data.endX, end!.y), 36, key);
            }
            cases++;
        }
    }
    assert.ok(cases > 27);
});

test('free rail guides are circular and the receiving socket follows the endpoint tangent', () => {
    for (const key of ['railtrackspline', 'smallrailtrackspline']) {
        const data = product(key), asset = assets[key]!;
        const radius = data.minRadius * 1.5;
        const angle = Math.PI / 3;
        Object.assign(data, { endX: radius * Math.sin(angle), endY: radius * (1 - Math.cos(angle)), endRotation: 0 });
        const group = renderFoxholeConnectorGuides(data, asset)[0]!;
        assert.ok(group.kind === 'group');
        const stem = group.children[0]!;
        assert.ok(stem.kind === 'graphics');
        const points = stem.commands.filter(command => command.op === 'line-to');
        assert.ok(points.length > 2);
        for (const point of points) close(Math.hypot(point.x, point.y - radius), radius, key);
        const front = resolveFoxholeConnectorDisplaySockets(data, asset).find(socket => socket.endpoint === 'end')!;
        close(front.rotation, angle, key);
    }
});

test('surface pipe sockets stay on the authored cross-section through each bend setting', () => {
    const asset = assets.facilitypipe!;
    for (const curveT of [0, 0.5, 1]) {
        const data = { ...product('facilitypipe'), endX: 480, endY: 128, startZ: 10, endZ: 70, curveT };
        const path = sampleFoxholeConnectorGuide(data, asset);
        // Parallel end tangents give a symmetric path with a straight central run.
        const sides = resolveFoxholeConnectorDisplaySockets(data, asset).filter(point => point.endpoint === 'side');
        assert.deepEqual(sides.map(point => point.socket.name), ['LeftSocket', 'RightSocket']);
        const [left, right] = sides;
        close((left!.x + right!.x) / 2, 240, 'midpoint x');
        close((left!.y + right!.y) / 2, 64, 'midpoint y');
        for (const point of sides) {
            close(point.x, 240 + 4.8 * Math.cos(point.rotation), point.socket.name);
            close(point.y, 64 + 4.8 * Math.sin(point.rotation), point.socket.name);
            close(point.z, 40, point.socket.name);
            assert.equal(point.kind, 'pipe');
            assert.equal(point.flow, 'bidirectional');
            assert.equal(point.socket.socketTags[0]!.mask, 16779264);
        }
        const center = path.points.findIndex((_, i) => path.lengths[i]! >= path.totalLength / 2);
        const a = path.points[center - 1]!, b = path.points[center]!;
        close(left!.rotation, Math.atan2(b.y - a.y, b.x - a.x) - Math.PI / 2, 'left facing');
        close(right!.rotation, left!.rotation + Math.PI, 'right facing');
    }
});

test('socket station, translation, height and yaw are independent of sprite dimensions', () => {
    const path = { points: [{ x: 0, y: 0 }, { x: 0, y: 100 }], lengths: [0, 100], totalLength: 100 };
    const [side] = resolveFacilityPipeSideSocketsFromPath(path, [
        { name: 'branch', distance: 0.25, x: 2, y: -3, z: 5, rotation: -Math.PI / 4 },
    ], 20, 60);
    close(side!.x, 3, 'x');
    close(side!.y, 27, 'y');
    close(side!.z, 35, 'z');
    close(side!.rotation, Math.PI / 4, 'yaw');
    assert.deepEqual(resolveFacilityPipeSideSocketsFromPath(path, []), []);
});

test('utility overlays exclude occupied ports and preserve straight-span headings', () => {
    const settings = { 'foxhole.debug.structure.powerSockets': true, 'foxhole.debug.structure.pipeSockets': true };
    for (const key of ['powerline', 'facilitypipe', 'facilitypipeunderground', 'facilitypipeoverhead', 'fieldbridge']) {
        const asset = assets[key]!, data = { ...product(key), endX: 240, endY: 90 };
        const sockets = resolveFoxholeConnectorDisplaySockets(data, asset);
        const size = key === 'facilitypipe' ? 4 : 2;
        assert.equal(sockets.length, size, key);
        if (['fieldbridge', 'powerline', 'facilitypipeoverhead'].includes(key)) {
            const chord = Math.atan2(90, 240);
            close(Math.cos(sockets[0]!.rotation - chord), -1, key);
            close(Math.cos(sockets[1]!.rotation - chord), 1, key);
        }
        const free = renderFoxholeConnectorSocketOverlays(data, asset, [], settings)[0]!;
        const linked = renderFoxholeConnectorSocketOverlays({ ...data, startAttachmentNodeId: 'target', startAttachmentSocketName: 'port' }, asset,
            [{ localSocketName: 'RightSocket', targetEntityId: 'branch', targetSocketName: 'BackSocket' }], settings)[0]!;
        assert.ok(free.kind === 'group' && linked.kind === 'group');
        assert.equal(free.children.length, key === 'fieldbridge' ? 0 : size, key);
        assert.equal(linked.children.length, key === 'fieldbridge' ? 0 : size / 2, key);
    }
});

test('host color hints update real Planner and Diagram guide graphics while retaining plans and selection-only state', async () => {
    const data = { foxholeKey: 'facilitypipe', startX: 0, startY: 0, startRotation: 0, endX: 200, endY: 0, endRotation: Math.PI,
        minLength: 96, maxLength: 640, minRadius: 16, maxRadius: 96, maxBuffer: 96, curveT: 0, blueprint: false };
    const plans = [{ schemaVersion: 1 as const, root: { id: 'root', kind: 'group' as const, children: renderFoxholeConnectorGuides(data, assets.facilitypipe) } },
        renderDiagramRoute({ entityId: 'route', revision: 1, components: [{ ownerId: 'example.scene-v2-diagram', componentId: 'route', version: 1,
            definitionAvailable: true, data: { points: [0, 0, 80, 40], color: 0x52c7e8 } }] })];
    const before = structuredClone(plans);
    for (const plan of plans) {
        const host = new NixieExtensionRenderPlanHost({ loadTexture: async () => PIXI.Texture.EMPTY });
        try {
            await host.replace(composeNixieSceneV2RenderPlans(null, plan)!);
            assert.equal(host.getRenderAnnotations().selectionOnly[0]?.renderable, false);
            host.syncToolAccents({ stem: 0x123456, handle: 0xabcdef });
            for (const annotation of host.getRenderAnnotations().toolAccents) {
                const colors = annotation.target.context.instructions.map(instruction => instruction.data.style.color);
                assert.ok(colors.length > 0);
                assert.ok(colors.every(color => color === (annotation.role === 'stem' ? 0x123456 : 0xabcdef)));
            }
            host.syncToolAccents({ stem: 0x444444, handle: 0x555555 });
            for (const annotation of host.getRenderAnnotations().toolAccents) {
                assert.ok(annotation.target.context.instructions.every(instruction => instruction.data.style.color === (annotation.role === 'stem' ? 0x444444 : 0x555555)));
            }
            assert.deepEqual(plans, before);
        } finally {
            host.destroy();
        }
    }
});

test('All Sockets renders occupied, free and side markers at authored positions', async () => {
    for (const key of ['powerline', 'facilitypipe', 'facilitypipeunderground', 'fieldbridge', 'railtrackspline']) {
        const data = { ...product(key), endX: 192, startAttachmentNodeId: 'source', startAttachmentSocketName: 'output' };
        const positions = [[0, 0], [192, 0]];
        if (key === 'facilitypipe') positions.push([96, -4.8], [96, 4.8]);
        const children = renderFoxholeConnectorSocketOverlays(data, assets[key], [{ localSocketName: 'RightSocket' }],
            { 'foxhole.debug.structure.allSockets': true, 'foxhole.debug.structure.powerSockets': false, 'foxhole.debug.structure.pipeSockets': false });
        const host = new NixieExtensionRenderPlanHost({ loadTexture: async () => PIXI.Texture.EMPTY });
        try {
            await host.replace(composeNixieSceneV2RenderPlans(null, { schemaVersion: 1, root: { id: 'root', kind: 'group', children } })!);
            host.syncWorldUpright(0.4);
            const layer = host.getRenderAnnotations().boundsExcluded[0]!;
            assert.equal(layer.children.length, positions.length, key);
            for (const [index, child] of layer.children.entries()) {
                close(child.x, positions[index]![0]!, key);
                close(child.y, positions[index]![1]!, key);
                close(child.rotation, key === 'fieldbridge' ? -0.4 : 0, key);
                const graphic = child.children[0] as PIXI.Graphics;
                assert.equal(graphic.context.instructions[0]!.data.style.color, index === 0 || index === 3 ? 0x53D769 : 0xFF4D4D, key);
                const bounds = graphic.getLocalBounds();
                assert.deepEqual([bounds.minX, bounds.minY, bounds.maxX, bounds.maxY], [-5, -5, 5, 5]);
            }
        } finally { host.destroy(); }
    }
});
