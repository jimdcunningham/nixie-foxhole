import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import assets from '../src/scene-v2-assets-node.ts';
import { listFoxholeSceneV2Products } from '../src/scene-v2-products.ts';

test('Explorer preserves the reviewed order across category pages and catalog updates', () => {
    // Check relative order only. New products can be inserted anywhere without
    // rewriting the baseline. Review removals, category moves and reorders explicitly.
    const baseline = JSON.parse(readFileSync(new URL('./explorer-order.json', import.meta.url), 'utf8')) as Record<string, string[]>;
    const settings = Object.fromEntries(['showPreviousTiers', 'upgrades', 'destroyed', 'breached', 'category.world',
        'category.items', 'category.facilities', 'category.vehicles', 'category.bunkers'].map(key => ['foxhole.assets.filter.' + key, true]));
    const query = { contractVersion: 1 as const, query: '', settings, offset: 0, limit: 50 };
    const categories = listFoxholeSceneV2Products({ ...query, scope: { kind: 'categories' } }).categories!;
    const names = [...categories].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map(c => c.name);
    assert.deepEqual(names.filter(name => name !== null && Object.hasOwn(baseline, name)), Object.keys(baseline));
    const seen = new Set<string>();
    for (const name of names) {
        const ids: string[] = [];
        for (let offset = 0; ; ) {
            const { items, total } = listFoxholeSceneV2Products({ ...query, scope: { kind: 'category', name }, offset });
            for (const { product } of items) {
                assert.ok(!seen.has(product.id), 'Duplicate product ' + product.id);
                seen.add(product.id);
                ids.push(product.id);
            }
            offset += items.length;
            if (offset >= total) break;
            assert.ok(items.length, 'Incomplete page in ' + name);
        }
        if (name === null || !Object.hasOwn(baseline, name)) continue;
        const expected = baseline[name]!;
        const known = new Set(expected);
        assert.deepEqual(ids.filter(id => known.has(id)), expected, 'Review Explorer order in ' + name);
    }
    for (const id of Object.keys(assets)) assert.ok(seen.has('asset.' + id), 'Missing asset ' + id);
});
