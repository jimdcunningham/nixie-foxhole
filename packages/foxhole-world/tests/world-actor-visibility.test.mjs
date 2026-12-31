import test from 'node:test';import assert from 'node:assert/strict';
import {createWorldActorVisibility} from '../authoring/world-actor-visibility.mjs';
import {normalizeWorldModelLayers} from '../authoring/world-model-layers.mjs';
import nativeRules from '../authoring/native-placement-rules.json' with {type:'json'};
const identity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
const p=(type,actor,x,z)=>({name:type+'/Mesh',placements:[{actor,matrix:[...identity.slice(0,12),x,0,z,1]}]});
const icon=(type,x,z)=>({iconType:type,x:.5+x/2184,y:.5-z/1890});
test('Callahan’s Passage resolves named legacy refinery placements against live markers',()=>{
 const region='callahans',rules=nativeRules.regions[region].actors;
 const names=['BPStorageFacility8_18838','BPRefinery_2'];
 const data=normalizeWorldModelLayers({prototypes:[{kind:'building',name:'Refinery',placements:names.map(name=>({name,type:rules[name].type,matrix:identity}))}]});
 const policy=createWorldActorVisibility({region,prototypes:data.prototypes});
 for(const name of names){
  const [x,,z]=rules[name].position;
  policy.setWarState({items:[icon(17,x,z)]});
  for(const row of data.prototypes[0].placements)assert.equal(policy.visible(row.actor),row.name===name);
 }
});
test('Speaking Woods can switch between its logistics buildings and alternate houses',()=>{
 const rules=nativeRules.regions.speakingwoods.actors;
 const prototypes=Object.entries(rules).map(([name,rule])=>p(rule.type,name,0,0));
 const policy=createWorldActorVisibility({region:'speakingwoods',prototypes});
 const logistics=['BPRefinery_2','BPFactory2_5','BPFactory_2','BPVehicleFactory_2'];
 const houses=['TownWLargeG2_5','VillageWLargeG11_2','VillageWMedAttachedG11_2','VillageWMedAttachedG12'];
 const marker=(name,type)=>{const [x,,z]=rules[name].position;return icon(type,x,z);};
 policy.setWarState({items:logistics.map((name,i)=>marker(name,[17,34,34,12][i]))});
 assert.deepEqual(policy.summary.layerMasks,[0]);
 for(const name of logistics)assert.equal(policy.visible(name),true,name);
 for(const name of houses)assert.equal(policy.visible(name),false,name);
 policy.setWarState({items:[marker('BPHospital_2',11)]});
 assert.deepEqual(policy.summary.layerMasks,[1]);
 for(const name of logistics)assert.equal(policy.visible(name),false,name);
 for(const name of houses)assert.equal(policy.visible(name),true,name);
 policy.setWarState({items:[]});
 assert.deepEqual(policy.summary.layerMasks,[]);
});
test('native layout masks remove alternative buildings and their attached props; live rigs select only actual candidates',()=>{
 const prototypes=[p('BPFactory_C','factory',671.90936,135.69344),p('BPFactory_C','alternate',392.57062,-379.51468),p('BPRefinery_C','refinery',379.14874,-371.38095),p('Village_C','house',389,-371),p('Crates_C','crates',379,-371),...Array.from({length:10},(_,i)=>p('BPResourceOilRigProxy_C','rig'+i,i*20,-200))];
 const rules={factory:{include:5},alternate:{exclude:4},refinery:{exclude:4},house:{include:4},crates:{parent:'refinery'}};
 const policy=createWorldActorVisibility({region:'fixture',prototypes,rules});assert.equal(policy.visible('factory'),false);assert.equal(policy.visible('rig0'),false);
 const state={items:[icon(34,671.90936,135.69344),icon(75,0,-200),icon(75,180,-200)]};assert.equal(policy.setWarState(state),true);assert.deepEqual(policy.summary.layerMasks,[4]);
 assert.equal(policy.visible('factory'),true);assert.equal(policy.visible('alternate'),false);assert.equal(policy.visible('refinery'),false);assert.equal(policy.visible('crates'),false);assert.equal(policy.visible('house'),true);assert.equal(policy.summary.visibleOilRigs,2);assert.equal(policy.setWarState(state),false);
 policy.setWarState({items:[icon(34,392.57062,-379.51468),icon(17,379.14874,-371.38095)]});assert.equal(policy.visible('refinery'),true);assert.equal(policy.visible('house'),false);assert.equal(policy.visible('crates'),true);
});
test('ambiguous layouts retain common actors without guessing between different alternatives',()=>{
 const policy=createWorldActorVisibility({region:'fixture',prototypes:[p('BPFactory_C','factory',0,0),p('House_C','left',10,0),p('House_C','right',20,0),p('Scenery_C','plain',30,0)],rules:{factory:{include:5},left:{include:1},right:{include:4}}});
 policy.setWarState({items:[icon(34,0,0)]});assert.deepEqual(policy.summary.layerMasks,[1,4]);assert.equal(policy.visible('factory'),true);assert.equal(policy.visible('left'),false);assert.equal(policy.visible('right'),false);assert.equal(policy.visible('plain'),true);
});
