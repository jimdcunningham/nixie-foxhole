import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { brotliDecompressSync } from 'node:zlib';
import { resolveNixieProductCatalogResourcesV1 } from '@nixiejs/extension-sdk/scene-v2';
import { prepareProductCatalog } from './prepare-catalog.mjs';
import { packSpatialGlb } from '../scripts/spatial-basis-textures.mjs';
import { planSharedGeometry } from './model-delivery-geometry.mjs';

const target = {endpoint:'https://account.r2.cloudflarestorage.com',bucket:'nixie-extension-assets',
    publicBaseUrl:'https://assets.example.org/',prefix:'foxhole-planner'};
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function fixtureGlb(name, geometry, raster, gpu) {
    const buffers = [geometry,raster,gpu];
    let offset = 0;
    const views = [];
    for (const bytes of buffers) {
        views.push({buffer:0,byteOffset:offset,byteLength:bytes.length});
        offset += bytes.length;
    }
    return packSpatialGlb({
        asset:{version:'2.0'}, buffers:[{byteLength:offset}], bufferViews:views,
        images:[{bufferView:1,mimeType:'image/webp'},{bufferView:2,mimeType:'image/ktx2'}],
        extensionsUsed:['EXT_texture_webp','KHR_texture_basisu'], extensionsRequired:['KHR_texture_basisu'],
        samplers:[{minFilter:9729}],
        textures:[{sampler:0,extensions:{EXT_texture_webp:{source:0},KHR_texture_basisu:{source:1}}}],
        materials:[{pbrMetallicRoughness:{baseColorTexture:{index:0}}}],
        nodes:[{name,mesh:0}], meshes:[{primitives:[{attributes:{POSITION:0},material:0}]}],
        accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3'}], scenes:[{nodes:[0]}], scene:0,
    },Buffer.concat(buffers));
}

function basisFixture() {
    const bytes = Buffer.alloc(124);
    bytes.set([171,75,84,88,32,50,48,187,13,10,26,10]);
    bytes.writeUInt32LE(80,48);
    bytes.writeUInt16LE(40,90);
    return bytes;
}

