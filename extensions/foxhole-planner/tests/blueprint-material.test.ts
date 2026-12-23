import assert from 'node:assert/strict';
import test from 'node:test';
import { parseNixieExtensionRenderPlanV1, parseNixieSpatialPlanV1 } from '@nixiejs/extension-sdk/scene-v2';
import type { NixieComponentEntitySnapshotV1 } from '@nixiejs/extension-sdk/scene-v2';
import { renderFoxholeSceneV2Entity } from '../src/scene-v2-renderers.ts';
import { createFoxholeSceneV2SplineProductData } from '../src/scene-v2-connector-products.ts';
import metadata from '../src/scene-v2-assets-node.ts';

const supportsModelTint = (() => {
    try {
        return 'modelTint' in parseNixieSpatialPlanV1({ contractVersion: 1, nodes: [], modelTint: 0 });
    } catch {
        return false;
    }
})();
const readTint = ({ spatial }: ReturnType<typeof parseNixieExtensionRenderPlanV1>) =>
    spatial && 'modelTint' in spatial ? spatial.modelTint : undefined;
const supportsModelBrightness = (() => {
    try {
        return 'modelBrightness' in parseNixieSpatialPlanV1({ contractVersion: 1, nodes: [], modelBrightness: 0 });
    } catch {
        return false;
    }
})();
const readBrightness = ({ spatial }: ReturnType<typeof parseNixieExtensionRenderPlanV1>) =>
    spatial && 'modelBrightness' in spatial ? spatial.modelBrightness : undefined;

test('foundation and facility assets suggest different colors while retaining blueprint precedence', () => {
    const render = (assetId: string, solidColor: boolean, blueprint = false) => {
        const entity: NixieComponentEntitySnapshotV1 = { entityId: assetId, revision: 1,
            components: [{ ownerId: 'nixie.foxhole-planner', componentId: 'asset', version: 1, definitionAvailable: true,
                data: { catalogId: 'foxhole.structures', assetId } },
            { ownerId: 'nixie.foxhole-planner', componentId: 'appearance', version: 1, definitionAvailable: true,
                data: { blueprint } }] };
        return renderFoxholeSceneV2Entity(entity, { contractVersion: 1, entities: [entity],
            settings: { 'nixie.scene.modelSolidColor': solidColor } }).spatial;
    };
    const foundation = render('foundation01t1', true);
    const facility = render('facilityrefinery1', true, true);
    assert.ok(foundation && 'modelSolidColor' in foundation && typeof foundation.modelSolidColor === 'number');
    assert.ok(facility && 'modelSolidColor' in facility && typeof facility.modelSolidColor === 'number');
    assert.notEqual(foundation.modelSolidColor, facility.modelSolidColor);
    assert.equal(facility.modelMaterial?.color, 0x333f70);
    assert.ok(!Object.hasOwn(render('facilityrefinery1', false) ?? {}, 'modelSolidColor'));
});

test('placed rail tracks use graphite in solid view without recoloring rolling stock or blueprints', () => {
    const settings = { 'nixie.scene.modelSolidColor': true };
    for (const foxholeKey of ['railtrackspline', 'railtracksplinefoundation', 'smallrailtracksplinebiarc', 'cranerailtrackspline']) {
        const entity: NixieComponentEntitySnapshotV1 = { entityId: foxholeKey, revision: 1, components: [
            { ownerId: 'nixie.foxhole-planner', componentId: 'spline-connector', version: 1, definitionAvailable: true,
                data: createFoxholeSceneV2SplineProductData(foxholeKey, metadata[foxholeKey]!.connector!) },
        ] };
        const render = () => renderFoxholeSceneV2Entity(entity, { contractVersion: 1, entities: [entity], settings }).spatial;
        const hint = render();
        assert.ok(hint && 'modelSolidColor' in hint && hint.modelSolidColor === 0x525c64, foxholeKey);
        assert.equal(hint.modelMaterial, undefined);
        assert.ok(!Object.hasOwn(renderFoxholeSceneV2Entity(entity).spatial ?? {}, 'modelSolidColor'));
        entity.components[0]!.data.blueprint = true;
        assert.equal(render()?.modelMaterial?.color, 0x333f70);
    }
    const train: NixieComponentEntitySnapshotV1 = { entityId: 'train', revision: 1, components: [
        { ownerId: 'nixie.foxhole-planner', componentId: 'asset', version: 1, definitionAvailable: true,
            data: { catalogId: 'foxhole.structures', assetId: 'trainengine' } },
    ] };
    const vehicle = renderFoxholeSceneV2Entity(train, { contractVersion: 1, entities: [train], settings }).spatial;
    assert.ok(vehicle && 'modelSolidColor' in vehicle && vehicle.modelSolidColor === 0x99849f);
});

