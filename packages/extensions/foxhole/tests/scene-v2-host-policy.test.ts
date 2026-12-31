import assert from 'node:assert/strict';
import test from 'node:test';
import { NixieSceneV2ComponentHost } from '#nixie-internal/desktop-extensions/scene-v2-component-host.ts';
import { foxholeSceneV2HostPolicy } from '../app/utils/scene-v2-host-policy.ts';
const product = (componentId: string) => ({ contractVersion: 1 as const, id: 'test', components: [{ ownerId: 'nixie.foxhole-planner', componentId, version: 1, data: {} }] });
test('the scene scan and individual diagnostics follow the same placement setting', () => {
    const setting = foxholeSceneV2HostPolicy.placementWarnings!.settingId;
    assert.equal(foxholeSceneV2HostPolicy.sceneIssuesSettingId, setting);
    const entity = { entityId: 'probe', revision: 0, components: [] };
    for (const enabled of [false, true]) {
        let calls = 0;
        foxholeSceneV2HostPolicy.sceneIssues!({
            entity, entities: [entity], settings: { [setting]: enabled }, preview: false,
            placementDiagnostic() { calls++; return undefined; },
        });
        assert.equal(calls, enabled ? 1 : 0);
    }
});
test('crossing masks retain immutable links but follow live sets and mutable previews', () => {
    const policy = foxholeSceneV2HostPolicy.placementWarnings!;
    const host = new NixieSceneV2ComponentHost();
    const ownerId = 'nixie.foxhole-planner';
    host.registerExtension(ownerId, { contractVersion: 1, components: [{
        id: 'socket-attachments', displayName: 'Links', version: 1,
        schema: { type: 'object', properties: { attachments: { type: 'array', maxItems: 128,
            items: { type: 'object', properties: { targetEntityId: { type: 'string' } }, additionalProperties: false } } },
            additionalProperties: false },
    }] });
    host.loadDocument({ type: 'scene-v2', contractVersion: 1, entities: [{
        entityId: 'bank', revision: 1, components: [{ ownerId, componentId: 'socket-attachments', version: 1,
            data: { attachments: ['a', 'b', 'a', 'c'].map(targetEntityId => ({ targetEntityId })) } }],
    }] });
    const saved = host.listRetainedEntities()[0]!;
    const crossings = new Set(['a']);
    assert.ok(policy.crossingSubject!(saved));
    assert.equal(policy.roadCrossingAttachments!(saved, crossings), '1010');
    crossings.clear();
    crossings.add('b');
    assert.ok(policy.crossingSubject!(saved));
    assert.equal(policy.roadCrossingAttachments!(saved, crossings), '0100');
    const preview = Object.freeze(structuredClone(saved));
    assert.ok(policy.crossingSubject!(preview));
    preview.components[0]!.data.attachments = [];
    assert.equal(policy.crossingSubject!(preview), false);
    assert.equal(policy.roadCrossingAttachments!(preview, crossings), undefined);
    assert.equal(policy.roadCrossingAttachments!(saved, crossings), '0100');
});
test('Planner compatibility profiles retain asset and drawing authority without accepting foreign components', () => {
    assert.deepEqual(foxholeSceneV2HostPolicy.productCapabilities(product('asset')), ['move', 'rotate']);
    for (const id of ['tactical-line', 'connector']) assert.deepEqual(foxholeSceneV2HostPolicy.productCapabilities(product(id)), ['move', 'rotate', 'geometry-resize', 'geometry-reshape']);
    for (const id of ['spline-connector', 'range', 'binocular-line', 'triangulation']) assert.deepEqual(foxholeSceneV2HostPolicy.productCapabilities(product(id)), ['move', 'rotate', 'geometry-reshape']);
    const foreign = product('asset'); foreign.components[0]!.ownerId = 'example.foreign';
    assert.deepEqual(foxholeSceneV2HostPolicy.productCapabilities(foreign), []);
});
test('Planner spline parameters become private handle policy without rewriting the source', () => {
    const data = { foxholeKey: 'facilitypipe', maxBuffer: 20, curveT: 0.5 };
    assert.deepEqual(foxholeSceneV2HostPolicy.spline!.readHandlePolicy(data), { maximumLength: 20, preferredChordRatio: 0.4, interpolation: 0.5 });
    assert.equal(foxholeSceneV2HostPolicy.spline!.readHandlePolicy({ maxBuffer: 20 }), null);
    assert.equal(foxholeSceneV2HostPolicy.spline!.readHandlePolicy({ ...data, maxBuffer: Infinity }), null);
    assert.deepEqual(data, { foxholeKey: 'facilitypipe', maxBuffer: 20, curveT: 0.5 });
});

