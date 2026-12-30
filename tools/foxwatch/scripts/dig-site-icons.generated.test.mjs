import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import test from 'node:test';
import sharp from 'sharp';

// Point these at a generated bunker scene bundle and Blender's --output-dir.
const {FOXWATCH_DIG_SCENES: scenes, FOXWATCH_DIG_RENDERS: renders} = process.env;
const read = path => JSON.parse(readFileSync(join(scenes, path), 'utf8'));
const skip = !scenes || !renders;

test('dig sites clip stakes at the floor and preserve the preview silhouette', {skip}, async () => {
    const entries = read('index.render-scenes.v1.json').scenes.filter(entry => entry.categoryId === 'bunker');
    const sites = new Set(entries.filter(entry => entry.codeName.endsWith('BuildSite')).map(entry => entry.structureId));
    assert.ok(sites.size > 0);
    for (const id of sites) {
        const modes = new Set();
        for (const entry of entries.filter(entry => entry.structureId === id)) {
            const {render} = read(entry.outputPath);
            if (render.outputKey !== id) continue;
            assert.equal(render.clipFloor, true, entry.outputPath);
            for (const mode of render.modes ?? ['topdown', 'preview']) modes.add(mode);
        }
        assert.ok(modes.has('topdown') && modes.has('preview'), id);

        // A missing rope can be just a handful of pixels. Check each pixel
        // against the native render, including partially covered edge pixels.
        const base = join(renders, 'structures', id, id);
        const alpha = suffix => sharp(base + suffix).extractChannel('alpha').raw().toBuffer({resolveWithObject: true});
        const {data: preview, info: {width, height}} = await alpha('.preview.png');
        const {data: icon, info} = await alpha('.icon.default.png');
        assert.ok(preview.includes(255) && preview.includes(0), id);
        assert.deepEqual([info.width, info.height], [width, height], id);
        for (let i = 0; i < preview.length; i++) {
            if (icon[i] + 1 < preview[i]) assert.fail(`${id} lost silhouette coverage at pixel ${i}`);
            if (!icon[i] || preview[i]) continue;
            const besideMesh = preview[i - width] || preview[i + width]
                || (i % width && preview[i - 1]) || ((i + 1) % width && preview[i + 1]);
            assert.ok(besideMesh, `${id} added a mark outside the mesh at pixel ${i}`);
        }
    }
});

test('built and destroyed connector previews retain their depth', {skip: !scenes}, () => {
    const entries = read('index.render-scenes.v1.json').scenes.filter(entry => /^TrenchConnector(?:Destroyed)?T\d+$/.test(entry.codeName));
    const previews = new Set();
    for (const entry of entries) {
        const {render} = read(entry.outputPath);
        if (render.outputKey === entry.structureId && (!render.modes || render.modes.includes('preview'))) {
            assert.equal(render.clipFloor, false, entry.outputPath);
            previews.add(entry.structureId);
        }
    }
    assert.ok(previews.size > 0);
    assert.deepEqual(previews, new Set(entries.map(entry => entry.structureId)));
});
