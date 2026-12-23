import assert from 'node:assert/strict';
import test from 'node:test';
import { gridEdgeOffset } from '../app/plugins/foxhole/nixie/map/grid-edge.ts';

const topDown = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
test('grid label stays on its own row or column after pan and rotation', () => {
    const offset = (m: number[], x: number, y: number, col: boolean) => gridEdgeOffset(m, x, y, 0, col, 10, .2, .1);
    assert.equal(offset(topDown, -3, 0, false), 2.2);
    assert.equal(offset(topDown, 0, -3, true), 2.1);
    assert.equal(offset(topDown, 0, 0, true), 0);
    assert.equal(offset(topDown, 2, -3, true), null);
    const rotated = [0,1,0,0, -1,0,0,0, 0,0,1,0, 0,0,0,1];
    assert.equal(offset(rotated, 0, -3, true), 2.2);
    assert.equal(offset(rotated, -3, 0, false), 2.1);
});
test('perspective clipping can start behind the camera', () => {
    const perspective = [...topDown];
    perspective[7] = -1;
    const offset = gridEdgeOffset(perspective, 0, -3, 0, true, 10, .2, .1)!;
    assert.ok(Math.abs(offset - (3 - .9/1.9)) < 1e-6);
});
