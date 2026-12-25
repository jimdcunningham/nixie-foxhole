import assert from 'node:assert/strict';
import test from 'node:test';
import {applyExplorerOrder} from './explorer-order.mjs';

test('authored ranks survive compaction, including zero, ties and unranked assets', () => {
    const ids = ['unknownvehicle', 'truckw', 'truckc', 'bicycle'];
    const products = ids.map((id, i) => ({id, data: {a: 'vehicles', b: i * 10, c: id, d: id.startsWith('truck') ? id.at(-1) : null}}));
    const aliases = {a: 'category', b: 'order', c: 'codeName', d: 'faction'};
    assert.equal(applyExplorerOrder(products, aliases), true);
    assert.deepEqual(products.map(p => p.id), ids);
    assert.deepEqual(products.map(p => p.data.b), [30, 20, 10, 0]);
    assert.equal(applyExplorerOrder(products, aliases), false);
});

test('code menus sort numbers naturally and do not consume native category slots', () => {
    const products = ['test10', 'native', 'test2', 'other'].map((id, order) => ({
        id, data: {category: order % 2 ? 'unrecognized' : 'supplies', order},
    }));
    applyExplorerOrder(products);
    assert.deepEqual(products.map(p => p.data.order), [2, 1, 0, 3]);
});
