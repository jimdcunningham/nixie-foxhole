import assert from 'node:assert/strict';
import test from 'node:test';
import { listFoxholeSceneV2Products } from '../src/scene-v2-products.ts';
import { inspectFoxholeSceneV2Structure } from '../src/scene-v2-inspector.ts';
import { parseNixieProductResultV1 } from '@nixiejs/extension-sdk/scene-v2';

for (const [id, color] of Object.entries({ liquidcontainer: 'fd9d06', shippingcontainer: '231111', resourcecontainer: '080909' })) {
    test(id + ' starts with its primary swatch selected', () => {
        const result = parseNixieProductResultV1(listFoxholeSceneV2Products({ contractVersion: 1, query: '', offset: 0, limit: 1,
            scope: { kind: 'product', id: 'asset.' + id } }));
        const item = result.items[0]!;
        const components = item.product.components.map(c => ({ ...c, definitionAvailable: true }));
        const appearance = components.find(c => c.componentId === 'appearance')!;
        assert.equal(appearance.data.colorHex, color);
        const card = inspectFoxholeSceneV2Structure({ contractVersion: 1, subject: { entityId: id, revision: 1, components } });
        const field = card.components.find(c => c.componentId === 'appearance')!.fields.find(f => f.path[0] === 'colorHex');
        assert.equal(field?.choices?.options.find(o => o.value === appearance.data.colorHex)?.swatch, '#' + color);
        assert.deepEqual(card.layout?.summary?.image, item.presentation?.preview);
    });
}
