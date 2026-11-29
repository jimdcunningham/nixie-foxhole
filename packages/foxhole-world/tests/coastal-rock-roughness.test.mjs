import test from 'node:test';
import assert from 'node:assert/strict';
import {Material3D} from '@pixi/3d';
import {Texture} from 'pixi.js';
import {applyCoastalRockRoughness} from '../runtime/coastal-rock-roughness.mjs';
import {retainModelMaterialNames} from '../runtime/model-material-names.mjs';

test('coastal rocks use measured roughness only when their native surface map is missing', () => {
    const name = 'RockShorlineCliffSnow2';
    const nativeSlot = {
        name,
        source: 'War/Content/Textures/Environment/ShorelineRockCliffSnowA.ShorelineRockCliffSnowA',
    };
    const exported = new Material3D({roughness: 0.94, baseColorTexture: Texture.WHITE});
    const packed = new Material3D({roughness: 0.94, metallicRoughnessTexture: Texture.EMPTY});
    const custom = new Material3D({roughness: 0.75});
    const flat = new Material3D({roughness: 0.94});
    const materials = [exported, packed, custom, flat];
    const model = retainModelMaterialNames({materials}, {materials: [{name}, {name}, {name}, {name: 'Flat'}]});
    try {
        applyCoastalRockRoughness(model, {category: 'rocks', materials: [{...nativeSlot, source: 'different'}]});
        applyCoastalRockRoughness(model, {category: 'structures', materials: [nativeSlot]});
        assert.equal(exported.roughness, Math.fround(0.94));
        applyCoastalRockRoughness(model, {category: 'rocks', materials: [nativeSlot]});
        assert.equal(exported.roughness, Math.fround(0.875));
        assert.equal(exported.textures.baseColor, Texture.WHITE);
        assert.equal(packed.roughness, Math.fround(0.94));
        assert.equal(packed.textures.metallicRoughness, Texture.EMPTY);
        assert.equal(custom.roughness, 0.75);
        assert.equal(flat.roughness, Math.fround(0.94));
    } finally {
        for (const material of materials) material.destroy();
    }
});
