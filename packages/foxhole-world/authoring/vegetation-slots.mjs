import {RenderPassBit} from '@pixi/3d';
import {setBatchPasses} from '../runtime/batch-passes.mjs';
import {vegetationCutouts} from './terrain-excavation-mask.mjs';
import {decorativeVisibility} from './decorative-visibility.mjs';

const shadow=RenderPassBit.SHADOW;
const cut=1,near=2,casting=4,flag=8;
const pageSize=4096;

// Both spatial indices keep integer IDs. A page points to its batch, so
// even a large unchunked export needs no per-slot batch or index objects.
// Pages reserve IDs only. Typed arrays use the actual number of slots.
export function vegetationSlots(actorVisibility){
 const pages=[],tables=[],point=[0,0,0];
 function create(batch,size){
  const table={batch,base:pages.length*pageSize,actors:new Array(size),
   masks:new Uint32Array(size),state:new Uint8Array(size),roots:new Float64Array(size*3)};
  for(let i=0;i<size;i+=pageSize)pages.push(table);
  tables.push(table);
  return table;
 }
 function apply(table,i,initial=false){
  const state=table.state[i];
  let passes=state&(cut|flag)||!actorVisibility.visible(table.actors[i])?0:table.masks[i];
  if(!(state&near))passes&=~shadow;
  // A distant or excavated plant may never have prepared its shadow material.
  if(!initial&&(passes&shadow)&&!(state&casting))table.batch.invalidate(i);
  table.state[i]=passes&shadow?state|casting:state&~casting;
  setBatchPasses(table.batch,i,passes);
 }
 function inside(table,i,mask){
  if(!mask)return false;
  const at=i*3;
  point[0]=table.roots[at];point[1]=table.roots[at+1];point[2]=table.roots[at+2];
  return mask.clearsVegetation(point);
 }
 const cuts=vegetationCutouts((id,mask)=>{
  const table=pages[Math.floor(id/pageSize)],i=id-table.base;
  if(inside(table,i,mask)===!!(table.state[i]&cut))return;
  table.state[i]^=cut;
  apply(table,i);
 });
 const decoration=decorativeVisibility((id,active)=>{
  const table=pages[Math.floor(id/pageSize)],i=id-table.base;
  if(active)table.state[i]|=near;
  else table.state[i]&=~near;
  apply(table,i);
 });
 function add(table,i,slot,mask){
  const root=slot.row.matrix,id=table.base+i,at=i*3;
  // Clipped geometry has an identity draw matrix. Excavations still need
  // its authored root, at full precision, across every native detail level.
  table.roots[at]=root[12];table.roots[at+1]=root[13];table.roots[at+2]=root[14];
  table.actors[i]=slot.row.actor;
  table.masks[i]=mask;
  const active=decoration.add(id,slot.matrix.elements);
  const hidden=inside(table,i,cuts.add(id,root));
  table.state[i]=(active?near:0)|(hidden?cut:0)|(slot.flag?flag:0);
  apply(table,i,true);
 }
 function refresh(shadows){
  for(const table of tables)for(let i=0;i<table.state.length;i++){
   if(shadows!==undefined)table.masks[i]=shadows?table.masks[i]|shadow:table.masks[i]&~shadow;
   apply(table,i);
  }
 }
 return {create,add,refresh,addBatch:decoration.addBatch,update:decoration.update,setExcavations:cuts.update};
}
