import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

test('Studio placement can load without the Node-only Planner catalog', async () => {
    const guard = registerHooks({
        resolve(specifier, context, next) {
            assert.ok(!specifier.startsWith('#foxhole-scene-v2-') && !specifier.endsWith('catalog-node.ts'),
                `Browser placement imported ${specifier} from ${context.parentURL}`);
            return next(specifier, context);
        },
    });
    try {
        await import('../../../../extensions/foxhole-planner/src/structure-placement.ts');
        await import('../../../../extensions/foxhole-planner/src/fixed-rail-index.ts');
    } finally {
        guard.deregister();
    }
});
