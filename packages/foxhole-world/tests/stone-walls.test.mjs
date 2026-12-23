import test from 'node:test';
import assert from 'node:assert/strict';
import {bakeComponentOverrides} from '../authoring/component-overrides.mjs';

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
