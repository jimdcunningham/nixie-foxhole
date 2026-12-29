import assert from 'node:assert/strict';
import test from 'node:test';
import { assets } from '../build/catalog-node.ts';
import { foxholeFootprintPolygons, foxholePolygonsOverlap as overlaps } from '../src/scene-v2-footprints.ts';

function square(x: number, y: number, size: number) {
    return [{ x, y }, { x: x + size, y }, { x: x + size, y: y + size }, { x, y: y + size }];
}

test('polygon bounds preserve shared edges, corners, narrow overlaps and tiny pieces', () => {
    const base = square(-2, -2, 2);
    for (const [gap, expected] of [[1, false], [1e-8, false], [0, false], [-1e-8, false], [-1e-5, true]] as const) {
        for (const other of [square(gap, -2, 2), square(-2, gap, 2)]) {
            assert.equal(overlaps(base, other), expected);
            assert.equal(overlaps(other, base), expected);
        }
    }
    assert.ok(!overlaps(base, square(0, 0, 2)));
    assert.ok(overlaps(base, square(-1, -1, 1e-5)));
    assert.ok(!overlaps(base, square(-1, 1e-5, 1e-5)));
    // Overlapping bounds alone cannot prove the triangles intersect.
    assert.ok(!overlaps(base.slice(0, 3), square(-2, -1, 0.25)));
});

test('a malformed vertex does not suppress intersections between finite edges', () => {
    const base = square(0, 0, 2);
    assert.ok(!overlaps([], base));
    for (const x of [NaN, Infinity, -Infinity]) {
        const other = [{ x, y: 0 }, { x: -1, y: 1 }, { x: 3, y: 1 }];
        assert.ok(overlaps(base, other));
        assert.ok(overlaps(other, base));
    }
});

test('all generated footprint pieces retain containment and reject separated copies', () => {
    let count = 0;
    for (const [id, asset] of Object.entries(assets)) {
        for (const polygon of foxholeFootprintPolygons(asset)) {
            const extent = 1 + Math.max(...polygon.flatMap(({ x, y }) => [Math.abs(x), Math.abs(y)]));
            assert.ok(overlaps(polygon, square(-extent, -extent, extent * 2)), id);
            assert.ok(!overlaps(polygon, polygon.map(({ x, y }) => ({ x: x + 3 * extent, y }))), id);
            count++;
        }
    }
    assert.ok(count > 0);
});
