import assert from 'node:assert/strict';
import test from 'node:test';
import { placementDiagnostic, placementSlopeDiagnostic } from '../src/placement-diagnostics.ts';
import english from '../src/placement-messages.json' with { type: 'json' };

test('native placement messages retain their language keys and unresolved placeholders never reach the label', () => {
    assert.equal(english.ns, 'War');
    assert.match(english.source, /\/Foxhole-CodeStrings\/en\/Foxhole-CodeStrings\.locres$/);
    for (const [key, message] of Object.entries(english.messages)) {
        assert.ok(message.trim(), key);
        if (key.endsWith('ReticleFormat')) {
            assert.deepEqual(message.match(/\{\d+\}/g)?.sort(), ['{0}', '{1}'], key);
        } else assert.doesNotMatch(message, /\{\d+\}/, key);
    }
    assert.deepEqual(placementDiagnostic('PlacementIsFloating'), {
        key: 'PlacementIsFloating', message: 'Too high above ground',
    });
    assert.equal(placementDiagnostic('TooManyNearResourceField').message, "Can't build any more at this Resource Field");
});

test('slope diagnostics preserve the measured grade and use the native connection or structure format', () => {
    assert.deepEqual(placementSlopeDiagnostic(15.079, 15, true), {
        key: 'TooSteep', message: 'Slope is too steep to build',
        detail: 'Slope is 15.08 deg. (Max allowed for this connection is 15 deg.)',
    });
    assert.equal(placementSlopeDiagnostic(0.071, 0, false).detail,
        'Slope is 0.07 deg. (Max allowed for this structure is 0 deg.)');
    assert.deepEqual(placementSlopeDiagnostic(NaN, 15, true), placementDiagnostic('TooSteep'));
});