test('split plans pin both alternatives without changing legacy GLBs and allow texture-only revisions', async t => {
    const root = await fs.mkdtemp(path.join(tmpdir(),'foxwatch-model-delivery-'));
    t.after(() => fs.rm(root,{recursive:true,force:true}));
    const assetsRoot=path.join(root,'assets'); await fs.mkdir(assetsRoot);
    const authoredGeometry=randomBytes(48*1024);
    const raster=Buffer.from('webp fixture');
    const gpu=basisFixture();
    const initial=fixtureGlb('original',authoredGeometry,raster,gpu);
    const second=fixtureGlb('other',authoredGeometry,raster,gpu);
    await fs.writeFile(path.join(assetsRoot,'original.glb'),initial);
    await fs.writeFile(path.join(assetsRoot,'other.glb'),second);
    await fs.writeFile(path.join(assetsRoot,'icon.webp'),'icon');
    const assets=['original','other'].map(id=>({id,assetGroup:'structures',icon:'icon.webp',texture:'icon.webp'}));
    const sources={assets,models:assets.map(({id})=>({id,assetId:id,path:id+'.glb'})),metadata:{},data:{},
        modelDelivery:{},browserImageSources:[],modifications:[],visuals:[],maps:{resources:[]}};
    async function prepare(name) {
        const output=path.join(root,name);
        await prepareProductCatalog({assetsRoot,output,sources,target});
        const catalog=JSON.parse(await fs.readFile(path.join(output,'catalog.v1.json'),'utf8'));
        const {objects}=JSON.parse(await fs.readFile(path.join(output,'plan.json'),'utf8'));
        const {assets: declarations}=resolveNixieProductCatalogResourcesV1(catalog);
        const byPath=new Map(declarations.map(row=>[row.path,row]));
        async function bytesFor(key) {
            const declaration=byPath.get(key);
            if (!declaration) throw Error('Expected declaration for ' + key);
            const row=objects.find(entry=>entry.key===(declaration.sourcePath??declaration.path));
            const bytes=await fs.readFile(path.join(output,row.file));
            const result=row.contentEncoding==='br'?brotliDecompressSync(bytes):bytes;
            assert.equal(hash(result),declaration.sha256);
            return result;
        }
        const lookup=catalog.data.modelDeliveryV1.models;
        assert.equal(catalog.data.modelDeliveryV1.version,1);
        async function plan(id) {
            const descriptor=lookup['models/'+id+'.base.glb'];
            const plan=JSON.parse(await bytesFor(descriptor));
            const refs=new Set([plan.geometry,...plan.textures.flatMap(t=>[t.raster,t.gpu]),...(plan.geometryPatches??[]).map(row=>row.source)]);
            assert.deepEqual(new Set(byPath.get(descriptor).dependencies),refs);
            return plan;
        }
        return {catalog,objects,byPath,bytesFor,plan};
    }
    const first=await prepare('first');
    const a=await first.plan('original');
    const b=await first.plan('other');
    assert.ok(a.geometryPatches?.length>0);
    assert.equal(a.geometryPatches[0].source,b.geometryPatches[0].source);
    assert.deepEqual(a.textures,b.textures);
    assert.deepEqual(await first.bytesFor(a.textures[0].raster),raster);
    assert.deepEqual(await first.bytesFor(a.textures[0].gpu),gpu);
    const legacy=first.byPath.get('models/original.base.glb');
    assert.equal(legacy.dependencies,undefined);
    assert.deepEqual(await first.bytesFor(legacy.path),initial);
    const rebuilt=await first.bytesFor(a.geometry);
    for(const patch of a.geometryPatches) {
        const source=await first.bytesFor(patch.source);
        source.copy(rebuilt,patch.offset,patch.sourceOffset,patch.sourceOffset+patch.byteLength);
    }
    const binaryOffset=28+rebuilt.readUInt32LE(12);
    const geometryDocument=JSON.parse(rebuilt.subarray(20,binaryOffset-8));
    assert.deepEqual(geometryDocument.extensionsUsed,['EXT_texture_webp']);
    assert.equal(geometryDocument.extensionsRequired,undefined);
    assert.deepEqual(geometryDocument.textures[0].extensions,{EXT_texture_webp:{source:0}});
    assert.deepEqual(rebuilt.subarray(binaryOffset,binaryOffset+authoredGeometry.length),authoredGeometry);
    const newRaster=Buffer.from('a much longer revised texture!!!');
    await fs.writeFile(path.join(assetsRoot,'original.glb'),fixtureGlb('original',authoredGeometry,newRaster,gpu));
    const changed=await prepare('changed');
    const after=await changed.plan('original');
    assert.equal(after.geometry,a.geometry);
    assert.deepEqual(after.geometryPatches,a.geometryPatches);
    assert.notEqual(after.textures[0].raster,a.textures[0].raster);
    assert.equal(after.textures[0].gpu,a.textures[0].gpu);
    assert.deepEqual(await changed.bytesFor(after.textures[0].raster),newRaster);
    assert.deepEqual(await changed.plan('other'),b);
});

test('small or compression-negative mesh repeats keep complete geometry', async () => {
    const shared=Buffer.alloc(24*1024,42);
    const bytes=new Map([['a',Buffer.concat([shared,Buffer.from([1])])],['b',Buffer.concat([shared,Buffer.from([2])])]]);
    const models=new Map([...bytes.keys()].map(id=>[id,{spans:[{offset:0,byteLength:shared.length}]}]));
    assert.equal((await planSharedGeometry(models,id=>bytes.get(id))).patches.size,0);
});

test('a GPU profile with no encoder cannot emit a production pin', async t => {
    const root=await fs.mkdtemp(path.join(tmpdir(),'foxwatch-model-encoder-'));
    t.after(()=>fs.rm(root,{recursive:true,force:true}));
    const assetsRoot=path.join(root,'assets'),output=path.join(root,'out');
    await fs.mkdir(assetsRoot);
    await fs.writeFile(path.join(assetsRoot,'icon.webp'),'icon');
    await fs.writeFile(path.join(assetsRoot,'model.glb'),
        fixtureGlb('item',Buffer.alloc(36),Buffer.from('webp fixture'),basisFixture()));
    const sources={assets:[{id:'item',assetGroup:'items',icon:'icon.webp',texture:'icon.webp'}],
        models:[{id:'item',assetId:'item',path:'model.glb'}],metadata:{},data:{},
        modelDelivery:{basisProfile:'color-etc1s'},browserImageSources:[],modifications:[],visuals:[],maps:{resources:[]}};
    await assert.rejects(prepareProductCatalog({assetsRoot,output,sources,target,
        ktxEncoder:path.join(root,'missing-ktx')}),{code:'ENOENT'});
    await assert.rejects(fs.access(path.join(output,'extension-pin.json')),{code:'ENOENT'});
    await assert.rejects(fs.access(path.join(output,'plan.json')),{code:'ENOENT'});
});
