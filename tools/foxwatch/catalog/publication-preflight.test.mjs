import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {hash} from '../scripts/asset-pack-publication.mjs';
import {checkPlannerMetadata, preflightCatalog, preflightEncoder} from './publication-preflight.mjs';

async function fixture(t) {
    const root = await fs.mkdtemp(path.join(tmpdir(), 'foxwatch-preflight-'));
    t.after(() => fs.rm(root, {recursive: true, force: true}));
    const assetsRoot = path.join(root, 'assets');
    await fs.mkdir(path.join(assetsRoot, 'models'), {recursive: true});
    const model = {id: 'item', assetId: 'item', path: 'item.glb'};
    await fs.writeFile(path.join(assetsRoot, model.path), 'test');
    await fs.writeFile(path.join(assetsRoot, 'models/manifest.v1.json'), JSON.stringify({
        assets: {item: {path: model.path, sha256: hash('test'), bytes: 4}},
    }));
    return {config: {assetsRoot}, output: path.join(root, 'output', 'snapshot'), sources: {
        models: [model], buildInputs: ['manifest.v1.json', 'models/manifest.v1.json'],
        buildInputContents: {'manifest.v1.json': '{"normalized":true}'},
    }};
}

test('probe the configured KTX executable before inventory only when encoding is needed', async t => {
    const input = await fixture(t);
    input.config.ktxEncoder = path.join(input.config.assetsRoot, 'missing-ktx');
    await assert.rejects(preflightEncoder(input.config), {code: 'ENOENT', message: /Khronos KTX CLI.*missing-ktx/});
    await fs.writeFile(path.join(input.config.assetsRoot, 'models/manifest.v1.json'), '{"assets":{}}');
    assert.equal(await preflightEncoder(input.config), undefined);
});

test('preflight checks model hashes and returns the normalized build input receipts', async t => {
    const input = await fixture(t);
    const result = await preflightCatalog(input);
    assert.deepEqual(result.buildInputs['manifest.v1.json'], {sha256: hash('{"normalized":true}'), byteLength: 19});
    assert.equal(result.modelCount, 1);
    await assert.rejects(fs.stat(path.dirname(input.output)), {code: 'ENOENT'});
    await fs.writeFile(path.join(input.config.assetsRoot, 'item.glb'), 'edit');
    await assert.rejects(preflightCatalog(input), /differs from models.*item.glb/);
});

test('refuse overlapping, occupied and insufficient snapshot storage before preparing', async t => {
    const input = await fixture(t);
    await assert.rejects(preflightCatalog({...input, output: path.join(input.config.assetsRoot, 'missing', 'out')}), /outside/);
    await assert.rejects(preflightCatalog({...input, output: path.join(input.config.assetsRoot, '..')}), /outside/);
    await assert.rejects(preflightCatalog({...input, output: tmpdir()}), /outside/);
    await fs.mkdir(path.dirname(input.output));
    await assert.rejects(preflightCatalog({...input, output: path.dirname(input.output)}), /already exists/);
    input.sources.world = {objects: [{path: 'world/content/large.glb', bytes: Number.MAX_SAFE_INTEGER}]};
    await assert.rejects(preflightCatalog(input), /Insufficient space/);
});

test('rejects stale Planner gameplay data before world discovery, without prescribing ranges', () => {
    const gun = {isEmplacedWeapon: true, ranges: [
        {max: 21, firingVolume: {}}, {codeName: 'Gunner:AntiAircraftMode', max: 79},
    ]};
    const pad = {buildSockets: ['Front', 'Back', 'Left', 'Right'].map(side => ({name: 'Pad:' + side + 'Socket'}))};
    const room = {buildSockets: [{name: 'PipeInput1'}]};
    const assets = {
        emplacedaac: gun, emplacedaaw: gun, trenchempt1: pad, trenchempt2: pad, trenchempt3: pad,
        field: {codeName: 'Field'}, harvester: {requiredResourceFieldCodeName: 'Field'},
        fortflamet2: room, fortflamet3: room,
        structure: {
            footprintPolygons: [{source: 'dedicated', shape: [-1,-1, 1,-1, 1,1, -1,1]}],
            structureVolumes: [{category: 'footprint', footprintIndex: 0, x: 0, y: 0, rotation: 0, width: 100, length: 100, height: 20}],
            obstructionOverrideHalfExtentsCm: [100,100,20],
        },
    };
    checkPlannerMetadata(assets);
    assert.throws(() => checkPlannerMetadata({...assets, structure: {}}), /dedicated footprint sources/);
    assert.throws(() => checkPlannerMetadata({...assets, structure: {...assets.structure, structureVolumes: []}}), /no matching volume/);
    assert.throws(() => checkPlannerMetadata({...assets, structure: {...assets.structure, obstructionOverrideHalfExtentsCm: undefined}}), /missing obstruction overrides/);
    assert.throws(() => checkPlannerMetadata({...assets, emplacedaac: {...gun, ranges: gun.ranges.slice(1)}}), /emplacedaac/);
    assert.throws(() => checkPlannerMetadata({...assets, trenchempt2: {}}), /trenchempt2/);
    assert.throws(() => checkPlannerMetadata({...assets, field: {}}), /harvester references/);
    assert.throws(() => checkPlannerMetadata({...assets, harvester: {}}), /no harvesters/);
    assert.throws(() => checkPlannerMetadata({...assets, fortflamet3: {
        buildSockets: [...room.buildSockets, {name: 'FortFlameCommon:RightFortSocket'}],
    }}), /fortflamet3/);
});