test('model blueprints request solid lit materials while flat artwork keeps its established blue tint', () => {
    const entity = (blueprint: boolean): NixieComponentEntitySnapshotV1 => ({ entityId: 'blue-refinery', revision: 1,
        components: [{ ownerId: 'nixie.foxhole-planner', componentId: 'asset', version: 1, definitionAvailable: true,
            data: { catalogId: 'foxhole.structures', assetId: 'facilityrefinery1' } },
        { ownerId: 'nixie.foxhole-planner', componentId: 'appearance', version: 1, definitionAvailable: true,
            data: { blueprint, tint: 0x123456, brightness: 1.2 } }] });
    const subject = entity(true), before = structuredClone(subject);
    const blue = parseNixieExtensionRenderPlanV1(renderFoxholeSceneV2Entity(subject));
    assert.deepEqual(blue.spatial?.modelMaterial, { color: 0x333f70, roughness: 0.6, metallic: 0 });
    assert.equal(blue.spatial?.supplementModel, true);
    const texture = blue.root.children.find(node => node.id === 'building-texture');
    assert.equal(texture?.kind === 'sprite' && texture.tint, 0x335CFF);
    assert.equal(texture?.brightness, 2.15 * 1.2);
    assert.deepEqual(subject, before);
    const normal = parseNixieExtensionRenderPlanV1(renderFoxholeSceneV2Entity(entity(false)));
    assert.equal(normal.spatial?.modelMaterial, undefined);
    const normalTexture = normal.root.children.find(node => node.id === 'building-texture');
    assert.equal(normalTexture?.kind === 'sprite' && normalTexture.tint, 0x1c3956);
});

test('a planar-only asset keeps its blue artwork as its spatial fallback', t => {
    const assetId = 'crate';
    const asset = metadata[assetId]!;
    metadata[assetId] = { ...asset, model: undefined };
    t.after(() => { metadata[assetId] = asset; });
    const entity: NixieComponentEntitySnapshotV1 = { entityId: assetId, revision: 1,
        components: [{ ownerId: 'nixie.foxhole-planner', componentId: 'asset', version: 1, definitionAvailable: true,
            data: { catalogId: 'foxhole.structures', assetId } },
        { ownerId: 'nixie.foxhole-planner', componentId: 'appearance', version: 1, definitionAvailable: true,
            data: { blueprint: true } }] };
    const plan = parseNixieExtensionRenderPlanV1(renderFoxholeSceneV2Entity(entity));
    assert.equal(plan.spatial, undefined);
    assert.ok(plan.root.children.some(node => node.kind === 'sprite' && node.tint === 0x335cff));
});

test('foundation layers follow blueprint and tint without changing their geometry', () => {
    const assetId = 'foundation01t1', tint = 0xcc9933;
    const entity: NixieComponentEntitySnapshotV1 = { entityId: 'foundation', revision: 1,
        components: [{ ownerId: 'nixie.foxhole-planner', componentId: 'asset', version: 1, definitionAvailable: true,
        data: { catalogId: 'foxhole.structures', assetId } },
        { ownerId: 'nixie.foxhole-planner', componentId: 'appearance', version: 1, definitionAvailable: true, data: { tint, brightness: 0.5 } }] };
    const render = () => parseNixieExtensionRenderPlanV1(renderFoxholeSceneV2Entity(entity, {
        contractVersion: 1, entities: [entity], settings: { 'nixie.scene.modelTint': true, 'nixie.scene.modelTintMode': true, 'nixie.scene.modelBrightness': true },
    }));
    const normal = render();
    entity.components[1]!.data.blueprint = true;
    const blue = render();
    const layers = normal.root.children.filter(node => node.id.startsWith('structure-layer-') && !node.id.endsWith('-contact-shadow'));
    const blueLayers = blue.root.children.filter(node => node.id.startsWith('structure-layer-') && !node.id.endsWith('-contact-shadow'));
    assert.ok(layers.length > 1);
    assert.ok(layers.every(node => (node.kind === 'mesh' || node.kind === 'sprite') && node.tint === 0xcca14a));
    assert.ok(layers.every(node => node.brightness === 0.5));
    assert.deepEqual(blueLayers, layers.map(node => ({ ...node, tint: 0x335cff, brightness: 2.15 * 0.5 })));
    assert.equal(readBrightness(normal), supportsModelBrightness ? 0.5 : undefined);
    assert.equal(readBrightness(blue), supportsModelBrightness ? 0.5 : undefined);
    assert.equal(readTint(normal), supportsModelTint ? tint : undefined);
    const supportsTintMode = (() => {
        try {
            return 'modelTintMode' in parseNixieSpatialPlanV1({ contractVersion: 1, nodes: [], modelTint: tint, modelTintMode: 'surface-color' });
        } catch {
            return false;
        }
    })();
    const tintMode = normal.spatial && 'modelTintMode' in normal.spatial ? normal.spatial.modelTintMode : undefined;
    assert.equal(tintMode, supportsTintMode ? 'surface-color' : undefined);
    assert.equal(readTint(blue), undefined);
    assert.equal(blue.spatial?.modelMaterial?.color, 0x333f70);
});

