import assert from 'node:assert/strict';
import test from 'node:test';
import { assets } from '../build/catalog-node.ts';
import { isFoxholeReferenceRoad, resolveConnectorBehavior } from '../src/connector-behavior.ts';
import { foxholeConnectorLengthFailure } from '../src/scene-v2-connector-path.ts';
import { createFoxholeSceneV2SplineProductData } from '../src/scene-v2-connector-products.ts';
import type { FoxholeSceneV2SplineConnectorData } from '../src/scene-v2-spline-connectors.ts';
import { isTrenchConnector, trenchConnectorFailures } from '../src/trench-connector.ts';

test('a saved underground pipe at its limit passes, a displaced socket still fails', () => {
    const key = 'facilitypipeunderground';
    const asset = assets[key]!;
    const data = createFoxholeSceneV2SplineProductData(key, asset.connector!) as unknown as FoxholeSceneV2SplineConnectorData;
    const check = (startX: number, startY: number, endX: number, endY: number) =>
        foxholeConnectorLengthFailure({ ...data, startX, startY, endX, endY }, asset);
    assert.equal(check(0, 0, 504.336, -394.012), undefined);
    assert.equal(check(-473.873, -224.863, 134.743, -422.818), undefined);
    assert.equal(check(-473.873, -224.863, 139.224, -421.624), 'ConnectorTooLong');
});

test('catalog connectors accommodate endpoint rounding at either limit only', () => {
    for (const [key, asset] of Object.entries(assets)) {
        if (!asset.connector || isFoxholeReferenceRoad(key) || resolveConnectorBehavior(key, asset.connector).railTrack) continue;
        const data = createFoxholeSceneV2SplineProductData(key, asset.connector) as unknown as FoxholeSceneV2SplineConnectorData;
        const check = (length: number) => foxholeConnectorLengthFailure({
            ...data, startX: 0, startY: 0, endX: length, endY: 0,
        }, asset);
        assert.equal(check(data.minLength - 0.001), undefined, key);
        assert.equal(check(data.maxLength + 0.001), undefined, key);
        assert.equal(check(data.minLength - 0.002), 'ConnectorTooShort', key);
        assert.equal(check(data.maxLength + 0.002), 'ConnectorTooLong', key);
        if (!isTrenchConnector(key)) continue;
        const trench = (x: number, crossing = false) => trenchConnectorFailures(
            { x: 0, y: 0, rotation: 0 }, { x, y: 0, rotation: 0 }, crossing).next().value;
        assert.equal(trench(data.minLength - 0.001), undefined, key);
        assert.equal(trench(data.minLength - 0.002), 'ConnectorTooShort', key);
        for (const crossing of [false, true]) {
            const max = crossing ? 640 : data.maxLength;
            assert.equal(trench(max + 0.001, crossing), undefined, key);
            assert.equal(trench(max + 0.002, crossing), 'ConnectorTooLong', key);
        }
    }
});
