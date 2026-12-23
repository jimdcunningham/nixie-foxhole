import assert from 'node:assert/strict';
import test from 'node:test';
import { fitEmplacementWire } from './emplacement-wire.mjs';

const faces = ['Front','FrontLeft','Left','BackLeft','Back','BackRight','Right','FrontRight'];
const corners = [[5,2.06],[5,-2.06],[2.06,-5],[-2.06,-5],[-5,-2.06],[-5,2.06],[-2.06,5],[2.06,5]];
function transform(nodes, index, point) {
    const node = nodes[index];
    if (node.mesh != null) return point;
    const [x,z] = transform(nodes,node.children[0],point);
    if (node.translation && !node.rotation) return [x+node.translation[0],z+node.translation[2]];
    if (node.scale) return [x*node.scale[0],z];
    const yaw = 2*Math.atan2(node.rotation[1],node.rotation[3]);
    return [x*Math.cos(yaw)+z*Math.sin(yaw)+(node.translation?.[0]??0),z*Math.cos(yaw)-x*Math.sin(yaw)+(node.translation?.[2]??0)];
}

for (const tier of [1,2,3]) test('tier '+tier+' wire connects the authored posts on every face',()=>{
    const nodes=[{name:'TrenchEmplacementT'+tier+'Floor01'}];
    const modifications=faces.map((face,i)=>{
        const name='section'+i, a=nodes.length;
        nodes.push({name:'TrenchBarbedWirePillarT'+tier,mesh:a},{name:'TrenchBarbedWirePillarT'+tier,mesh:a+1},
            {name:'TrenchBarbedWireT'+tier,mesh:a+2},{name,children:[a,a+1,a+2]});
        return {slotId:face+'DefenseModSlot',variantId:'barbedwire',nodeNames:[name]};
    });
    const doc={nodes,asset:{extras:{nixieStructuralProfile:{modifications}}}};
    assert.ok(fitEmplacementWire(doc));
    assert.equal(fitEmplacementWire(doc),false);
    for (let i=0;i<8;i++){
        const [first,second,wire]=nodes[4*i+4].children;
        assert.equal(nodes[first].mesh,4*i+1);
        assert.equal(nodes[second].mesh,4*((i+1)%8)+1);
        const [x,z]=corners[i], yaw=-3*Math.PI/8-i*Math.PI/4;
        const end=[x+3.3*Math.cos(yaw)-0.01*Math.sin(yaw),z+3.3*Math.sin(yaw)+0.01*Math.cos(yaw)];
        for(const [source,target] of [[[x,z],[x,z]],[end,corners[(i+1)%8]]]){
            const actual=transform(nodes,wire,source);
            assert.ok(Math.hypot(actual[0]-target[0],actual[1]-target[1])<1e-5,JSON.stringify({i,actual,target}));
        }
    }
});
