import assert from 'node:assert/strict';
import test from 'node:test';
import { createFoxholeSceneV2AssetMetadata } from '../src/scene-v2-asset-metadata.ts';

test('FoxWatch uses the first usable color for the preview even when numeric keys sort first', () => {
    const preview = '/foxhole/assets/orange.webp';
    const icon = '/foxhole/assets/default.webp';
    const { assets, browserImageSources } = createFoxholeSceneV2AssetMetadata({ assets: [{
        id: 'container', sprite: { width: 32, height: 32 }, icons: { default: icon, rendered: icon },
        colors: [
            { hex: 'invalid' },
            { hex: '#FD9D06', textureUrl: '/foxhole/assets/paint.webp', previewUrl: preview },
            { hex: '162033', textureUrl: '/foxhole/assets/navy.webp' },
        ],
    }] });
    const asset = assets.container!;
    assert.equal(asset.defaultColorHex, 'fd9d06');
    assert.deepEqual(browserImageSources, [preview, icon]);
    assert.deepEqual(asset.browserPreview, asset.browserRenderedIcon);
    assert.notDeepEqual(asset.browserPreview, asset.browserIcon);
});