for (const foxholeKey of ['facilitypipe', 'facilitypipeoverhead', 'facilitypipeunderground']) {
    test(`${foxholeKey} applies tint and blueprint color to its 2D artwork and spatial model paths`, () => {
        const tint = 0x0;
        const entity: NixieComponentEntitySnapshotV1 = { entityId: foxholeKey, revision: 1,
            components: [{ ownerId: 'nixie.foxhole-planner', componentId: 'spline-connector', version: 1, definitionAvailable: true,
                data: { ...createFoxholeSceneV2SplineProductData(foxholeKey, metadata[foxholeKey]!.connector!), tint, brightness: 0 } }] };
        const render = () => parseNixieExtensionRenderPlanV1(renderFoxholeSceneV2Entity(entity, {
            contractVersion: 1, entities: [entity], settings: { 'nixie.scene.modelTint': true, 'nixie.scene.modelTintMode': true, 'nixie.scene.modelBrightness': true },
        }));
        const legacy = render();
        const customTint = 0x38ff66;
        entity.components.push({ ownerId: 'nixie.foxhole-planner', componentId: 'appearance',
            version: 1, definitionAvailable: true, data: { tint: customTint, brightness: 2 } });
        const normal = render();
        entity.components[1]!.data.blueprint = true;
        const legacyBlueprint = render();
        entity.components[1]!.data.blueprint = false;
        entity.components[0]!.data.blueprint = true;
        const blue = render();
        assert.deepEqual(legacyBlueprint, blue);
        for (const [plan, color] of [[legacy, tint], [normal, 0x56ff7d], [blue, 0x335cff]] as const) {
            const artwork = plan.root.children.filter(node => node.kind === 'mesh' || node.kind === 'sprite');
            assert.ok(artwork.length >= 2);
            assert.ok(artwork.every(node => node.tint === color));
        }
        assert.equal(readTint(legacy), supportsModelTint ? tint : undefined);
        assert.equal(readTint(normal), supportsModelTint ? customTint : undefined);
        assert.equal(readBrightness(legacy), supportsModelBrightness ? 0 : undefined);
        assert.equal(readBrightness(normal), supportsModelBrightness ? 2 : undefined);
        assert.equal(readBrightness(blue), supportsModelBrightness ? 2 : undefined);
        assert.ok(normal.root.children.some(node => node.kind === 'sprite' && node.brightness === 2));
        assert.ok(blue.root.children.some(node => node.kind === 'sprite' && node.brightness === 2 * 2.15));
        assert.equal(readTint(blue), undefined);
        assert.equal(blue.spatial?.modelMaterial?.color, 0x333f70);
        assert.deepEqual(blue.spatial?.nodes, normal.spatial?.nodes);
        assert.ok(blue.spatial?.nodes.some(node => node.kind === 'model-path'));
    });
}

