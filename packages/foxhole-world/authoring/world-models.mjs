import {createOverviewGeometry} from './overview-geometry.mjs';
import {worldPlacementMatrix} from './world-placement.mjs';
import {bakeComponentOverrides} from './component-overrides.mjs';
import {vegetationCutouts} from './terrain-excavation-mask.mjs';
import {setBatchPasses} from '../runtime/batch-passes.mjs';
import {factionFlagPassMask} from './surface-decal-pass.mjs';
import {catalogStructureOwner,catalogFactionFlag} from './catalog-faction-flags.mjs';
import {nativeMaterialPeer,nativeMaterialOverrides} from './native-material-peer.mjs';
import {normalizeWorldModelLayers,worldModelLayers,isVegetationLayer} from './world-model-layers.mjs';
import {filterVegetationPlacements,smallVegetation} from './vegetation-density.mjs';
import {leaseFlattenedGeometry} from './shared-model-geometry.mjs';
import {completeLoadTasks} from '../runtime/load-tasks.mjs';
import {prioritizeRegionPrototypes} from '../runtime/progressive-loading.mjs';
import {catalogBindingFor,catalogWorldPlacements} from './catalog-world-policy.mjs';
import {isResourceFieldPrototype,resourceFieldPlacements} from './resource-field-placements.mjs';
import {createWorldActorVisibility} from './world-actor-visibility.mjs';
import {craneSpawnPlacements} from './crane-spawn-placements.mjs';
import {isMirroredTransform,createMirroredGeometryCache} from './mirrored-geometry.mjs';
import {solidMapColors} from '../runtime/solid-map-materials.mjs';
import {modelMaterialNames} from '../runtime/model-material-names.mjs';
import {applyCoastalRockRoughness} from '../runtime/coastal-rock-roughness.mjs';
import {BridgeRoadSeams} from './bridge-road-seams.mjs';
import{eligibleNightPrototype,emitterShapes,placeEmitter}from'./night-light-policy.mjs';
import {decorativeVisibility} from './decorative-visibility.mjs';
import {createFoliageLod} from './foliage-lod.mjs';
import{createDistanceLod,setLodSlotVisible}from'./distance-lod.mjs';
import{uploadLodVisibility}from'./lod-visibility-upload.mjs';
import{Assets}from'pixi.js';
import{Container3D,Model3D,Mesh3D,Geometry3D,Material3D,Matrix4,BatchedMesh3D,RenderPassBit}from'@pixi/3d';
import{bounds,classify,clipWorld}from'./world-geometry.mjs';
import{usesDedicatedWaterPass}from'./native-water-policy.mjs';
import{hideViewerEffect}from'./viewer-effects-policy.mjs';
import{isWaterStencil}from'./water-stencil.mjs';
function geometry(v,indices,keepColors=true){const positions=new Float32Array(v.length*3),normals=new Float32Array(v.length*3),uvs=new Float32Array(v.length*2),colors=keepColors?new Float32Array(v.length*4):undefined;for(let i=0;i<v.length;i++){const p=v[i];for(let j=0;j<3;j++){positions[i*3+j]=p[j];normals[i*3+j]=p[j+3];}uvs[i*2]=p[6];uvs[i*2+1]=p[7];if(colors)for(let j=0;j<4;j++)colors[i*4+j]=p[j+12];}return new Geometry3D({positions,normals,uvs,...(colors?{colors}:{}),indices,quantizeNormals:false});}
export {attributeReader} from './geometry-attributes.mjs';

