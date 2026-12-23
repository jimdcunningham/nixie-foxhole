import assert from 'node:assert/strict';
import test from 'node:test';
import { Container } from 'pixi.js';
import { TerrainContourLabels } from '../app/plugins/foxhole/nixie/terrain-contour-labels.ts';

test('pan and zoom retain the current crossing across terrain tile replacements', () => {
    const labels = new TerrainContourLabels();
    const stage = new Container();
    const view = stage.addChild(new Container());
    let zoom = 1, pan = 0;
    const camera = {
        viewport: { width: 1, height: 1, x: 0, y: 0 },
        getGlobalTransform: (matrix: any) => matrix.identity(),
        computeProjection(_: number, matrix: any) {
            matrix.identity();
            matrix.elements[0] = matrix.elements[5] = zoom / 5000;
            matrix.elements[12] = pan;
        },
    };
    Object.assign(view, { camera, anchor: { x: 0, y: 0 } });
    Object.defineProperties(view, { width: { value: 1500 }, height: { value: 1000 } });
    const point = (x: number) => ({ x, y: 5, z: 0, level: 5, dx: 1, dz: 0 });
    let anchors = [point(10), point(110)];
    let gaps: { x: number }[] = [];
    const scene = { root: { visible: true }, contourTiles: () => [() => anchors],
        setContourLabels: (items: typeof gaps) => { gaps = items; } };
    const world = { records: new Map([['region', { scene, position: { x: 0, y: 0 } }]]) };
    const update = () => {
        labels.update(view as any, world as any);
        return gaps.map(g => g.x);
    };
    try {
        assert.deepEqual(update(), [10]);
        pan = -0.05;
        zoom = 1.2;
        anchors = [point(-80), point(10.1), point(110)];
        assert.deepEqual(update(), [10.1]);
        pan = -1.2;
        assert.deepEqual(update(), [110]);
        assert.equal(stage.children[1]?.visible, true);
        labels.hide(world as any);
        assert.equal(stage.children[1]?.visible, false);
        assert.deepEqual(gaps, []);
        assert.deepEqual(update(), [110]);
        anchors = [];
        assert.deepEqual(update(), []);
        assert.equal(stage.children[1]?.visible, false);
    } finally {
        labels.destroy();
        stage.destroy({ children: true });
    }
});
