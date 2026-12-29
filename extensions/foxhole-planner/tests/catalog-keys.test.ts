import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeFoxholeCatalogMetadata, encodeFoxholeCatalogKeys } from '../src/catalog-keys.mjs';

function decode(data: unknown) {
    return decodeFoxholeCatalogMetadata({
        products: [{ id: 'fixture', data }],
        data: { compactKeys: { version: 1, dictionary: { a: '__proto__', b: 'constructor', c: 'length' } } },
    }).products[0]!.data;
}

test('catalog rewrites preserve ordinary prototypes and treat reserved names as data', () => {
    const raw = JSON.parse('{"__proto__":{"count":4},"constructor":12,"length":0}');
    for (const result of [decode(raw), decode({ a: { count: 4 }, b: 12, c: 0 })]) {
        assert.deepEqual(result, raw);
        assert.equal(Object.getPrototypeOf(result), Object.prototype);
        assert.notEqual(Object.getOwnPropertyDescriptor(result, '__proto__')?.value, raw.__proto__);
    }
    const products = [{ id: 'fixture', data: Array(20).fill(raw) }];
    const encoded = encodeFoxholeCatalogKeys({ products, data: { compactKeys: { version: 1, dictionary: {} } } });
    assert.ok(Object.values(encoded.data.compactKeys.dictionary).includes('__proto__'));
    assert.deepEqual(decodeFoxholeCatalogMetadata(encoded).products, products);
});

test('reject duplicate nested keys regardless of alias order or value', () => {
    for (const entry of [{ length: 0, c: 1 }, { c: null, length: 1 }, { a: false, ['__proto__']: null }]) {
        assert.throws(() => decode({ children: [entry] }), /Duplicate decoded/);
    }
});