test('powerline brightness reaches its 2D stroke and its spatial tube without changing opacity', () => {
    const foxholeKey = 'powerline';
    const entity: NixieComponentEntitySnapshotV1 = { entityId: foxholeKey, revision: 1,
        components: [{ ownerId: 'nixie.foxhole-planner', componentId: 'spline-connector', version: 1, definitionAvailable: true,
            data: { ...createFoxholeSceneV2SplineProductData(foxholeKey, metadata[foxholeKey]!.connector!), tint: 0x5577bb, brightness: 0.25 } }] };
    const render = () => parseNixieExtensionRenderPlanV1(renderFoxholeSceneV2Entity(entity, {
        contractVersion: 1, entities: [entity], settings: { 'nixie.scene.modelBrightness': true },
    }));
    const plan = render();
    const path = plan.root.children.find(node => node.id === 'spline-connector-path');
    assert.equal(path?.brightness, 0.25);
    const stroke = path?.kind === 'graphics' && path.commands.find(command => command.op === 'stroke');
    assert.equal(stroke && stroke.alpha, 1);
    assert.equal(plan.spatial?.nodes[0]?.kind, 'tube');
    assert.equal(readBrightness(plan), supportsModelBrightness ? 0.25 : undefined);
    entity.components[0]!.data.blueprint = true;
    const blueprint = render();
    const preview = blueprint.spatial?.nodes[0];
    assert.equal(preview?.kind === 'tube' && preview.color, 0x333f70);
    assert.ok(blueprint.root.children.some(node => node.kind === 'graphics'
        && node.commands.some(command => command.op === 'stroke' && command.color === 0x335cff)));
    entity.components[0]!.data.endX = Number(entity.components[0]!.data.maxLength) + 1;
    const invalid = render();
    const invalidPreview = invalid.spatial?.nodes[0];
    assert.equal(invalidPreview?.kind === 'tube' && invalidPreview.color, 0x641b27);
    assert.ok(invalid.root.children.some(node => node.kind === 'graphics'
        && node.commands.some(command => command.op === 'stroke' && command.color === 0xff5a5a)));
});

test('previously saved demolished blueprints render only their demolished appearance', () => {
    const entity: NixieComponentEntitySnapshotV1 = { entityId: 'old-conflicting-state', revision: 1,
        components: [{ ownerId: 'nixie.foxhole-planner', componentId: 'asset', version: 1, definitionAvailable: true,
            data: { catalogId: 'foxhole.structures', assetId: 'facilityrefinery1' } },
        { ownerId: 'nixie.foxhole-planner', componentId: 'appearance', version: 1, definitionAvailable: true,
            data: { destroyed: true, blueprint: true } }] };
    const plan = renderFoxholeSceneV2Entity(entity);
    assert.equal(plan.spatial?.modelMaterial, undefined);
    const texture = plan.root.children.find(node => node.id === 'building-texture');
    assert.notEqual(texture?.kind === 'sprite' && texture.tint, 0x335CFF);
    entity.components[1]!.data.blueprint = false;
    assert.deepEqual(plan, renderFoxholeSceneV2Entity(entity));

});

test('standalone wreck identities accept blueprint styling', () => {
    const wreck = Object.entries(metadata).find(([, asset]) => asset.isDestroyed && asset.canBlueprint);
    assert.ok(wreck);
    const entity: NixieComponentEntitySnapshotV1 = { entityId: 'standalone-wreck', revision: 1,
        components: [{ ownerId: 'nixie.foxhole-planner', componentId: 'asset', version: 1, definitionAvailable: true,
            data: { catalogId: 'foxhole.structures', assetId: wreck[0] } },
        { ownerId: 'nixie.foxhole-planner', componentId: 'appearance', version: 1, definitionAvailable: true,
            data: { blueprint: true } }] };
    const plan = renderFoxholeSceneV2Entity(entity);
    assert.equal(plan.spatial?.modelMaterial?.color, 0x333f70);
    assert.ok(plan.root.children.some(node => (node.kind === 'sprite' || node.kind === 'mesh') && node.tint === 0x335cff));
    entity.components[1]!.data.blueprint = false;
    assert.equal(renderFoxholeSceneV2Entity(entity).spatial?.modelMaterial, undefined);
});

test('sprite-only structures keep their 2D blueprint art and tint the spatial fallback separately', t => {
    const assetId = 'shippable';
    const asset = metadata[assetId]!;
    metadata[assetId] = { ...asset, model: undefined };
    t.after(() => { metadata[assetId] = asset; });
    const entity: NixieComponentEntitySnapshotV1 = { entityId: 'flat-blueprint', revision: 1,
        components: [{ ownerId: 'nixie.foxhole-planner', componentId: 'asset', version: 1, definitionAvailable: true,
            data: { catalogId: 'foxhole.structures', assetId } },
        { ownerId: 'nixie.foxhole-planner', componentId: 'appearance', version: 1, definitionAvailable: true,
            data: { blueprint: true } }] };
    const plan = parseNixieExtensionRenderPlanV1(renderFoxholeSceneV2Entity(entity, {
        contractVersion: 1, entities: [entity], settings: { 'nixie.scene.modelTint': true },
    }));
    assert.equal(plan.spatial?.model, null);
    assert.equal(plan.spatial?.modelTint, 0xb49caa);
    const sprite = plan.root.children.find(node => node.id === 'building-texture');
    assert.ok(sprite?.kind === 'sprite');
    assert.equal(sprite.tint, 0x335cff);
    assert.equal(sprite.brightness, 2.15);
});
