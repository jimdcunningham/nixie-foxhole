import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {brotliCompressSync,brotliDecompressSync} from 'node:zlib';
import {execFileSync} from 'node:child_process';
import {bakeComponentOverrides} from '../authoring/component-overrides.mjs';
import {publishCompactWorld} from '../publish-compact.mjs';

const part=(name,x,y)=>({name:'CoverFullStoneWall2ad_C/'+name,localMatrix:[1,0,0,0,0,1,0,0,0,0,1,0,x,y,0,1],
    placements:[{actor:'wall'},{actor:'unmodified'}]});

test("King's Cage H8k8 applies the pillar turn before the attached segment's own turn",()=>{
    const wall=part('StaticMesh9',30.3,0),pillar=part('StaticMesh7',25.5,0.5);
    const world={prototypes:[wall,pillar]};
    bakeComponentOverrides(world,{wall:{
        StaticMesh7:{basis:[0.9600388,0,0.27986702,0,0,1,0,0,-0.27986702,0,0.9600388,0]},
        StaticMesh9:{parent:'StaticMesh7',basis:[0.9843208,0,0.1763873,0,0,1,0,0,-0.1763873,0,0.9843208,0]}
    }});
    assert.ok(pillar.placements[0].componentMatrix[2]>0.27);
    assert.ok(Math.abs(wall.placements[0].componentMatrix[14]-1.34336)<0.001);
    assert.ok(wall.placements[0].componentMatrix[2]>0.44);
    assert.equal(wall.placements[1].componentMatrix,undefined);
    assert.equal(wall.localMatrix[14],0);
});

test('fresh map edits preserve blueprint scale and propagate through untouched children',()=>{
    const a=part('Post',1,0), b=part('Fence',3,0);
    a.name='FarmFence_C/Post';
    b.name='FarmFence_C/Fence';
    a.localMatrix[0]=2;
    a.placements[0].componentEdit={basis:[0,0,1,0,0,1,0,0,-1,0,0,0]};
    b.placements[0].componentEdit={parent:'Post'};
    const data={prototypes:[a,b]};
    bakeComponentOverrides(data);
    assert.equal(a.placements[0].componentMatrix[2],2);
    assert.equal(b.placements[0].componentMatrix[14],2);
    assert.deepEqual(bakeComponentOverrides(data),{});
});

test('visibility is per instance and incomplete hierarchies retain defaults',()=>{
    const a=part('A',2,0), b=part('B',4,0);
    bakeComponentOverrides({prototypes:[a,b]},{wall:{A:{hidden:true},B:{parent:'missing',location:[0,0,0]}}});
    assert.deepEqual(a.placements,[{actor:'unmodified'}]);
    assert.equal(b.placements[0].componentMatrix,undefined);
});

test('republishing a legacy map retains scanned edits only for the matching prepared world',async t=>{
    const root=await fs.mkdtemp(path.join(os.tmpdir(),'world-component-edits-'));
    t.after(()=>fs.rm(root,{recursive:true,force:true}));
    const input=path.join(root,'prepared'),target=path.join(root,'compact');
    const scan=path.join(root,'scan'),overlay=path.join(root,'overlay');
    const write=async (file,value)=>{
        await fs.mkdir(path.dirname(file),{recursive:true});
        await fs.writeFile(file,JSON.stringify(value));
    };
    const viewer=path.join(input,'viewer');
    await write(path.join(viewer,'recipe-rollout/manifest.json'),{content:{}});
    await write(path.join(viewer,'recipe-rollout/regions/fixture.json'),{roads:{parts:{}},decals:{parts:{}}});
    await fs.mkdir(path.join(input,'blobs'));
    const publish=async prototype=>{
        const encoded=brotliCompressSync(Buffer.from(JSON.stringify({prototypes:[prototype]})));
        const blob=createHash('sha256').update(encoded).digest('hex');
        const entry={blob,codec:'brotli',bytes:encoded.length};
        await fs.writeFile(path.join(input,'blobs',blob),encoded);
        await write(path.join(viewer,'dependency-bundles/manifest.json'),{blobs:{[blob]:{bytes:entry.bytes,entry,ids:['fixture/world.json']}}});
        await write(path.join(viewer,'dependency-bundles/regions/fixture.json'),{resources:{'fixture/world.json':entry}});
        const result=await publishCompactWorld({input,target,catalog:null});
        const read=async ref=>JSON.parse(brotliDecompressSync(await fs.readFile(path.join(target,ref.path))));
        const manifest=await read(result.index.regions.fixture.manifest);
        const world=await read(manifest.resources['fixture/world.json'].resource);
        return world.prototypes[0].placements;
    };
    const original=part('Post',1,0);
    assert.deepEqual(await publish(original),original.placements);
    await write(path.join(scan,'FixtureHex.json'),{wall:{Post:{location:[1,-2,0]}}});
    execFileSync(process.execPath,[path.resolve(import.meta.dirname,'../regenerate-component-overrides.mjs'),target,scan,overlay]);
    await fs.cp(path.join(overlay,'component-overrides'),path.join(input,'component-overrides'),{recursive:true});
    const [changed,unchanged]=await publish(original);
    assert.equal(changed.componentMatrix[13],-2);
    assert.equal(unchanged.componentMatrix,undefined);
    const newer=part('Post',2,0);
    assert.deepEqual(await publish(newer),newer.placements);
    newer.placements[0].componentEdit={location:[2,-3,0]};
    assert.equal((await publish(newer))[0].componentMatrix[13],-3);
});