const spatialLayers=new Set(['trees','vegetation','rocks','structures']);
const cellSize=300,batchLimit=512;
// Pixi walks even fully faded batches on every frame. Pack dense cover
// within its existing cell and LOD, keeping ordered and rigid draws small.
const coverBatchLimit=4096;
export async function loadWorldModels({region,json,status,root,solidMap=false,flagTexture,teamAt,batchLayout='category',spatialBatches=true,foliageLod=false,assetUrl=url=>url,loadModel=url=>Assets.load(url),signal,concurrency=24,catalogResourceFields=false,catalog,progressive=false,optimize=true,vegetationDensity='full',vegetationShadows=true,windMaterials,prepareMaterials,priorityPosition,onLayout=()=>{},publishBatch=build=>build(),categories,bridgesOnly=false,worldData,visibilityData,actorVisibility:sharedActorVisibility,flagSurfacePass=false,clipCrossing,simplifyOverview}){
 const overview=createOverviewGeometry(simplifyOverview,signal);
 const foliage=foliageLod&&!optimize&&progressive&&spatialBatches&&batchLayout==='category'
  &&!bridgesOnly&&categories?.some(isVegetationLayer)?createFoliageLod():null;
 async function readLods(){
  if((!optimize&&!foliage)||new URLSearchParams(globalThis.location?.search).has('atlasBake'))return {assets:{}};
  try{
   const manifest=await json(`${region}/lod-manifest.json`);
   return manifest?.assets?manifest:{assets:{}};
  }
  catch(error){
   // Older packages may lack the optional levels. A missing manifest
   // must not prevent source models or their blockers from loading.
   if(signal?.aborted||error?.name==='AbortError')throw error;
   return {assets:{}};
  }
 }
 const [data,lodManifest,nightManifest]=await Promise.all([
  Promise.resolve(worldData||json(`${region}/world.json`)).then(normalizeWorldModelLayers),
  readLods(),json(`${region}/night-materials.json`),
 ]);
 const layers={};for(const k of worldModelLayers){layers[k]=new Container3D({label:k});root.addChild(layers[k]);}
 // Legacy component and rock exports mark embedded foliage opaque and use an
 // RGB-only copy of its albedo. Reuse alpha from an explicitly masked native
 // foliage prototype with the same logical texture; never infer it from RGB.
 const foliageAlphaSources=new Map();
 if(data.prototypes.some(p=>p.localMatrix && p.placements.some(row=>row.componentEdit)))
  bakeComponentOverrides(data);
 for(const p of (visibilityData||data).prototypes){
  if(!/\/Foliage\//i.test(p.path||'')||p.materials?.some(m=>m.diffuse&&m.masked!==true))continue;
  for(const m of p.materials||[])if(m.masked&&m.diffuse&&!foliageAlphaSources.has(m.diffuse))foliageAlphaSources.set(m.diffuse,{prototype:p,name:m.name});
 }
 const actorVisibility=sharedActorVisibility||createWorldActorVisibility({region,prototypes:(visibilityData||data).prototypes}),actorSlots=[];
 const applyVisibility=s=>{
  const mask=s.shadowCell?.active===false?s.mask&~RenderPassBit.SHADOW:s.mask;
  const passes=!s.excavated&&actorVisibility.visible(s.actor)&&!s.flag?mask:0;
  // Slots first published far away have never prepared a shadow material.
  // Refresh the descriptor when the pass is added, including after a cutout.
  if(s.shadowCell&&(passes&RenderPassBit.SHADOW)&&!(s.passes&RenderPassBit.SHADOW)&&s.passes!==undefined){
   s.batch.invalidate(s.index);
  }
  if(s.shadowCell)s.passes=passes;
  setBatchPasses(s.batch,s.index,passes);
 };
 const decoration=decorativeVisibility(applyVisibility);
 const vegetation=vegetationCutouts(applyVisibility);
 let appliedVisibilityRevision=-1;
 const counts={prototypes:0,resources:0,placements:0,parts:0,inside:0,crossing:0,outside:0,triangles:0,minY:Infinity,maxY:-Infinity,byCategory:{},failed:[],flagBuildings:0,riverPlacementsInWaterPass:0,waterStencilPlacements:0,hiddenLightEffectParts:0,lodResources:0,lodParts:0,lodFailures:[],lodMaterialFallbacks:[]},bridgeRoadSeams=new BridgeRoadSeams(),sources=[],owned=[],batches=[],flagSlots=[],sites=[],partsCache=new Map(),lodCache=new Map(),lodRecords=[],clearanceBatches=[],mirroredGeometry=createMirroredGeometryCache(),pooledGeometry=new Set(),geometryLeases=[],windLeases=[],nightMaterials=new Map(),emitters=[];const pendingSlots=new Map();let next=0,done=0,lastStatus=0,disposed=false;
 async function addBatch(slots,category,label,level=0){return publishBatch(()=>{const batch=new BatchedMesh3D({size:slots.length,cull:'gpu',label});batch.lodOnly=level>0;if(progressive&&level>0)batch.visible=level===2&&!foliage;const dirty=new Map();for(let i=0;i<slots.length;i++){const s=slots[i],mask=(s.material._passBit===RenderPassBit.BLENDED_REFRACTION?RenderPassBit.BLENDED_REFRACTION:(s.material.alphaMode==='blend'?RenderPassBit.TRANSPARENT:RenderPassBit.OPAQUE)|(!s.material._extraBits?.some(bit=>bit.name.startsWith('foxholeNativeFireStatic'))&&(!isVegetationLayer(category)||vegetationShadows)?RenderPassBit.SHADOW:0));batch.setGeometryAt(i,s.geometry);batch.setMaterialAt(i,s.material);batch.setMatrixAt(i,s.matrix);batch.items[i].receiveShadow=true;const slot={batch,index:i,actor:s.row?.actor,flag:s.flag,category,mask};actorSlots.push(slot);if(category==='vegetation'&&s.row?.matrix){vegetation.add(slot,s.row.matrix);decoration.add(slot,s.matrix.elements);}applyVisibility(slot);if(s.record){s.record.levels[level].push({batch,index:i,triangles:s.geometry.indexBuffer.data.length/3});if(progressive){const near=priorityPosition&&Math.hypot(...s.record.center.map((value,i)=>value-priorityPosition[i]))-s.record.radius<180;setLodSlotVisible(batch,i,level===(near?0:2),dirty);}}if(s.flag)flagSlots.push({batch,index:i,source:s.material,name:s.flagName,key:s.key,matrix:s.row.matrix,actor:s.row.actor,team:teamAt(s.row.matrix[12],s.row.matrix[14])});}for(const [changed,[min,max,rows]]of dirty){uploadLodVisibility(changed.batch.storeBuffer,min,max,rows);changed.batch._visibilityDirtyId++;}if(category==='vegetation')decoration.addBatch(batch,slots);
  layers[category]?.addChild(batch);batches.push(batch);if(level===0)clearanceBatches.push(batch);return batch;});}
 const solidMaterials=new Map();
 function solidMaterial(prototype){
  const category=prototype.kind==='building'?'building':prototype.category;
  const color=solidMapColors[category]??solidMapColors.structures;
  let material=solidMaterials.get(color);
  if(!material){material=new Material3D({baseColor:color,roughness:1,metallic:0,doubleSided:true});solidMaterials.set(color,material);}
  return material;
 }
 function flatten(source,p,override){const model=new Model3D(source),parts=[],names=modelMaterialNames(source,p.materials?.map(material=>material.name));model.scale.z=-1;if(p.anchor)model.position.set(p.anchor.x,p.anchor.y,p.anchor.z);
  function visit(node,parent){node.updateLocalTransform();const matrix=parent.clone().multiply(node.localTransform);if(node instanceof Mesh3D){const g=node.geometry,replacement=override?.get(node.material),materialName=replacement?.name||names.get(node.material)||'';
    // PinePatch is a native deferred decal. Its carrier mesh floats above the
    // terrain and should not draw as a regular model surface.
    const pineGroundDecal=materialName==='PinePatch'&&/\/Foliage\/Pine/i.test(p.path||'');
    const hiddenEffect=hideViewerEffect(materialName);
    if(hiddenEffect||pineGroundDecal){
     if(hiddenEffect)counts.hiddenLightEffectParts++;
     for(const child of node.children)visit(child,matrix);
     return;
    }

    const material=solidMap?solidMaterial(p):replacement?.material||override?.get(materialName)||node.material,keepColors=material.vertexColors;
    // Native model materials disable vertex colors; retain color data only
    // for a material that actually consumes it. Positions/normals/UVs stay exact.
    // A solid preview can replace a blended source. Keep its original
    // triangle count, along with dynamic faction flags and skinned models.
    const opaque=!node.skeleton&&!catalogFactionFlag('',materialName)
     &&node.material._passBit===RenderPassBit.OPAQUE&&material._passBit===RenderPassBit.OPAQUE;
    const lease=leaseFlattenedGeometry(g,matrix,keepColors,opaque),flat=lease.geometry,box=lease.bounds,index=flat.indexBuffer.data;
    geometryLeases.push(lease);pooledGeometry.add(flat);owned.push(flat);
    parts.push({get vertices(){return lease.vertices;},indices:index,geometry:flat,material,materialName,bounds:box,flag:!solidMap&&catalogFactionFlag('',materialName),flagName:materialName,key:p.file+'-'+source.materials.indexOf(node.material),lampShapes:!solidMap&&!override&&eligibleNightPrototype(p.name)&&nightManifest.assets[p.file]?.materials[materialName]?emitterShapes(lease.vertices,index,nightManifest.assets[p.file].materials[materialName]):[]});

   }for(const child of node.children)visit(child,matrix);
  }visit(model,new Matrix4());model.destroy({children:true});return parts;
 }
 async function partsFor(p){const nightEntry=eligibleNightPrototype(p.name)?nightManifest.assets[p.file]:null,key=p.file+JSON.stringify(p.anchor||null)+!!nightEntry+":"+p.category+(solidMap?":"+p.kind:"");if(partsCache.has(key))return partsCache.get(key);const promise=(async()=>{const url=assetUrl(`${region}/${nightEntry?.file||p.file}`),source=await loadModel(url);sources.push({source,url});if(nightEntry&&!solidMap)for(const [name,config]of Object.entries(nightEntry.materials)){const material=source.material[name];if(!material?.emissive)throw Error('Night material has no emissive group: '+name);nightMaterials.set(material,config.strength);}for(const material of source.materials)material.vertexColors=false;
 if(/\/Foliage\//i.test(p.path||'')||p.materials?.some(m=>/\/Foliage\//i.test(m.source||''))){
  const names=modelMaterialNames(source,p.materials?.map(m=>m.name));
  for(const row of p.materials||[]){
   const foliage=/\/Foliage\//i.test(p.path||'')||/\/Foliage\//i.test(row.source||'');
   const peer=foliage&&row.masked===false&&foliageAlphaSources.get(row.diffuse);
   if(!peer||peer.prototype===p)continue;
   const reference=(await partsFor(peer.prototype)).find(part=>part.materialName===peer.name)?.material;
   if(reference?.alphaMode!=='mask')continue;
   for(const material of source.materials)if(names.get(material)===row.name&&material.alphaMode==='opaque'){
    material.textures.baseColor=reference.textures.baseColor;material.alphaMode='mask';material.alphaCutoff=reference.alphaCutoff;
   }
  }
 }
 if(!solidMap)applyCoastalRockRoughness(source,p);
 const peer=nativeMaterialPeer(p,(visibilityData||data).prototypes);
 const overrides=(peer?nativeMaterialOverrides(source,peer,await partsFor(peer)):null)||new Map();
 if(prepareMaterials)for(const [original,replacement]of await prepareMaterials(source,p))overrides.set(original,replacement);
 let parts=flatten(source,p,overrides.size?overrides:null);if(windMaterials){const lease=windMaterials.acquire(p,parts,{decorative:p.category==='vegetation'});windLeases.push(lease);parts=lease.parts;}counts.resources++;return parts;})();partsCache.set(key,promise);return promise;}
 async function lodsFor(p,base){const entry=lodManifest.assets[p.file];if(entry?.levels?.length!==2||p.kind==='building'||!['vegetation','trees','structures','rocks'].includes(p.category))return null;const key=p.file+":"+p.category+JSON.stringify(p.anchor||null)+!!(eligibleNightPrototype(p.name)&&nightManifest.assets[p.file]);if(lodCache.has(key))return lodCache.get(key);const promise=(async()=>{try{const materialMap=new Map(base.map(part=>[part.materialName,part.material])),levels=[];for(const level of entry.levels){const source=await loadModel(assetUrl(level.file));sources.push({source,url:assetUrl(level.file)});const parts=flatten(source,p,materialMap);if(parts.some(part=>!materialMap.has(part.materialName))){
   // Some authored LODs (King's Cage street lamps) use a different
   // material set. Keep the validated original instead of losing the cell.
   counts.lodMaterialFallbacks.push({name:p.name,file:level.file});
   return null;
  }if(!parts.length)return null;levels.push(parts);counts.lodResources++;}return levels;}catch(e){counts.lodFailures.push({name:p.name,error:String(e)});return null;}})();lodCache.set(key,promise);return promise;}
 // Only load the smallest native mesh. A failed optional variant must never
 // prevent the original layer from loading or make an authored part disappear.
 async function distantParts(p,base){
  if(!isVegetationLayer(p.category)||base.some(part=>part.flag||part.material.alphaMode==='blend'||part.material._passBit===RenderPassBit.BLENDED_REFRACTION))return;
  const level=lodManifest?.assets?.[p.file]?.levels?.find(l=>l.index===2);
  if(!level?.file)return;
  const materials=new Map(base.map(part=>[part.materialName,part.material]));
  if(materials.size!==base.length||materials.has(''))return;
  const key=JSON.stringify([p.file,p.anchor]);
  if(!lodCache.has(key))lodCache.set(key,(async()=>{
   try{
    const url=assetUrl(level.file),source=await loadModel(url);
    sources.push({source,url});
    const parts=flatten(source,p,materials);
    const byName=new Map(parts.map(part=>[part.materialName,part]));
    if(parts.length!==base.length||!base.every(part=>byName.has(part.materialName)))return;
    const bounds={min:[Infinity,Infinity,Infinity],max:[-Infinity,-Infinity,-Infinity]};
    for(const part of parts)for(let i=0;i<3;i++){
     bounds.min[i]=Math.min(bounds.min[i],part.bounds.min[i]);
     bounds.max[i]=Math.max(bounds.max[i],part.bounds.max[i]);
    }
    counts.lodResources++;
    return {byName,bounds};
   }catch(error){
    if(signal?.aborted)throw error;
    counts.foliageFallbacks=(counts.foliageFallbacks||0)+1;
   }
  })());
  return lodCache.get(key);
 }
 let lastPublish=performance.now();
 async function publishBucket(bucket){
  const {key,category,level,slots,limit}=bucket;
  const batch=progressive&&slots.length>limit?slots.splice(0,limit):slots;
  if(batch===slots)pendingSlots.delete(key);
  lastPublish=performance.now();
  const mesh=await addBatch(batch,category,category+' LOD'+level,level);
  if(batch[0].distant){
   // Swapping the tree geometry in place changed close canopy shading after
   // zooming back in. Keep the original tree draw intact. Ground cover has
   // many more slots and can reuse its existing instance buffers.
   const alternate=category==='trees'
    ?await addBatch(batch.map(s=>({...s,geometry:s.distant})),category,category+' LOD2',2)
    :null;
   foliage.add(key,batch,mesh,alternate);
   counts.lodParts+=batch.length;
  }
 }
 async function flushBuckets(all=false){
  for(const bucket of pendingSlots.values()){
   while(pendingSlots.get(bucket.key)===bucket&&(all||bucket.slots.length>=bucket.limit))await publishBucket(bucket);
  }
  // Let sparse cells fill across prototypes. A progress tick reveals at most
  // one substantial partial batch, using the chosen bucket's own layer and LOD.
  if(all||performance.now()-lastPublish<50)return;
  let largest;
  for(const bucket of pendingSlots.values()){
   if(bucket.spatial&&bucket.slots.length<64)continue;
   if(!largest||bucket.slots.length>largest.slots.length)largest=bucket;
  }
  if(largest)await publishBucket(largest);
 }
 async function collect(slots,category,level,label){
  if(!slots.length)return;
  if(batchLayout==='prototype'){await addBatch(slots,category,label,level);return;}
  const prefix=category+':'+level,group=progressive&&spatialBatches&&spatialLayers.has(category);
  for(const slot of slots){
   // Only opaque/cutout scenery can change order. Clipped parts have an
   // identity draw matrix, so group by the original placement on the XZ plane.
   const spatial=group&&slot.material.alphaMode!=='blend'&&slot.material._passBit!==RenderPassBit.BLENDED_REFRACTION;
   const m=slot.row.matrix;
   const fade=category==='vegetation'&&slot.material.data?.foliageShape?':fade':'';
   const key=spatial?prefix+fade+':'+Math.floor(m[12]/cellSize)+','+Math.floor(m[14]/cellSize)+(slot.distant?':foliage':''):prefix;
   let bucket=pendingSlots.get(key);
   if(!bucket)pendingSlots.set(key,bucket={key,category,level,spatial,limit:spatial&&fade?coverBatchLimit:batchLimit,slots:[]});
   bucket.slots.push(slot);
  }
  if(progressive)await flushBuckets();
 }
 const variants=new Map();let flagGeneration=0;async function flags(teamOverride='live'){
  const generation=++flagGeneration;
  for(const s of flagSlots){const team=teamOverride==='live'?s.team:teamOverride;
   if(!['COLONIALS','WARDENS'].includes(team)||!actorVisibility.visible(s.actor)){setBatchPasses(s.batch,s.index,0);continue;}
   const key=s.key+'-'+team;let mat=variants.get(key);
   if(!mat){const texture=await flagTexture(team,s.source,s.name);if(disposed||generation!==flagGeneration)return;mat=new Material3D({baseColorTexture:texture||s.source.textures.baseColor,roughness:.9,doubleSided:true,alphaMode:'mask',alphaCutoff:.3333});variants.set(key,mat);}
   if(disposed||generation!==flagGeneration)return;s.batch.setMaterialAt(s.index,mat);setBatchPasses(s.batch,s.index,flagSurfacePass?factionFlagPassMask(mat):RenderPassBit.OPAQUE|RenderPassBit.SHADOW);
  }
 }
 const selected=p=>(!categories||categories.includes(p.kind==='building'?'building':p.category))&&(!bridgesOnly||/bridge/i.test(p.name)&&!/proxy|collision|switch/i.test(p.name));
 const catalogPlacements=bridgesOnly?[]:catalogWorldPlacements(data,catalog).filter(p=>!categories||categories.includes(p.category));for(const p of catalogPlacements)if(p.kind==='fixed')sites.push({name:p.type,matrix:p.matrix});counts.catalogPlacements=catalogPlacements.length;
 function setWarState(state){actorVisibility.setWarState(state);if(appliedVisibilityRevision===actorVisibility.revision)return false;appliedVisibilityRevision=actorVisibility.revision;for(const s of actorSlots)applyVisibility(s);for(const s of flagSlots)s.team=catalogStructureOwner({matrix:s.matrix},state)||'NONE';if(flagSlots.length)void flags().catch(error=>{if(!disposed)counts.failed.push({name:'Faction flags',error:String(error)});});counts.warLayout={...actorVisibility.summary};return true;}function setVegetationShadows(enabled){if(vegetationShadows===enabled)return;vegetationShadows=enabled;for(const s of actorSlots)if(isVegetationLayer(s.category)){s.mask=enabled?s.mask|RenderPassBit.SHADOW:s.mask&~RenderPassBit.SHADOW;applyVisibility(s);}}
 const result={updateDecorativeVisibility:decoration.update,setExcavations:vegetation.update,foliageLod:foliage,setVegetationShadows,setWarState,actorVisible:actorVisibility.visible,catalogPlacements,resourceFieldPlacements:resourceFieldPlacements(data),cranePlacements:craneSpawnPlacements({prototypes:data.prototypes.filter(p=>selected(p)&&!catalogBindingFor(p,catalog))}),lodRecords,bridgeRoadSeams,layers,counts,sites,flags,owned,sources,batches,clearanceBatches,lod:null,night:{materials:nightMaterials,emitters},dispose(){if(disposed)return;disposed=true;for(const layer of Object.values(layers))layer.removeFromParent();for(const b of batches)b.destroy();mirroredGeometry.destroy();overview.dispose();for(const g of owned)if(!pooledGeometry.has(g))g.destroy(true);for(const lease of geometryLeases)lease.release();for(const layer of Object.values(layers))layer.destroy({children:false});for(const m of variants.values())m.destroy();for(const m of solidMaterials.values())m.destroy();for(const lease of windLeases)lease.release();}};
 if(!sharedActorVisibility)actorVisibility.setWarState(null);onLayout(result);const chosen=data.prototypes.filter(selected).map(p=>filterVegetationPlacements(p,vegetationDensity)).filter(p=>p.placements.length),ordered=progressive?prioritizeRegionPrototypes(chosen,priorityPosition):chosen;
 async function worker(){while(next<ordered.length&&!signal?.aborted){const p=ordered[next++];try{if(catalogBindingFor(p,catalog)){done++;continue;}if(catalogResourceFields&&isResourceFieldPrototype(p)){done++;continue;}if(/\/(?:Back|Front)SwitchMesh$/.test(p.name)){done++;continue;}
  // The dedicated water pass already renders the visible native river. Its
  // generic GLB copies include capture helpers and otherwise cause coincident
  // surface drawing plus striped self-shadowing. Keep rocks, boats and props.
  if(usesDedicatedWaterPass(p)){counts.riverPlacementsInWaterPass+=p.placements.length;done++;continue;}
  if(isWaterStencil(p)){counts.waterStencilPlacements+=p.placements.length;done++;continue;}
  const parts=await partsFor(p);if(!parts.length){done++;continue;}const nativeLods=bridgesOnly||!optimize?null:await lodsFor(p,parts)||(!lodManifest.assets[p.file]&&await overview(p,parts))||null,allBounds={min:[Infinity,Infinity,Infinity],max:[-Infinity,-Infinity,-Infinity]};for(const part of parts)for(let a=0;a<3;a++){allBounds.min[a]=Math.min(allBounds.min[a],part.bounds.min[a]);allBounds.max[a]=Math.max(allBounds.max[a],part.bounds.max[a]);}
  const rows=[];for(const input of p.placements){const matrix=worldPlacementMatrix(p,input);const c=classify(allBounds,matrix);counts[c]++;if(c!=='outside')rows.push({...input,matrix,c});}if(!rows.length){done++;continue;}bridgeRoadSeams.collect(parts,rows,p.name);if(bridgesOnly){done++;continue;}
  const distant=foliage&&await distantParts(p,parts);
  const center=allBounds.min.map((v,a)=>(v+allBounds.max[a])/2),half=allBounds.min.map((v,a)=>(allBounds.max[a]-v)/2);for(const row of rows){if(!allBounds.min.every(Number.isFinite)||!allBounds.max.every(Number.isFinite))continue;const m=row.matrix;counts.minY=Math.min(counts.minY,m[1]*center[0]+m[5]*center[1]+m[9]*center[2]+m[13]-Math.abs(m[1])*half[0]-Math.abs(m[5])*half[1]-Math.abs(m[9])*half[2]);counts.maxY=Math.max(counts.maxY,m[1]*center[0]+m[5]*center[1]+m[9]*center[2]+m[13]+Math.abs(m[1])*half[0]+Math.abs(m[5])*half[1]+Math.abs(m[9])*half[2]);}
  const category=p.kind==='building'?'building':p.category,slots=[],lodSlots=[[],[]],lodBounds={min:[...allBounds.min],max:[...allBounds.max]};for(const level of nativeLods||[])for(const part of level)for(let a=0;a<3;a++){lodBounds.min[a]=Math.min(lodBounds.min[a],part.bounds.min[a]);lodBounds.max[a]=Math.max(lodBounds.max[a],part.bounds.max[a]);}
  const cover=category==='vegetation'&&/grass|flower|groundcover|nettle|wheat|corn|reed|cattail/i.test(p.name);
  const maskedCover=cover&&smallVegetation(p)&&p.materials?.length&&p.materials.every(m=>m.masked===true);
  const localRadius=Math.hypot(...half);
  for(const row of rows){const matrix=new Matrix4().fromArray(row.matrix),mirrored=isMirroredTransform(row.matrix);
   const variant=distant&&row.c==='inside'&&classify(distant.bounds,row.matrix)==='inside'?distant.byName:null;
   for(const part of parts)for(const shape of part.lampShapes||[]){const e=placeEmitter(shape,row.matrix,category,p.name);if(e){e.owner=row.actor||row.name||p.name+row.matrix.slice(12,15).join();emitters.push(e);}}if(nativeLods&&lodBounds.min.every(Number.isFinite)&&lodBounds.max.every(Number.isFinite)){const c=lodBounds.min.map((v,a)=>(v+lodBounds.max[a])/2),h=lodBounds.min.map((v,a)=>(lodBounds.max[a]-v)/2),m=row.matrix;counts.minY=Math.min(counts.minY,m[1]*c[0]+m[5]*c[1]+m[9]*c[2]+m[13]-Math.abs(m[1])*h[0]-Math.abs(m[5])*h[1]-Math.abs(m[9])*h[2]);counts.maxY=Math.max(counts.maxY,m[1]*c[0]+m[5]*c[1]+m[9]*c[2]+m[13]+Math.abs(m[1])*h[0]+Math.abs(m[5])*h[1]+Math.abs(m[9])*h[2]);}let record=null;if(nativeLods&&row.c==='inside'&&classify(lodBounds,row.matrix)==='inside'){
    const m=row.matrix,c=center;
    const radius=localRadius*Math.max(Math.hypot(m[0],m[1],m[2]),Math.hypot(m[4],m[5],m[6]),Math.hypot(m[8],m[9],m[10]));
    // Sparse grass cards can span several times their blade height. Use the
    // transformed vertical extent for the subpixel test, guarded by the full
    // footprint so patches wider than three times the cutoff stay visible.
    // The original sphere still controls proximity and every native LOD.
    const tinyRadius=maskedCover&&row.instanced
     ?Math.min(radius,Math.max(radius/3,Math.abs(m[1])*half[0]+Math.abs(m[5])*half[1]+Math.abs(m[9])*half[2]))
     :radius;
    record={center:[m[0]*c[0]+m[4]*c[1]+m[8]*c[2]+m[12],m[1]*c[0]+m[5]*c[1]+m[9]*c[2]+m[13],m[2]*c[0]+m[6]*c[1]+m[10]*c[2]+m[14]],radius,tinyRadius,category,cover,levels:[[],[],[]]};lodRecords.push(record);for(let l=0;l<2;l++)for(const part of nativeLods[l]){lodSlots[l].push({row,geometry:mirrored?mirroredGeometry.get(part.geometry):part.geometry,material:part.material,matrix,record});counts.lodParts++;}}for(const part of parts){let g=part.geometry,slotMatrix=matrix;if(row.c==='crossing'){const clipped=clipCrossing?await clipCrossing(part.vertices,part.indices,row.matrix,signal):clipWorld(part.vertices,part.indices,row.matrix);if(!clipped.indices.length)continue;g=geometry(clipped.vertices,clipped.indices,part.material.vertexColors);owned.push(g);slotMatrix=new Matrix4();}else if(mirrored)g=mirroredGeometry.get(g);const slot={geometry:g,material:part.material,matrix:slotMatrix,flag:part.flag,flagName:part.flagName,key:part.key,row,record};
   if(variant){
    const alternate=variant.get(part.materialName).geometry;
    slot.distant=mirrored?mirroredGeometry.get(alternate):alternate;
    slot.plantBounds=allBounds;
   }
   slots.push(slot);counts.triangles+=g.indexBuffer.data.length/3;}}
  await collect(slots,category,0,p.name);await collect(lodSlots[0],category,1,p.name+' LOD1');await collect(lodSlots[1],category,2,p.name+' LOD2');counts.parts+=slots.length;
  if(p.kind==='building'||/Bridge/i.test(p.name)||/^(FishingBoat0[123]|FishingBoat_C\/StaticMesh)$/.test(p.name)){for(const row of rows)sites.push({name:p.name,matrix:row.matrix});if(p.kind==='building'&&parts.some(p=>p.flag))counts.flagBuildings+=rows.length;}
  counts.prototypes++;counts.placements+=rows.length;counts.byCategory[category]=(counts.byCategory[category]||0)+rows.length;
 }catch(e){if(signal?.aborted)throw e;counts.failed.push({name:p.name,error:String(e)});console.error(p.name,e);}done++;const now=performance.now();if(now-lastStatus>=100||done===ordered.length){lastStatus=now;status(`Loading world ${done}/${ordered.length} · ${counts.placements.toLocaleString()} placements`);}if(done%5===0)await new Promise(resolve=>setTimeout(resolve,0));}}
 try{await completeLoadTasks(Array.from({length:concurrency},()=>worker()));await flushBuckets(true);pendingSlots.clear();partsCache.clear();lodCache.clear();signal?.throwIfAborted();result.lod=optimize?createDistanceLod(lodRecords,counts.triangles):null;counts.batchLayout=batchLayout;counts.batches=batches.length;await flags();return result;}catch(error){result.dispose();throw error;}
}


