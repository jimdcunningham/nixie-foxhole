import test from 'node:test';
import assert from 'node:assert/strict';
import {Material3D} from '@pixi/3d';
import {Texture} from 'pixi.js';
import {createRockSnowBlendResolver} from '../runtime/rock-snow-blend.mjs';
import {retainModelMaterialNames} from '../runtime/model-material-names.mjs';

test('the snow mountain slot retains its source surface and reuses the layered material', async () => {
    const name = 'RockShorlineMountainSnow';
    const rock = new Material3D({baseColorTexture: Texture.WHITE, normalTexture: Texture.EMPTY, roughness: 0.82});
    const other = new Material3D();
    const model = retainModelMaterialNames({materials: [rock, other]}, {materials: [{name}, {name: 'Flat'}]});
    const material = {
        name,
        source: 'War/Content/Textures/Environment/ShorelineRockMountainSnowA.ShorelineRockMountainSnowA',
    };
    const requested = [];
    const owned = [];
    const resolve = createRockSnowBlendResolver(async key => {
        requested.push(key);
        return Texture.WHITE;
    }, value => {
        owned.push(value);
        return value;
    });
    try {
        assert.equal((await resolve(model, {category: 'rocks', materials: [{...material, source: 'other'}]})).size, 0);
        assert.equal(requested.length, 0);
        const prototype = {category: 'rocks', materials: [material]};
        const [first, second] = await Promise.all([resolve(model, prototype), resolve(model, prototype)]);
        const blend = first.get(rock).material;
        assert.equal(first.size, 1);
        assert.equal(second.get(rock).material, blend);
        assert.notEqual(blend, rock);
        assert.equal(blend.textures.baseColor, Texture.WHITE);
        assert.equal(blend.textures.normal, Texture.EMPTY);
        assert.equal(blend.roughness, rock.roughness);
        assert.equal(blend.textures.rockSnowColor, Texture.WHITE);
        assert.deepEqual(requested, ['snow', 'mask']);
        assert.equal(owned.length, 1);
    } finally {
        for (const value of [rock, other, ...owned]) value.destroy();
    }
});
