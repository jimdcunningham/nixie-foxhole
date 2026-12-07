import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { stripTypeScriptTypes } from 'node:module';
import { runInNewContext } from 'node:vm';
import {
    resolveFoxholeMapFitCamera,
    shouldFitFoxholeMapOnEnable,
    shouldFitFoxholeSpatialRegion,
} from '../app/plugins/foxhole/nixie/map/camera-fit.ts';

const mapController = readFileSync(new URL('../app/plugins/foxhole/nixie/map/controller.ts', import.meta.url), 'utf8');

test('map enable requests an initial fit only for an empty scene', () => {
    assert.equal(shouldFitFoxholeMapOnEnable(false, true, 0), true);
    assert.equal(shouldFitFoxholeMapOnEnable(false, true, 1), false);
    assert.equal(shouldFitFoxholeMapOnEnable(true, true, 0), false);
    assert.equal(shouldFitFoxholeMapOnEnable(true, false, 0), false);
});

test('spatial region selection keeps a populated scene camera inside any selected hex', () => {
    const regions = [{ x: 0, y: 0 }, { x: 300, y: -80 }];
    const fit = (count: number, center: { x: number; y: number; } | null) =>
        shouldFitFoxholeSpatialRegion(count, center, regions, 200, 160);
    assert.equal(fit(1, { x: -80, y: 10 }), false);
    assert.equal(fit(1, { x: 300, y: -80 }), false);
    assert.equal(fit(1, { x: 100, y: 0 }), false, 'hex edges are in bounds');
    assert.equal(fit(1, { x: 80, y: 70 }), true, 'a bounding-box corner may be outside the hex');
    assert.equal(fit(1, { x: 150, y: 0 }), true, 'space between selected regions is out of bounds');
    assert.equal(fit(1, null), false, 'keep the camera if its position is unavailable');
    assert.equal(fit(0, { x: 0, y: 0 }), true, 'empty scenes still frame the selected region');
});

test('initial map fit centers and scales the full active bounds with padding', () => {
    assert.deepEqual(resolveFoxholeMapFitCamera({
        left: -1_000,
        right: 1_000,
        top: -500,
        bottom: 500,
        width: 2_000,
        height: 1_000,
    }, {
        width: 1_200,
        height: 800,
    }), {
        position: { x: 0, y: 0 },
        scale: 0.504,
    });
});

test('map viewport applies the empty-scene fit before renderer initialization', () => {
    assert.match(mapController, /shouldFitFoxholeMapOnEnable\(previousSettings\.enabled, settings\.enabled, sceneNodeCount\)/);
    assert.match(
        mapController,
        /this\.fitMapOnNextSync = true;\s*this\.refreshViewportConstraints\(true\);\s*this\.fitMapToBoundsIfPending\(settings\);[\s\S]*?void this\.syncRenderer\(\)/,
    );
    assert.match(
        mapController,
        /this\.pluginContext\.session\.cameraTo\(\{[\s\S]*?position: camera\.position,[\s\S]*?scale: camera\.scale,[\s\S]*?time: 0/,
    );
});


test('initial fit respects the installed map zoom floor before positioning the camera', () => {
    const method = mapController.match(/    private fitMapToBoundsIfPending\([\s\S]*?\n    \}/)![0];
    const fit = runInNewContext(stripTypeScriptTypes(method.replace('private fitMapToBoundsIfPending', 'function fitMapToBoundsIfPending') + '\nfitMapToBoundsIfPending;'), { resolveFoxholeMapFitCamera });
    const moves: any[] = [];
    const state = { fitMapOnNextSync: true, minimumMapScale: 0.001168,
        parent: { screenWidth: 890, screenHeight: 734 },
        pluginContext: {project: {}, getSceneNodeCount: () => 0, session: {cameraTo: (camera: any) => moves.push(camera)}},
        getActiveBounds: () => ({left:-600000,right:600000,top:-330000,bottom:330000,width:1200000,height:660000}),
    };
    fit.call(state, {});
    assert.equal(moves.length, 1);
    assert.equal(moves[0].position.x, 0);
    assert.equal(moves[0].position.y, 0);
    assert.equal(moves[0].scale, state.minimumMapScale, 'do not ask the viewport to correct an incompatible initial zoom');
    fit.call(state, {});
    assert.equal(moves.length, 1, 'later data readiness must not repeat the fit');
});