test('detached railway, road, and pipe previews can move without rebuilding local geometry', () => {
    const canReuse = foxholeSceneV2HostPolicy.spline!.hasLocalPlacementPreview!;
    for (const foxholeKey of ['railtrackspline', 'smallrailtracksplinefoundation', 'facilityroad', 'facilitypipe',
        'facilitypipeoverhead', 'facilitypipeunderground']) {
        assert.equal(canReuse({ foxholeKey }), true, foxholeKey);
    }
    assert.equal(canReuse({ foxholeKey: 'powerline' }), false);
    assert.equal(canReuse({ foxholeKey: 'facilitypipe', startAttachmentNodeId: 'junction' }), false);
    assert.equal(canReuse({ foxholeKey: 'railtrackspline', endFixedRailEnd: { regionId: 'fixed' } }), false);
});

test('only registered Planner cables opt into scene wind', async () => {
    const { registerFoxholeSceneV2HostPolicy } = await import('../app/utils/scene-v2-host-policy.ts');
    const { getNixieInternalSceneV2Adapter } = await import('#nixie-internal/desktop-extensions/internal-scene-v2-adapters.ts');
    const unregister = registerFoxholeSceneV2HostPolicy();
    try {
        assert.equal(getNixieInternalSceneV2Adapter('nixie.foxhole-planner')?.cableMotion, 'scene-wind');
        assert.equal(getNixieInternalSceneV2Adapter('example.foreign')?.cableMotion, undefined);
    } finally { unregister(); }
    assert.equal(getNixieInternalSceneV2Adapter('nixie.foxhole-planner')?.cableMotion, undefined);
});

test('legacy lamp translation remains available outside the Scene V2 host', async () => {
    const { registerFoxholeSceneV2HostPolicy } = await import('../app/utils/scene-v2-host-policy.ts');
    const { resolveNixieInternalModelLightHints } = await import('#nixie-internal/desktop-extensions/internal-scene-v2-adapters.ts');
    const document = { nodes: [{ name: 'lamp', extras: { nixieBlueprintLight: {
        sourceName: 'FortSpotLight:Light', candela: 1473.84, source: { enabled: false, castShadows: true },
    } } }] };
    const unregister = registerFoxholeSceneV2HostPolicy();
    try {
        assert.deepEqual(foxholeSceneV2HostPolicy.modelLightHints!(document).get('lamp'), { shadows: true, poweredIntensity: 1473.84 });
        assert.equal(resolveNixieInternalModelLightHints(document).size, 0);
    } finally { unregister(); }
    assert.equal(resolveNixieInternalModelLightHints(document).size, 0);
});

test('Foxhole model lights require explicit user opt-in', () => {
    const read = (value: unknown) => (id: string) => id === 'foxhole.structure.modelLights' ? value : undefined;
    assert.equal(foxholeSceneV2HostPolicy.spatialPresentation!(read(undefined)).modelLights, false);
    assert.equal(foxholeSceneV2HostPolicy.spatialPresentation!(read(false)).modelLights, false);
    assert.equal(foxholeSceneV2HostPolicy.spatialPresentation!(read(true)).modelLights, true);
});
