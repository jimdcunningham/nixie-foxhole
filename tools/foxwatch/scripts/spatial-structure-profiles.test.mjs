import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareSpatialStructureScene,prepareSpatialStructureModifications,spatialStructureProfile} from './spatial-structure-profiles.mjs';
test('only spatial exports restore marked fill, independently of composite preview layers',async()=>{
 const fill={id:'a',name:'Fort:DirtBack',meshId:'dirt',visible:false,spatialFillTags:['SideBack']};
 const scene={scene:{roots:[{id:'root',children:[fill,{id:'b',meshId:'other',visible:false}]}]}};
 const asset={id:'fort',renderLayers:[{i:'base',cn:'Fort'}]};
 const prepared=await prepareSpatialStructureModifications(asset,prepareSpatialStructureScene(asset,scene),async()=>scene);
 const [restored,other]=prepared.scene.roots[0].children;
 assert.equal(fill.visible,false);
 assert.equal(restored.visible,true);
 assert.equal(other.visible,false);
 assert.equal(restored.spatialGroup,'structure-fill-0');
 assert.throws(()=>spatialStructureProfile(prepared,{}),/Missing spatial fill/);
 assert.deepEqual(spatialStructureProfile(prepared,{semanticGroups:{'structure-fill-0':'berm'}}).fills,
   [{id:'dirtback',componentTags:['SideBack'],nodeNames:['berm']}]);
 assert.equal(prepareSpatialStructureScene({},scene).scene.roots[0].children[0].visible,true);
});
test('authored component names bind repeated geometry without relying on bounds or export order',()=>{
 const scene={scene:{roots:[{name:'Root',children:[{name:'Front',meshId:'same',children:[]},{name:'Back',meshId:'same',children:[]}]}]}};
 const asset={renderLayers:[{i:'frontwall',cn:'Front'},{i:'backwall',cn:'Back'}]};
 const copy=structuredClone(scene),prepared=prepareSpatialStructureScene(asset,scene);
 assert.deepEqual(scene,copy);assert.equal(prepared.scene.roots[0].children[0].spatialGroup,'structure-layer-frontwall');
 assert.deepEqual(spatialStructureProfile(prepared,{semanticGroups:{'structure-layer-frontwall':'front-group','structure-layer-backwall':'back-group'}}),
 {version:1,layers:{frontwall:['front-group'],backwall:['back-group']}});
});

test('optional parts retain their authored slot transforms and qualified meshes without mutating prototypes',async()=>{
 const slot={id:'asset:slot',name:'Common:FrontModSlot',unrealLocationCentimeters:[250,0,-160],unrealRotationDegrees:[0,-90,0],children:[{id:'wall',name:'Wall',meshId:'wall',children:[]}]};
 const asset={id:'asset',codeName:'FortT3',isBunker:true,renderLayers:[{i:'frontwall',cn:'Common:FrontModSlot'}],modifications:[{name:'FrontModSlot',variants:{door:{}}}]};
 const input={scene:{roots:[slot]},assets:{meshes:[{id:'wall',sourcePath:'wall.glb'}],materials:[]}};
 const prototype={scene:{roots:[{id:'prototype',name:'Door',meshId:'wall',children:[]}]},assets:{meshes:[{id:'wall',sourcePath:'door.glb'}],materials:[]}};
 const before=structuredClone({input,prototype});
 const shared=new Map([['asset:FrontModSlot:door','door-hash']]);
 const prepared=await prepareSpatialStructureModifications(asset,prepareSpatialStructureScene(asset,input),async path=>path==='mods/door-hash.scene.json'?prototype:undefined,shared);
 assert.deepEqual({input,prototype},before);
 assert.deepEqual(prepared.scene.roots[0].unrealRotationDegrees,[0,-90,0]);
 const part=prepared.spatialModifications[0];assert.deepEqual(part.replacesLayers,['frontwall']);
 assert.notEqual(prepared.scene.roots[0].children[1].children[0].meshId,'wall');
 assert.equal(prepared.assets.meshes[1].sourcePath,'door.glb');
 assert.deepEqual(spatialStructureProfile(prepared,{semanticGroups:{[part.group]:'door-group','structure-layer-frontwall':'wall-group'}}).modifications,
 [{slotId:'FrontModSlot',variantId:'door',nodeNames:['door-group'],replacesLayers:['frontwall']}]);
 await assert.rejects(()=>prepareSpatialStructureModifications(asset,prepareSpatialStructureScene(asset,input),async()=>undefined),/Missing structural/);
});
test('component scenes bind composite roofs and inherited aliases through exact source ancestry',async()=>{
 const mesh={id:'roof',name:'Roof',meshId:'roof',children:[]};
 const scene={scene:{roots:[{id:'root',name:'Base',children:[mesh]}]},assets:{meshes:[],materials:[]}};
 const asset={id:'base',codeName:'FortBaseT2',isBunker:true,renderLayers:[{i:'roof',cn:'LegacyRoofSlot'}]};
 const prepared=await prepareSpatialStructureModifications(asset,prepareSpatialStructureScene(asset,scene),async path=>path==='base/components/roof.scene.json'?scene:undefined);
 assert.equal(prepared.scene.roots[0].children[0].spatialGroup,'structure-layer-roof');
});

test('ordinary asset light modifications use semantic visibility without requiring structural layers',async()=>{
 const input={scene:{roots:[{id:'root',name:'UpgradeModificationSlot',children:[]}]},assets:{meshes:[],materials:[]}};
 const fixture={scene:{roots:[{id:'lamp',name:'Bulb',light:{type:'point',enabled:true},children:[]}]},assets:{meshes:[],materials:[]}};
 const asset={id:'warehouse',codeName:'Warehouse',modifications:[{name:'UpgradeModificationSlot',variants:{light:{},paint:{}}}]};
 const prepared=await prepareSpatialStructureModifications(asset,input,async path=>path==='warehouse/modifications/light.scene.json'?fixture:undefined);
 assert.equal(prepared.spatialModifications.length,1);
 const part=prepared.spatialModifications[0];
 assert.equal(prepared.scene.roots[0].children[0].children[0].light.type,'point');
 assert.deepEqual(spatialStructureProfile(prepared,{semanticGroups:{[part.group]:'lamp-group'}}),{version:1,layers:{},modifications:[{slotId:'UpgradeModificationSlot',variantId:'light',nodeNames:['lamp-group'],replacesLayers:[]}]});
 assert.equal(input.scene.roots[0].children.length,0);
});


test('a broad base component cannot overwrite separately authored bunker wall groups',async()=>{
 const scene={scene:{roots:[{id:'root',name:'Root',children:[{id:'base',name:'Mesh',meshId:'base'},{id:'wall',name:'SideFront',meshId:'wall'},{id:'ramp',name:'Ramp',meshId:'ramp'}]}]},assets:{meshes:[],materials:[]}};
 const asset={id:'fortbaset3',renderLayers:[{id:'base',componentName:'Mesh'},{id:'sidefront',componentName:'SideFront'}]};
 const prepared=await prepareSpatialStructureModifications(asset,prepareSpatialStructureScene(asset,scene),async path=>path.endsWith('/base.scene.json')?scene:undefined);
 const nodes=prepared.scene.roots[0].children;
 assert.equal(nodes[0].spatialGroup,'structure-layer-base');
 assert.equal(nodes[1].spatialGroup,'structure-layer-sidefront');
 assert.equal(nodes[2].spatialGroup,'structure-layer-base');
});
