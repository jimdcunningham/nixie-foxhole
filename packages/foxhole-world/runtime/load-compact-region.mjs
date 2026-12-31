import {createLandscapeGrass} from './landscape-grass.mjs';
import {createFireStaticResolver,createFireStaticMaterial} from './fire-static.mjs';
import {createRockSnowBlendResolver} from './rock-snow-blend.mjs';
import {createContainedWaterResolver} from './contained-water.mjs';
import {createTerrainMapImageSource} from './terrain-map-image.mjs';
import {prepareAtlasRetirement} from './atlas-retirement.mjs';
import {solidMapColors} from './solid-map-materials.mjs';
import {nativeSmokeCloudTexture} from './native-smoke-texture.mjs';
import {prepareWaterSurfaceDepth} from './water-surface-depth.mjs';
import {prepareVegetationWindShadows} from './vegetation-wind-shadows.mjs';
import {createVegetationWind} from '../authoring/vegetation-wind.mjs';
import {nativeFactionFlagTexture} from './catalog-flag-materials.mjs';
import {catalogLightBudgetFor} from './catalog-lights.mjs';
import {normalizeWorldModelLayers,worldModelLayers} from '../authoring/world-model-layers.mjs';
import {setRegionFrustumCulling} from './frustum-culling.mjs';
import {createWorldActorVisibility} from '../authoring/world-actor-visibility.mjs';
import {modelCells,createModelCellStream} from './model-cells.mjs';
import {obstacleBlockers,roadMeshBlockers} from './obstacle-blockers.mjs';
import {treeBlockers} from './tree-blockers.mjs';
import {createTreeCollisionDebug} from './tree-collision-debug.mjs';
import {RoadTour,buildRoadNetwork,buildClearanceSampler} from '../authoring/road-tour.mjs';
import {createChunkedTerrainLod} from './terrain-chunks.mjs';
import {buildTerrainPreview} from './terrain-preview.mjs';
import {terrainTexturePoolFor} from './terrain-texture-pool.mjs';
import {craneSpawnPlacements} from '../authoring/crane-spawn-placements.mjs';
import {catalogBindingFor,catalogMapAssetsAt} from '../authoring/catalog-world-policy.mjs';
import {createLayerDemand} from './layer-demand.mjs';
import {loadRailGeometry} from '../authoring/rail-geometry.mjs';
import {createRegionRevealQueue,prepareRegionChunks} from './progressive-loading.mjs';
import {readWorldCatalog,loadRegionCatalog} from './load-region-catalog.mjs';
import {loadRegionCranes} from './load-region-cranes.mjs';
import {SurfaceDecalPass} from '../authoring/surface-decal-pass.mjs';
import {createTerrainExcavationMask} from '../authoring/terrain-excavation-mask.mjs';
import {createRegionLayerVisibility} from './region-layer-visibility.mjs';
import {packRoadAssembly,unpackRoadAssembly,snapshotRoadGroups} from './road-assembly-pack.mjs';
import {prepareFirstFrameMaterials,prepareRegionEnvironment,renderedModelGeometries} from './first-frame-materials.mjs';
import {splitVertices} from '../authoring/split-vertices.mjs';
import {completeLoadTasks} from './load-tasks.mjs';
import {SceneColorFinishEffect} from '../authoring/safe-ssao.mjs';
import {BatchedMesh3D,Container3D,Geometry3D,Material3D,Mesh3D} from '@pixi/3d';
import {createCompactProvider} from './compact-provider.mjs';
import {parseGlb,WIDTH,HEIGHT} from '../authoring/terrain-tools.mjs';
import {terrainSurfaceSampler as heightSampler} from '../authoring/terrain-surface.mjs';
import {waterSurfaceSampler} from './water-surface.mjs';
import { regionGroundHeightRange, sampleRegionTopSurface } from './region-ground-surface.mjs';
import {LiveTerrainPass} from '../authoring/live-terrain.mjs';
import {RoadShoulderPass} from '../authoring/road-shoulders.mjs';
import {createRoadTransitions} from '../authoring/road-transitions.mjs';
import {loadRoadDecals} from '../authoring/world-road-decals.mjs';
import {loadWorldModels} from '../authoring/world-models.mjs';
import {clipWorld,clipWorldSteps} from '../authoring/world-geometry.mjs';
import {loadWorldDetails} from '../authoring/world-details.mjs';
import {effectLayers} from '../authoring/world-effect-policy.mjs';
import {createNativeWaterMaterial} from '../authoring/native-water-material.mjs';
import {packedWeatherSurfaceBit as weatherSurfaceBit,packWeatherSurfaceTextures} from '../authoring/weather-surface.mjs';
import {buildRegionShell,shellDepthBit,REGION_SHELL_COLOR} from '../authoring/region-shell.mjs';
import {framedMaterialBits,createRegionFramePreparation} from './spatial-frame.mjs';

// Native height samplers each own an immutable asset snapshot. Their identities
// change on preview refinement, water loading, and region replacement.
const groundSampleIds=new WeakMap();
let nextGroundSampleId=0;
function groundSampleId(sample){
 if(!sample)return 0;
 let id=groundSampleIds.get(sample);
 if(id===undefined){id=++nextGroundSampleId;groundSampleIds.set(sample,id);}
 return id;
}

function properties(value){const keys=new Set();for(let p=value;p&&p!==Object.prototype;p=Object.getPrototypeOf(p))for(const key of Object.getOwnPropertyNames(p))if(!key.startsWith('_')&&key!=='constructor')keys.add(key);return keys;}
export async function loadCompactRegion({baseUrl,entry,signal:externalSignal,frame,renderer,onProgress=()=>{},prepareTerrain=()=>{},progressive=true,adaptiveStreaming=false,compactModelTextures=false,modelLod=false,foliageLod=true,terrainLod=false,adaptiveTextures=false,frustumCulling=true,modelLights=true,waterReflections=true,vegetationShadows=true,vegetationWind=true,vegetationDensity='full',onSceneReady=()=>{},priorityPosition,layers={},solidMap=false,wireframeGeometry,terrainSurface='native',terrainMapTexture,onSceneCreated=()=>{},scheduleModelTask,retainCompactAssets=true,deferTerrainDetail=false,scheduleLayerTask=task=>task()}){
 prepareAtlasRetirement(renderer);
 const started=performance.now(),lifetime=new AbortController(),signal=externalSignal?AbortSignal.any([externalSignal,lifetime.signal]):lifetime.signal;
 const homePreview=entry.profile==='home-solid-v1';
 const homeRegion=homePreview||entry.profile==='home-native-v1';
 const availableLayers=flags=>homeRegion?{...flags,roads:false,decals:false,puddles:false,effects:false}:flags;
 if(homeRegion){layers=availableLayers(layers);adaptiveTextures=false;}
 if(homePreview)solidMap=true;
 if(solidMap&&terrainSurface!=='map')terrainSurface='plain';
 const provider=await createCompactProvider({baseUrl,entry,solidMap,compactModelTextures,signal,onProgress,scheduleModelTask,retainCompactAssets,deferTerrainDetail}),{json,binary,zipped,texture}=provider,region=entry.id,root=new Container3D({label:'Foxhole Region '+entry.id,eventMode:'none'}),ownedGeometry=new Set(),ownedMaterial=new Set(),excavationMask=createTerrainExcavationMask({stableVolumes:Boolean(frame)}),waterMask=createTerrainExcavationMask({openTop:false,stableVolumes:Boolean(frame)});let weatherMaterials=[];const containedWater=new Set(),fireMaterials=new Set();const shellWalls=[];let shellEdgeFlags=[];
 const nativeGroundCutouts=new WeakMap(),nativeWaterStencils=new WeakMap();
 // Map assets own their authored LOD; host placed-object simplification must not replace it.
 Object.defineProperty(root,Symbol.for('nixie.spatial.full-detail-root'),{value:true});
 let grass,grassData;
 let roads,roadTransitions,waterMat,weatherTextures={},packedWeather,disposed=false,cleaned=false,loading=true,terrainLoaded=false,terrainPreview,terrainChunks,sourceMaxHeight=256,environment,warState=null,sharedActorVisibility,layerFlags=layers,revealedBatches=0;
 const terrainMapImage=createTerrainMapImageSource({loadDefault:()=>texture(region+'/map/terrain.webp'),initial:terrainMapTexture,signal});
 const windMaterials=createVegetationWind({frame,enabled:vegetationWind});
 const catalogLights=catalogLightBudgetFor(renderer||root),lightCamera=new Float64Array(3);
 const modelGroups=new Map(),detailGroups=new Map(),modelStreams=new Map();let detailCamera=priorityPosition?{position:priorityPosition}:null;let demand,layerProgress,initialComplete=false,layerCycleStarted=null,preparedMs=0;
 const geo=g=>(ownedGeometry.add(g),g);
 function mat(m){
  const extraBits=m.extraBits??m._extraBits;
  if(frame&&extraBits?.length){const original=m;m=new original.constructor({extraBits:framedMaterialBits([...original._featureBits||[],...extraBits]),alphaMode:original.alphaMode,alphaCutoff:original.alphaCutoff,doubleSided:original.doubleSided,vertexColors:original.vertexColors,flatShading:original.flatShading,fog:original.fog});
   for(const key of properties(original.data)){const v=original.data[key];if(typeof v==='number'||ArrayBuffer.isView(v)||Array.isArray(v))m.data[key]=ArrayBuffer.isView(v)?v.slice():v;}
   for(const key of properties(original.textures))if(original.textures[key]?.source)m.textures[key]=original.textures[key];m._passBit=original._passBit;m.state.depthMask=original.state.depthMask;m.state.blendMode=original.state.blendMode;original.destroy();}
  if((m.extraBits??m._extraBits)?.some(bit=>bit.name.startsWith('nativeGroundExcavation:')))excavationMask.bind(m);ownedMaterial.add(m);if(framePreparation)m.data.foxholeFrame=framePreparation.frame;return m;
 }
 const status=(phase,progress=layerProgress)=>{provider.report(phase,progress);},liveTerrainPass=new LiveTerrainPass(),roadShoulders=new RoadShoulderPass({terrainPass:liveTerrainPass,geo,release:g=>{ownedGeometry.delete(g);if(!g.destroyed)g.destroy(true);}}),passes=[liveTerrainPass,roadShoulders,new SurfaceDecalPass(),new SceneColorFinishEffect()];
 liveTerrainPass.excavationMask=excavationMask;liveTerrainPass.wireframeGeometry=wireframeGeometry;
 if(frame)liveTerrainPass.frame=new Float32Array([frame.x,-frame.y,frame.scale,0]);
 const hexBit={name:'foxholeHexBoundary',gpu:{fragment:{material:'if (input.vPosition.y < -220.0 || abs(input.vPosition.z) > 945.0 || abs(input.vPosition.x) + abs(input.vPosition.z) * 0.577777778 > 1092.0) { discard; }'}},gl:{fragment:{material:'if(vPosition.y<-220.0 || abs(vPosition.z)>945.0 || abs(vPosition.x)+abs(vPosition.z)*0.577777778>1092.0) discard;'}}};
 const weatherMaterial=m=>{for(const [key,value]of Object.entries(weatherTextures))if(key in m.textures)m.textures[key]=value;weatherMaterials.push(m);m.data.surfaceWeather=[0,0,0,0];return m;};
 let terrainOverlays={rdz:false,topo:false};
 let retirement,refinement,streamRetirements=[];let resolveDisposal,rejectDisposal;const disposal=new Promise((resolve,reject)=>{resolveDisposal=resolve;rejectDisposal=reject;});void disposal.catch(()=>{});
 let sample,sampleWater,sourceWaterMaxHeight,releasePreparation,releaseEnvironmentPreparation;
 let nativeGroundTerrain, nativeGroundWater;
 function terrainGeometry(parsed,includeUvs=true){
  const positions=parsed.view(0),normals=parsed.view(1),indices=parsed.view(2);
  let uvs;
  if(includeUvs){
   uvs=new Float32Array(positions.length/3*2);
   for(let i=0;i<positions.length/3;i++){
    uvs[i*2]=(positions[i*3]+WIDTH/2)/WIDTH;
    uvs[i*2+1]=(HEIGHT/2-positions[i*3+2])/HEIGHT;
   }
  }
  return geo(new Geometry3D({positions,normals,indices,uvs,quantizeNormals:false}));
 }
 // Progressive publication is independent of camera-driven residency. Retain
 // enabled layers after their first request in the progressive resident mode.
 const residentFlags=Object.fromEntries(['terrain','water','shell','building','structures','rocks','trees','vegetation','infrastructure','roads','decals','puddles','effects'].map(key=>[key,layers[key]!==false]));
 const loadFlags=()=>adaptiveStreaming?layerFlags:progressive?residentFlags:{};
 function prepareNode(node=root){setRegionFrustumCulling(node,frustumCulling);framePreparation?.prepare(node);}
 const streamingBusy=()=>[...modelStreams.values()].some(stream=>stream.busy);
 function cleanup(){if(cleaned)return;cleaned=true;treeDebug?.dispose();grass?.destroy();signal.removeEventListener('abort',destroy);reveal?.dispose();demand?.dispose();releasePreparation?.();releaseEnvironmentPreparation?.();provider.destroy();terrainChunks?.destroy();for(const pass of passes)pass.destroy();for(const group of modelGroups.values()){group.catalog?.destroy();group.cranes?.destroy();group.world?.dispose();}windMaterials.destroy();root.removeFromParent();root.destroy({children:true});for(const g of ownedGeometry)if(!g.destroyed)g.destroy(true);for(const m of ownedMaterial)if(!m.destroyed)m.destroy();containedWater.clear();fireMaterials.clear();excavationMask.destroy();waterMask.destroy();packedWeather?.destroy(true);}
 function retire(){
  if(retirement)return retirement;
  retirement=(async()=>{
   const streams=[...streamRetirements,...[...modelStreams.values()].map(stream=>stream.dispose())];
   const settled=await Promise.allSettled([demand?.whenSettled(),refinement?.catch(()=>{}),...streams]);
   const chunks=terrainChunks;cleanup();
   const barriers=await Promise.allSettled([provider.whenDisposed?.(),liveTerrainPass.whenDisposed?.(),chunks?.whenDisposed?.()]);
   const failure=[...settled,...barriers].find(result=>result.status==='rejected');if(failure)throw failure.reason;
  })();
  retirement.then(resolveDisposal,rejectDisposal);return retirement;
 }
 function destroy(){if(disposed)return;disposed=true;root.removeFromParent();const busy=refinement||demand?.busy||streamingBusy();lifetime.abort();streamRetirements=[...modelStreams.values()].map(stream=>stream.dispose());for(const task of streamRetirements)Promise.resolve(task).catch(()=>{});if(!loading){if(!busy){try{cleanup();}catch(error){rejectDisposal(error);throw error;}}void retire().catch(()=>{});}}
 signal.addEventListener('abort',destroy,{once:true});
 const framePreparation=frame?createRegionFramePreparation({root,materials:ownedMaterial,terrainPass:liveTerrainPass},frame,wireframeGeometry):null;
 const reveal=progressive?createRegionRevealQueue({signal}):null;
 // Give camera frames a chance to run between large seam meshes. Meshes
 // finish before publication, and each step checks whether its cell still needs it.
 const clipping=adaptiveStreaming&&progressive?createRegionRevealQueue({signal,budgetMs:3}):null;
 function clipStreamedModel(vertices,indices,matrix,taskSignal){
  if(vertices.length+indices.length/3<8192)return clipWorld(vertices,indices,matrix);
  return finishClip();
  async function finishClip(){
   const steps=clipWorldSteps(vertices,indices,matrix,4096);
   for(;;){
    const result=await clipping.run(()=>{taskSignal.throwIfAborted();return steps.next();});
    if(result.done)return result.value;
   }
  }
 }
 const targets={roads:[],water:[],shell:[],decals:[]};
 const applyLayers=createRegionLayerVisibility({targets,details:{syncLayers:flags=>{for(const detail of detailGroups.values())detail.syncLayers(flags);}},terrain:liveTerrainPass,shoulders:roadShoulders});
 // Older clients only provided a Solid override. A current client sends
 // the preference for the active style, including explicit false in Textured.
 const waterOverlaysEnabled=options=>options.waterOverlays??(!solidMap||options.solidWater===true);
 function syncPlanningOverlays(waterChanged=false){
  const changed=liveTerrainPass.setPlanningOverlays(terrainOverlays,warState);
  if(waterMat&&(changed||waterChanged)){
   liveTerrainPass.planning.bindWater(waterMat,waterOverlaysEnabled(terrainOverlays));
  }
 }
 const actorVisible=actor=>sharedActorVisibility?.visible(actor)??true;
 function initializeActorVisibility({prototypes}){
  if(sharedActorVisibility)return;
  sharedActorVisibility=createWorldActorVisibility({region,prototypes});
  sharedActorVisibility.setWarState(warState);
  for(const detail of detailGroups.values())detail.setActorVisibility(actorVisible);
 }
 function applyGroupWarState({world,cranes,catalog}){
  if(!world)return;
  world.setWarState(warState);
  cranes?.setActorVisibility?.(world.actorVisible);
  catalog?.setWarState(warState,world.actorVisible);
 }
 function applyWarState(){
  sharedActorVisibility?.setWarState(warState);
  for(const group of modelGroups.values())applyGroupWarState(group);
  for(const detail of detailGroups.values())detail.setActorVisibility(actorVisible);
 }

 function refresh(){applyLayers(layerFlags,true);}
 function order(){let index=0;for(const label of ['Water','Region Shell']){const child=root.children.find(c=>c.label===label);if(child)root.setChildIndex(child,index++);}}
 const publishBatch=progressive?build=>reveal.run(()=>{signal.throwIfAborted();const batch=build();prepareNode(batch);revealedBatches++;scene.prepareFirstFrame(renderer,batch);return batch;}):build=>build();
 const publishStaticBatch=build=>publishBatch(()=>{
  const batch=build();
  // Native scenery and catalog placements retain their authored slot bounds.
  // Studio can reject a whole batch before running its per-slot forward cull.
  if(batch instanceof BatchedMesh3D)batch[Symbol.for('nixie.spatial.static-forward-batch')]=true;
  return batch;
 });
 let showTreeCollision=false,treeDebug;
 function syncTreeCollision(){
  if(disposed||!placementData)return;
  // A live WebGPU batch can retain bindings to the overlay's storage buffer.
  // Allocate on first use and release it with the rest of the region in cleanup().
  if(treeDebug){
   treeDebug.root.visible=showTreeCollision;
  }else if(showTreeCollision){
   treeDebug=createTreeCollisionDebug(placementData);
   root.addChild(treeDebug.root);
   prepareNode(treeDebug.root);
  }
 }
 let roadHit,placementData,blockers,obstacles,placementAssets,placementRevision=0;
 const scene={get placementReady(){return !!placementData;},
  get placementRevision(){return placementRevision;},
  get roadRevision(){return !disposed&&layerFlags.roads!==false&&roadHit?groundSampleId(roadHit):0;},
  sampleRoad(x,y){return !disposed&&layerFlags.roads!==false&&roadHit?roadHit.elevation(x,y):null;},
  intersectsRoad(polygon){return !!roadHit?.(polygon);},
  blocksPlacement(polygon,assets,subjectKind){
   if(!placementData)return false;
   if((blockers??=treeBlockers(placementData,frame,scene.sampleGround))(polygon))return true;
   if(assets!==placementAssets){placementAssets=assets;obstacles=null;}
   obstacles??=obstacleBlockers(placementData,frame,actorVisible,assets,scene.sampleGround,sample,warState);
   return obstacles(polygon)||!!roadHit?.(polygon,subjectKind);
  },
  root,passes,whenDisposed:()=>disposal,combinedPasses:{terrain:passes[0],shoulders:passes[1]},sharedPasses:{surfaceDecals:passes[2],colorFinish:passes[3]},metrics:provider.metrics,get environment(){return environment;},get sites(){return [...modelGroups.values()].flatMap(group=>group.world?.sites||[]);},scene:{get counts(){const counts={failed:[],lodFailures:[],byCategory:{},catalog:{visible:0,byAsset:{}}};for(const [key,group]of modelGroups){if(key==='bridges')continue;for(const [name,value]of Object.entries(group.world?.counts||{})){if(name==='minY')counts.minY=Math.min(counts.minY??Infinity,value);else if(name==='maxY')counts.maxY=Math.max(counts.maxY??-Infinity,value);else if(typeof value==='number')counts[name]=(counts[name]||0)+value;else if(Array.isArray(value))counts[name]=[...(counts[name]||[]),...value];else if(name==='byCategory')Object.assign(counts.byCategory,value);else if(name==='catalog'){counts.catalog.visible+=value.visible||0;for(const [asset,n]of Object.entries(value.byAsset||{}))counts.catalog.byAsset[asset]=(counts.catalog.byAsset[asset]||0)+n;}}}return counts;}},
  get renderBounds(){
   if(!frame)return null;
   // Include the region shell and give structures and effects room beyond the terrain.
   const pad=256,halfWidth=(WIDTH/2+pad)*frame.scale,halfHeight=(HEIGHT/2+pad)*frame.scale;
   return {minX:frame.x-halfWidth,maxX:frame.x+halfWidth,minY:-frame.y-halfHeight,maxY:-frame.y+halfHeight,
    minZ:-pad*frame.scale,maxZ:(Math.max(0,sourceMaxHeight)+pad)*frame.scale};
  },
  async createRoadTour(){
   signal.throwIfAborted();const source=await json(region+'/roads/tour-source.json');signal.throwIfAborted();
   const batches=[...modelGroups.values()].flatMap(group=>group.world?.clearanceBatches||group.world?.batches||[]);
   const tour=new RoadTour(buildRoadNetwork(source),{terrain:sample,clearance:buildClearanceSampler(batches,sample)});
   if(!loading&&!demand?.busy&&!streamingBusy())provider.finish();return tour;
  },
  setShellEdges(visible){shellEdgeFlags=visible;shellWalls.forEach((wall,i)=>wall.visible=visible[i]!==false);},
  setWarState(state){if(state===warState)return;warState=state;obstacles=null;placementRevision++;syncPlanningOverlays();applyWarState();},
  setTerrainMapImage(loader){if(!terrainMapImage.set(loader)||terrainSurface!=='map')return Promise.resolve(false);return liveTerrainPass.updateMapTexture(terrainMapImage.read);},
  setPlanningOverlays(options={}){const waterChanged=waterOverlaysEnabled(terrainOverlays)!==waterOverlaysEnabled(options);terrainOverlays=options;syncPlanningOverlays(waterChanged);},
  setTreeCollision(enabled){
   if(!frame||disposed||enabled===showTreeCollision)return;
   showTreeCollision=enabled;
   syncTreeCollision();
   if(enabled&&!placementData)void metadata().catch(error=>{
    if(!disposed)console.warn('Unable to load tree collision data',error);
   });
  },
  setModelLights(enabled){if(enabled!==modelLights){modelLights=enabled;catalogLights.invalidate();}},
  setWaterReflections(enabled){waterReflections=enabled!==false;if(waterMat)waterMat.data.waterReflectionStrength=waterReflections?1:0;for(const material of containedWater)material.data.waterReflectionStrength=waterReflections?1:0;},
  prepareWindShadows:prepareVegetationWindShadows,
  prepareWaterSurfaceDepth: solidMap ? undefined : prepareWaterSurfaceDepth,
  setVegetationWind:enabled=>windMaterials.setEnabled(enabled),
  setVegetationShadows(enabled){vegetationShadows=enabled!==false;for(const group of modelGroups.values())group.world?.setVegetationShadows?.(vegetationShadows);},
  setFrustumCulling(enabled){if(frustumCulling===enabled)return;frustumCulling=enabled;setRegionFrustumCulling(root,enabled);if(terrainChunks)terrainChunks.frustumCulling=enabled;scene.metrics.frustumCulling=enabled;},
  setLayers(layers={}){layers=availableLayers(layers);for(const key in layers)if(layers[key]!==layerFlags[key]){catalogLights.invalidate();break;}layerFlags=layers;applyLayers(layers);if(adaptiveStreaming)demand?.setLayers(layers);else if(progressive){let changed=false;for(const key in residentFlags)if(!residentFlags[key]&&layers[key]!==false){residentFlags[key]=true;changed=true;}if(changed)demand?.setLayers(residentFlags);}},
  async whenLayersReady(){await demand?.whenIdle();},
  setGroundCutouts(volumes){
   const native=frame?volumes.map(volume=>{
    let transformed=nativeGroundCutouts.get(volume);
    if(!transformed){
     transformed=volume.map(([x,y,z])=>[(x-frame.x)/frame.scale,z/frame.scale,(y+frame.y)/frame.scale]);
     nativeGroundCutouts.set(volume,transformed);
    }
    return transformed;
   }):volumes;
   if(excavationMask.set(native,sourceMaxHeight)){
    grass?.invalidate();
    for(const group of modelGroups.values())group.world?.setExcavations(excavationMask);
   }
  },
  setWaterStencils(triangles){
   const volumes=triangles.map(triangle=>{
    const previous=nativeWaterStencils.get(triangle);
    if(previous)return previous;
    const points=triangle.map(([x,y,z])=>frame?[(x-frame.x)/frame.scale,z/frame.scale,(y+frame.y)/frame.scale]:[x,z,y]);
    // Match the native map water stencil depth interval.
    const volume=[-2,.1].flatMap(offset=>points.map(([x,y,z])=>[x,y+offset,z]));
    if(frame)nativeWaterStencils.set(triangle,volume);
    return volume;
   });
   waterMask.set(volumes,0);
  },
  sampleWater(x,y,minimum=-Infinity){
   if(disposed||!sampleWater||layerFlags.water===false)return null;
   const scale=frame?.scale||1,nx=frame?(x-frame.x)/scale:x,nz=frame?-(y-frame.y)/scale:y;
   if(Math.abs(nz)>945||Math.abs(nx)+Math.abs(nz)*.577777778>1092)return null;
   const localMinimum=scale>0?minimum/scale:-Infinity;
   const pad=Number.isFinite(localMinimum)?8*Number.EPSILON*Math.max(1,Math.abs(localMinimum)):0;
   const height=sampleWater(nx,nz,localMinimum-pad);
   const worldHeight=height===null?null:height*scale;
   return worldHeight!==null&&worldHeight>minimum?worldHeight:null;
  },
  sampleTopSurface(x, y, terrainEnabled, waterEnabled) {
   if (disposed) return null;
   return sampleRegionTopSurface(frame, terrainEnabled && terrainLoaded ? sample : null,
    waterEnabled && layerFlags.water !== false ? sampleWater : null, sourceWaterMaxHeight, x, y);
  },
  get waterMaximum() {
   if (disposed || !sampleWater || layerFlags.water === false) return -Infinity;
   // The triangle sampler tolerates small roundoff outside triangle edges.
   return Number.isFinite(sourceWaterMaxHeight) ? (sourceWaterMaxHeight + 0.01) * (frame?.scale || 1) : undefined;
  },
  get groundMaximum(){
   if(disposed)return undefined;
   const terrain=terrainLoaded&&layerFlags.terrain!==false,water=sampleWater&&layerFlags.water!==false;
   if((terrain&&!Number.isFinite(sourceMaxHeight))||(water&&!Number.isFinite(sourceWaterMaxHeight)))return undefined;
   const highest=Math.max(terrain?sourceMaxHeight:-Infinity,water?sourceWaterMaxHeight:-Infinity);
   // The triangle samplers accept small barycentric roundoff at mesh edges.
   return Number.isFinite(highest)?(highest+0.01)*(frame?.scale||1):undefined;
  },
  groundHeightRange(minX, minY, maxX, maxY, terrainEnabled = true, waterEnabled = true) {
   if (disposed) return null;
   return regionGroundHeightRange(frame, terrainEnabled && terrainLoaded ? sample : null,
    waterEnabled && layerFlags.water !== false ? sampleWater : null, minX, minY, maxX, maxY);
  },
  terrainMarqueeSource(terrainEnabled, waterEnabled) {
   if (disposed || (frame && (!(frame.scale > 0) || !Number.isFinite(frame.scale)))) return null;
   const terrain = terrainEnabled && terrainLoaded, water = waterEnabled && sampleWater && layerFlags.water !== false;
   // The simplified map preview keeps using its own sampler until the native terrain arrives.
   if ((terrain && !nativeGroundTerrain) || (water && !nativeGroundWater)) return null;
   return { frame, terrain: terrain ? nativeGroundTerrain : null, water: water ? nativeGroundWater : null, maximum: this.groundMaximum };
  },
  get groundRevision(){if(disposed)return '0:0';return groundSampleId(terrainLoaded?sample:null)+':'+groundSampleId(layerFlags.water!==false?sampleWater:null);},
  mapAssetsAt(x,y){if(disposed)return [];const nx=frame?(x-frame.x)/frame.scale:x,nz=frame?-(y-frame.y)/frame.scale:y;return [...new Set([...modelGroups.values()].flatMap(group=>group.world?catalogMapAssetsAt(group.world.catalogPlacements||[],warState,nx,nz,group.world.actorVisible):[]))];},
  sampleGround(x,y,visibleOnly=false){if(disposed||!terrainLoaded)return null;const nx=frame?(x-frame.x)/frame.scale:x,nz=frame?-(y-frame.y)/frame.scale:y;if(Math.abs(nz)>945||Math.abs(nx)+Math.abs(nz)*.577777778>1092)return null;const height=sample(nx,nz);
   if(height===null || (visibleOnly && excavationMask.contains([nx,height,nz])))return null;
   return height*(frame?.scale||1);},
  prepareFirstFrame(renderer,node=root){releasePreparation=prepareFirstFrameMaterials(renderer,renderedModelGeometries(node),root);},
  update({camera,lodScale=1,wind,time:windTime,deltaMS=16.67}={}){time+=deltaMS/1000;for(const material of fireMaterials)material.data.fireTime=time;windMaterials.update(Number.isFinite(windTime)?windTime:time,wind,camera);if(waterMat){waterMat.data.waterTime=time;waterMat.data.waterReflectionStrength=waterReflections?1:0;}for(const material of containedWater){material.data.waterTime=time;material.data.waterReflectionStrength=waterReflections?1:0;}for(const detail of detailGroups.values())detail.update(time,wind,camera);if(camera){detailCamera=camera;
   const showGrass=layerFlags.vegetation!==false&&layerFlags.terrain!==false&&terrainLoaded;
   if(showGrass&&grassData){
    const input=grassData;grassData=null;
    createLandscapeGrass(root,input,sample,excavationMask,vegetationDensity,signal,windMaterials,frame?liveTerrainPass.frame:null).then(result=>{
     if(signal.aborted){result.destroy();return;}
     grass=result;scene.metrics.landscapeGrass=grass.stats;
    }).catch(error=>{if(!signal.aborted)console.warn('Landscape grass unavailable',error);});
   }
   grass?.update(camera,showGrass);
   if(layerFlags.vegetation!==false){
    if(adaptiveStreaming){
     for(const [key,group] of modelGroups)if(key.startsWith('vegetation/'))group.world?.updateDecorativeVisibility(camera);
    }else modelGroups.get('vegetation')?.world?.updateDecorativeVisibility(camera);
   }
   // Only geometry sees the reduced pixel budget. Keep culling, textures and grass at viewport resolution.
   const lodCamera=lodScale===1?camera:{...camera,height:camera.height*lodScale};
   const p=camera.position,s=frame?.scale||1;lightCamera[0]=frame?p[0]*s+frame.x:p[0];lightCamera[1]=frame?p[2]*s-frame.y:p[1];lightCamera[2]=frame?p[1]*s:p[2];catalogLights.update(lightCamera,camera.planes);if(adaptiveStreaming)for(const stream of modelStreams.values())stream.update(camera);if(terrainLod)terrainChunks?.update(lodCamera,liveTerrainPass.visible,terrainOverlays.topo);if(adaptiveTextures)liveTerrainPass.updateQuality?.(camera);if(modelLod)for(const group of modelGroups.values())group.world?.lod?.update(lodCamera);
   else if(foliageLod&&!adaptiveStreaming){
    modelGroups.get('trees')?.world?.foliageLod?.update(camera);
    modelGroups.get('vegetation')?.world?.foliageLod?.update(camera);
   }
  }},destroy};let time=0;
 scene.metrics.catalogLights=catalogLights.metrics;
 onSceneCreated(scene);
 // Every task checks its own lifetime before asking the shared provider for more
 // work. A shared request already in flight may finish into the region cache.
 function taskContext(taskSignal,label){
  const taskRoot=root.addChild(new Container3D({label})),geometry=new Set(),materials=new Set(),modelLease=provider.createModelLease?.();
  const checked=fn=>async(...args)=>{taskSignal.throwIfAborted();const result=await fn(...args);taskSignal.throwIfAborted();return result;};
  return {root:taskRoot,signal:taskSignal,json:checked(id=>json(id,{signal:taskSignal})),zipped:checked(zipped),binary:checked(id=>binary(id,{signal:taskSignal})),texture:checked(texture),model:checked(modelLease?modelLease.get:provider.model),
   geo:g=>{if(taskSignal.aborted){g.destroy(true);taskSignal.throwIfAborted();}geometry.add(g);return geo(g);},
   mat:m=>{if(taskSignal.aborted){m.destroy();taskSignal.throwIfAborted();}const value=mat(m);materials.add(value);return value;},
   rollback(){modelLease?.release();taskRoot.removeFromParent();taskRoot.destroy({children:true});for(const g of geometry){ownedGeometry.delete(g);if(!g.destroyed)g.destroy(true);}for(const m of materials){ownedMaterial.delete(m);containedWater.delete(m);fireMaterials.delete(m);if(!m.destroyed)m.destroy();}}
  };
 }
 let catalogReady,worldData,effectMetadataReady,retireRoads,retireDecals;const modelMetadata=new Map();
 const modelJson=id=>{if(!/\/(?:lod-manifest|night-materials)\.json$/.test(id))return json(id);if(!modelMetadata.has(id))modelMetadata.set(id,json(id).catch(error=>{modelMetadata.delete(id);throw error;}));return modelMetadata.get(id);};
 const metadata=()=>worldData??=json(region+'/world.json').then(normalizeWorldModelLayers).then(data=>{
  if(!solidMap)grassData=data.landscapeGrass;
  if(frame){
   placementData=data;
   syncTreeCollision();
  }
  return data;
 });
 async function weather(taskSignal){
  const entries=Object.entries({weatherSnow:'snow',weatherBump:'normal',weatherMask:'mask',weatherNoise:'noise'}),loaded=new Array(entries.length);let next=0,failed=false;
  // Limit concurrent image decoding, and drain both workers before cleanup on error.
  await completeLoadTasks(Array.from({length:2},async()=>{try{while(!failed&&next<entries.length){const i=next++,[slot,file]=entries[i];taskSignal.throwIfAborted();const value=await texture(region+'/terrain-live/weather/'+file+'.png',true);taskSignal.throwIfAborted();loaded[i]=[slot,value];}}catch(error){failed=true;throw error;}}));
  taskSignal.throwIfAborted();Object.assign(weatherTextures,Object.fromEntries(loaded));packedWeather=packWeatherSurfaceTextures(weatherTextures.weatherSnow,weatherTextures.weatherMask);weatherTextures.weatherSnow=packedWeather;
 }

 const catalog=()=>catalogReady??=readWorldCatalog({baseUrl,signal,onAsset:provider.trackExternalAsset});
 async function models(key,taskSignal,bridgesOnly=false,category=key,cellData){
  const ctx=taskContext(taskSignal,'World '+key),group={};modelGroups.set(key,group);let catalogTask;
  // Layout ownership exists before native models finish. Start the independent
  // catalog work there; settle both producers before rollback on any failure.
  const startCatalog=manifest=>catalogTask??=loadRegionCatalog({solidMap,compactModelTextures,flagSurfacePass:true,baseUrl,scheduleModelTask,renderer,catalog:manifest,layers:group.world.layers,placements:group.world.catalogPlacements,signal:taskSignal,onAsset:provider.trackExternalAsset,progressive,publishBatch:publishStaticBatch,getWarState:()=>warState,actorVisible:group.world.actorVisible,lightBudget:catalogLights,lightsEnabled:()=>modelLights,frame}).then(value=>({value}),error=>({error,failed:true}));
  const prepareWater=createContainedWaterResolver(async profile=>{
   const prepared=await createNativeWaterMaterial({region,json:ctx.json,texture:ctx.texture,hexBit,contained:profile});
   const material=ctx.mat(prepared.material);material.data.waterTime=time;material.data.waterReflectionStrength=waterReflections?1:0;containedWater.add(material);return material;
  });
  const prepareFire=createFireStaticResolver((original,profile)=>{taskSignal.throwIfAborted();const material=ctx.mat(createFireStaticMaterial(original,profile));material.data.fireTime=time;fireMaterials.add(material);return material;});
  const prepareRockSnow=category==='rocks'&&!homeRegion
   ?createRockSnowBlendResolver(name=>ctx.texture(region+'/terrain-live/weather/'+name+'.png',true),ctx.mat)
   :null;
  const prepareMaterials=solidMap?undefined:async (source,prototype)=>new Map([
   ...(await prepareWater(source)),...(await prepareFire(source)),...(prepareRockSnow?await prepareRockSnow(source,prototype):[]),
  ]);
  try{taskSignal.throwIfAborted();const manifest=bridgesOnly?undefined:await catalog();
   const visibilityData=await metadata();initializeActorVisibility(visibilityData);
   group.world=await loadWorldModels({solidMap,flagSurfacePass:true,region,json:async id=>{taskSignal.throwIfAborted();const value=await modelJson(id);taskSignal.throwIfAborted();return value;},status,root:ctx.root,assetUrl:provider.url,loadModel:ctx.model,signal:taskSignal,batchLayout:'category',catalogResourceFields:true,catalog:manifest,worldData:cellData||await metadata(),visibilityData,actorVisibility:sharedActorVisibility,categories:bridgesOnly?undefined:[category],bridgesOnly,progressive,optimize:modelLod,retainLodRecords:false,vegetationDensity,vegetationShadows,windMaterials,prepareMaterials,priorityPosition,
    simplifyOverview:provider.simplifyOverview,spatialBatches:!cellData,foliageLod:foliageLod&&!adaptiveStreaming,
    publishBatch:build=>publishStaticBatch(()=>{taskSignal.throwIfAborted();return build();}),
    clipCrossing:clipping&&initialComplete&&cellData?clipStreamedModel:undefined,
    onLayout(world){
     group.world=world;
     world.setExcavations(excavationMask);
     world.setWarState(warState);
     if(!bridgesOnly){
      const layer=world.layers[category];
      layer.visible=layerFlags[category]!==false;
      (targets[category]??=[]).push(layer);
      void startCatalog(manifest);
     }
    },teamAt:()=> 'NONE',
    flagTexture:team=>nativeFactionFlagTexture(baseUrl,team,{onAsset:provider.trackExternalAsset})});
   if(group.world.counts.failed.length||group.world.counts.lodFailures.length)throw Error('Region model load incomplete: '+JSON.stringify([...group.world.counts.failed,...group.world.counts.lodFailures].slice(0,3)));
   group.dispose=()=>{group.catalog?.destroy();group.cranes?.destroy();group.world?.dispose();modelGroups.delete(key);if(!bridgesOnly)targets[category]=(targets[category]||[]).filter(layer=>layer!==group.world?.layers[category]);ctx.rollback();};
   if(bridgesOnly){ctx.root.visible=false;return;}
   if(category==='structures'){const data=cellData||await metadata();const placements=craneSpawnPlacements({prototypes:data.prototypes.filter(p=>!catalogBindingFor(p,manifest))});group.cranes=await loadRegionCranes({solidMap,compactModelTextures,baseUrl,scheduleModelTask,renderer,onAsset:provider.trackExternalAsset,root:group.world.layers[key],placements,signal:taskSignal,publishBatch,getActorVisible:()=>group.world.actorVisible});}
   const catalogResult=await startCatalog(manifest);if(catalogResult.failed)throw catalogResult.error;group.catalog=catalogResult.value;
   taskSignal.throwIfAborted();group.world.counts.cranePlacements=group.cranes?.count||0;group.world.counts.catalog=group.catalog.summary;applyGroupWarState(group);framePreparation?.prepare(ctx.root);scene.prepareFirstFrame(renderer,ctx.root);return group;
  }catch(error){const catalogResult=await catalogTask;if(!group.catalog)catalogResult?.value?.destroy();group.catalog?.destroy();group.cranes?.destroy();group.world?.dispose();modelGroups.delete(key);if(!bridgesOnly)targets[category]=(targets[category]||[]).filter(layer=>layer!==group.world?.layers[category]);ctx.rollback();throw error;}
 }
 async function streamModels(category,taskSignal){
  if(!adaptiveStreaming){await models(category,taskSignal,false,category);return;}
  const data=await metadata(),cells=modelCells(data,category),stream=createModelCellStream({cells,signal:taskSignal,
   load:(cell,cellSignal)=>models(category+'/'+cell.id,cellSignal,false,category,cell.data),
   onChange:states=>{scene.metrics.modelCells??={};scene.metrics.modelCells[category]={resident:states.filter(s=>s.loaded).length,loading:states.filter(s=>s.loading).length,total:cells.length};
    if(initialComplete&&!disposed){const active=streamingBusy()||demand?.busy,failed=states.find(state=>state.requested&&state.error);if(!active)provider.finish();onProgress({phase:failed?'error':active?'Streaming nearby '+category:'Ready',...scene.metrics,...(failed?{error:String(failed.error)}:{})});}}
  });
  modelStreams.set(category,stream);try{await stream.initialize(detailCamera||{position:[0,256,0]});}catch(error){await stream.dispose();modelStreams.delete(category);throw error;}
 }
 async function retireModels(category){const stream=modelStreams.get(category);if(stream){await stream.dispose();modelStreams.delete(category);}else modelGroups.get(category)?.dispose?.();}
 async function loadDetails(key,taskSignal,flags,effectLayer){const ctx=taskContext(taskSignal,'Details '+key);
  try{const effectData=effectLayer?await (effectMetadataReady??=json(region+'/world-fixes/effects/render.json')):undefined;taskSignal.throwIfAborted();const effectWorldData=effectLayer&&effectLayer!=='water'?await metadata():undefined;taskSignal.throwIfAborted();if(effectWorldData)initializeActorVisibility(effectWorldData);const detail=await loadWorldDetails({region,...ctx,layers:flags,effectLayer,effectData,worldData:effectWorldData,smokeCloudTexture:()=>nativeSmokeCloudTexture(baseUrl,{onAsset:provider.trackExternalAsset}),hexBit,weatherSurfaceBit,weatherMaterial,groundBit:excavationMask.bit,bridgeRoadSeams:modelGroups.get('bridges')?.world?.bridgeRoadSeams,frame,nativeRoadTransitions:true});taskSignal.throwIfAborted();detail.dispose=()=>{detailGroups.delete(key);ctx.rollback();};detail.setActorVisibility(actorVisible);detailGroups.set(key,detail);framePreparation?.prepare();refresh();return detail;}
  catch(error){detailGroups.delete(key);ctx.rollback();throw error;}
 }

async function loadRoads(seamsReady,ctx){
  const {json,zipped,geo,mat,signal}=ctx;
  const texture=solidMap?async()=>undefined:ctx.texture;
  roads=new Container3D({label:'Roads'});roads.visible=false;ctx.root.addChild(roads);targets.roads=[ctx.root];
  const decalRoot=new Container3D({label:'Native Road Decals'});roads.addChild(decalRoot);
  // Every cached road and shoulder view references the same packed buffer.
  // Keep it local to assembly so only the finished geometry survives the load.
  const [meta,bytes]=await completeLoadTasks([json(region+'/roads/render.json'),provider.readRoadAssembly()]);
  const cached=bytes?unpackRoadAssembly(bytes):null;
  const [vb,ib]=cached?[]:await Promise.all([zipped(region+'/roads/render-vertices.bin.gz'),zipped(region+'/roads/render-indices.bin.gz')]);
  const verts=cached?null:new Float32Array(vb),ix=cached?null:new Uint32Array(ib),materials=new Map();
  for(const[key,d]of Object.entries(meta.materials)){
   const [t,n]=await Promise.all([d.file?texture(region+'/'+d.file,true):undefined,d.normalFile?texture(region+'/'+d.normalFile,true):undefined]);
   materials.set(key,mat(weatherMaterial(new Material3D({baseColorTexture:t,normalTexture:n,normalScale:1,baseColor:solidMap?solidMapColors.road:t?0xffffff:0x827365,roughness:1,metallic:0,doubleSided:true,extraBits:[hexBit,weatherSurfaceBit,excavationMask.bit]}))));
  }
  await roadShoulders.prepare({region,json,zipped,terrain:sample});
  roadTransitions=await createRoadTransitions({region,json,texture,geo,mat,hexBit,weatherSurfaceBit,weatherMaterial,groundBit:excavationMask.bit,materials:meta.materials,enabled:!solidMap,solidMap});
  const decorations=loadRailGeometry({region,json,zipped,texture,solidMap,geo,mat,root:roads,hexBit,weatherSurfaceBit,weatherMaterial});
  const assemble=async()=>{
   const snapshot={version:1,chunks:[]};
   if(cached){
    for(const c of cached.chunks){
     roadShoulders.summary.sourceTriangles+=c.sourceTriangles;if(c.shoulder)roadShoulders.parts.push(c.shoulder);
     await roadTransitions.addPrepared({...c,groups:new Map(c.groups),root:roads,baseMaterial:materials.get(c.material)});
    }
   }else{
    const bridgeRoadSeams=await seamsReady;
    // Preparing a cold region can take seconds. Keep unfinished roads hidden across turns.
    await prepareRegionChunks(meta.chunks,async c=>{
     const {p,n,uv}=splitVertices(verts,c.vertexOffset,c.vertexCount),roadIndices=ix.slice(c.indexOffset,c.indexOffset+c.indexCount),cut=bridgeRoadSeams.cut({p,n,uv,indices:roadIndices});
     const shoulder=roadShoulders.addChunk({p:cut.p,indices:cut.indices}),prepared=roadTransitions.prepareChunk({chunk:c,...cut}),sourceTriangles=cut.indices.length/3;
     await roadTransitions.addPrepared({...prepared,sourceTriangles,root:roads,baseMaterial:materials.get(c.material)});
     snapshot.chunks.push({material:c.material,sourceTriangles,transitionTriangles:prepared.transitionTriangles,groups:snapshotRoadGroups(prepared.groups),shoulder});
    },{signal,progressive});
   }
   signal.throwIfAborted();
   roadShoulders.finish();
   if(frame&&!roadHit&&!signal.aborted){
    roadHit=roadMeshBlockers((cached??snapshot).chunks,frame);
    placementRevision++;
   }
   // Only this fresh packed copy can be transferred. The source views still back live geometry.
   if(!cached)await provider.writeRoadAssembly(packRoadAssembly(snapshot),{transfer:true});
  };
  await completeLoadTasks([assemble(),decorations]);
  // Rail meshes are loaded alongside road decals but are physical infrastructure.
  const tracks=decalRoot.children.find(child=>child.label==='Native Rail Tracks');if(tracks)roads.addChild(tracks);
  roads.setChildIndex(decalRoot,roads.children.length-1);signal.throwIfAborted();if(progressive)framePreparation?.prepare(roads);refresh();roads.visible=true;
 }

 try{
  let mapPreview;
  if(progressive&&terrainSurface==='map'&&layers.terrain!==false&&provider.previewTerrain){
   provider.stage('map-preview');
   const [mesh]=await Promise.all([provider.previewTerrain(),terrainMapImage.read()]);
   signal.throwIfAborted();
   if(mesh){
    const parsed=parseGlb(mesh);
    mapPreview=terrainGeometry(parsed);
    if(deferTerrainDetail){
     let previewSampler;
     const prepareSampler = () => previewSampler ??= waterSurfaceSampler(parsed.view(0),parsed.view(2));
     sample = (x, z, minimum) => prepareSampler()(x, z, minimum);
     sample.heightRange = (x0, z0, x1, z1) => prepareSampler().heightRange(x0, z0, x1, z1);
     sample.someTriangle = (...args) => prepareSampler().someTriangle(...args);
     sourceMaxHeight=parsed.json.accessors[0].max[1];
     terrainLoaded=true;
    }
    await liveTerrainPass.load(region,mapPreview,{surface:'map',mapTexture:terrainMapImage.read,signal,status});
    framePreparation?.prepare();refresh();order();
    scene.metrics.firstVisibleMs=performance.now()-started;
    if(onSceneReady(scene)===false)throw new DOMException('Region retired','AbortError');
   }
  }
  let terrainGeometryReady,sourceTerrain;
  const loadSourceTerrain=()=>sourceTerrain??=(async()=>{
   provider.stage('metadata');
   const [meta,source]=await Promise.all([json(region+'/terrain.json'),binary(region+'/terrain.bin')]);
   const positions=new Float32Array(source);
   sample=heightSampler(meta,positions);sourceMaxHeight=meta.max[1];terrainLoaded=true;
   obstacles=null;
   placementRevision++;
   return nativeGroundTerrain={meta,positions};
  })();
  const geometryReady=()=>terrainGeometryReady??=provider.measure('terrain-geometry',async()=>{
   const {meta,positions}=await loadSourceTerrain();
   terrainChunks=createChunkedTerrainLod({meta,source:positions,signal,renderer,contours:!wireframeGeometry,adaptive:terrainLod,indexedDraws:!wireframeGeometry,frustumCulling,frame:liveTerrainPass.frame,
    create:mesh=>{
     const geometry=geo(new Geometry3D({positions:mesh.positions,normals:mesh.normals,indices:mesh.indices,quantizeNormals:false}));
     if(mesh.heights)geometry.addAttribute('aContourHeight',{buffer:mesh.heights,format:'float32',stride:4,offset:0});
     return geometry;
    },
    release:g=>{ownedGeometry.delete(g);if(!g.destroyed)g.destroy(true);},
    createView:(base,indices)=>geo(new Geometry3D({attributes:base.attributes,indices,bounds3D:base.bounds3D})),
    releaseView:g=>{ownedGeometry.delete(g);g.indexBuffer.destroy();if(!g.destroyed)g.destroy(false);},
    apply:g=>{if(!mapPreview&&liveTerrainPass.current)liveTerrainPass.current.geometry=g;}});
   const geometry=await terrainChunks.initialize();
   liveTerrainPass.geometryLod=terrainChunks;
   scene.metrics.terrainGeometry=terrainChunks.stats;return geometry;
  }).catch(error=>{terrainChunks?.destroy();terrainChunks=null;terrainGeometryReady=null;throw error;});
  async function replaceMapPreview(){
   const geometry=await geometryReady();
   signal.throwIfAborted();
   liveTerrainPass.current.geometry=geometry;
   ownedGeometry.delete(mapPreview);
   mapPreview.destroy(true);
   mapPreview=null;
   framePreparation?.prepare();
   refresh();
  }
  // Home Regions use the same level hex rim and have no boundary-profile asset.
  const loadShellGeometry=async read=>buildRegionShell(homeRegion?{}:await read(region+'/world-fixes/boundary/profile.json'));
  async function loadInitialShell(){
   const shell=await loadShellGeometry(json),shellMat=mat(new Material3D({baseColor:REGION_SHELL_COLOR,roughness:.95,doubleSided:true,extraBits:[shellDepthBit]}));shellMat.data.shellDepthBias=.000001;
   const shellRoot=new Container3D({label:'Region Shell'});targets.shell.push(root.addChild(shellRoot));
   const shellPart=(indices,label)=>shellRoot.addChild(new Mesh3D({label,geometry:geo(new Geometry3D({positions:shell.positions,normals:shell.normals,indices})),material:shellMat,castShadow:false,receiveShadow:false}));
   if(shell.wallIndices){shellPart(shell.floorIndices,'Region Floor');shell.wallIndices.forEach((indices,i)=>shellWalls.push(shellPart(indices,'Region Wall '+i)));}else shellPart(shell.indices,'Region Shell Geometry');
  }
  const usesDeferredTerrain=Boolean(mapPreview&&deferTerrainDetail);
  if(usesDeferredTerrain){
   scene.refineTerrain=()=>refinement??=replaceMapPreview();
  }else{
   await provider.ensureFullManifest?.();
   await loadSourceTerrain();
   provider.stage('environment');if(!solidMap){environment=await provider.environment();releaseEnvironmentPreparation=prepareRegionEnvironment(renderer,environment,{signal});}provider.stage('layers');
  }
  const enabled=(flags,key)=>flags[key]!==false;
  if(!progressive&&!adaptiveStreaming||enabled(layerFlags,'shell'))await loadInitialShell();
  if(progressive){
   if(!mapPreview&&enabled(layerFlags,'terrain')){const preview=buildTerrainPreview(sample),geometry=geo(new Geometry3D({...preview,quantizeNormals:false}));signal.throwIfAborted();terrainPreview=root.addChild(new Mesh3D({label:'Loading Terrain',geometry,material:mat(new Material3D({baseColor:0x7a8061,roughness:1,metallic:0,extraBits:[hexBit]})),castShadow:false}));targets.terrain=[terrainPreview];}
   framePreparation?.prepare();refresh();order();
   if(!mapPreview){scene.metrics.firstVisibleMs=performance.now()-started;if(onSceneReady(scene)===false)throw new DOMException('Region retired','AbortError');}
  }
  const tasks={
   terrain:{needed:f=>!usesDeferredTerrain&&enabled(f,'terrain'),load:async taskSignal=>{const ctx=taskContext(taskSignal,'Terrain Loading');try{const geometry=await geometryReady();taskSignal.throwIfAborted();const options={surface:terrainSurface,mapTexture:terrainMapImage.read,texture:ctx.texture,json:ctx.json,zipped:ctx.zipped,status,prepareTerrain:source=>provider.profile('terrain-upload',()=>prepareTerrain(source)),signal:taskSignal,onTerrainObservation:provider.observeTerrain,terrainDescriptor:adaptiveTextures?provider.terrainDescriptor:undefined,texturePool:adaptiveTextures&&provider.terrainDescriptor?terrainTexturePoolFor(renderer):undefined};const showTerrain=()=>{if(terrainPreview){terrainPreview.removeFromParent();terrainPreview.destroy();terrainPreview=null;targets.terrain=[];}framePreparation?.prepare();refresh();};if(mapPreview&&liveTerrainPass.current?.geometry===mapPreview)await replaceMapPreview();else if(progressive&&!adaptiveTextures&&typeof liveTerrainPass.loadProgressive==='function')await liveTerrainPass.loadProgressive(region,geometry,options,{terrainDescriptor:provider.terrainDescriptor,texturePool:provider.terrainDescriptor?terrainTexturePoolFor(renderer):undefined,onPreview:showTerrain});else await liveTerrainPass.load(region,geometry,options);taskSignal.throwIfAborted();showTerrain();}catch(error){liveTerrainPass.clear?.();ctx.rollback();throw error;}}},
   water:{needed:f=>enabled(f,'water'),load:async taskSignal=>{const ctx=taskContext(taskSignal,'Water');try{const parsed=parseGlb(await ctx.binary(region+'/water-visible.glb'));const positions=parsed.view(0),indices=parsed.view(2);const waterSample=waterSurfaceSampler(positions,indices);if(parsed.view(2).length){const material=solidMap?new Material3D({baseColor:solidMapColors.water,roughness:1,metallic:0,doubleSided:true,extraBits:[hexBit,liveTerrainPass.planning.solidWaterBit,waterMask.bit]}):(await createNativeWaterMaterial({region,json:ctx.json,texture:ctx.texture,hexBit,extraBits:[liveTerrainPass.planning.waterBit,waterMask.bit]})).material;waterMat=ctx.mat(material);waterMask.bind(waterMat);
    // Keep Solid water translucent independently of terrain and overlays.
    // Set the final material after frame preparation has copied packed data.
    if(solidMap&&!wireframeGeometry){
     waterMat.alphaMode='blend';
     waterMat.alpha=0.54;
     waterMat.baseColor=solidMapColors.waterTint;
    }
    // The stencil occupies the normal texture slot. Solid water uses world
    // positions for overlays, so omit UVs to prevent Pixi treating stencil
    // bytes as a tangent-space normal map. Native water supplies its own normals.
    const geometry=ctx.geo(terrainGeometry(parsed,!solidMap||!!wireframeGeometry));
    liveTerrainPass.planning.bindWater(waterMat,waterOverlaysEnabled(terrainOverlays));if(!solidMap)waterMat.data.waterReflectionStrength=waterReflections?1:0;targets.water.push(ctx.root.addChild(new Mesh3D({label:'Native Water',geometry,material:waterMat,castShadow:false})));}taskSignal.throwIfAborted();sampleWater=waterSample;sourceWaterMaxHeight=parsed.json.accessors[0]?.max?.[1];nativeGroundWater={positions,indices,maximum:sourceWaterMaxHeight};framePreparation?.prepare();refresh();}catch(error){targets.water=[];waterMat=null;sampleWater=null;nativeGroundWater=null;ctx.rollback();throw error;}}},
   weather:{needed:()=>false,load:solidMap?async()=>{}:weather},
   bridges:{needed:()=>false,load:taskSignal=>models('bridges',taskSignal,true),unload:()=>modelGroups.get('bridges')?.dispose?.()},
   // Solid is the construction view. Terrain plants, shrubs and other
   // decoration are texture detail. Trees and physical blockers retain their
   // own layers, and collision queries always use the full world metadata.
   ...Object.fromEntries(worldModelLayers.map(key=>[key,{needed:f=>(key!=='vegetation'||!solidMap||!!wireframeGeometry)&&enabled(f,key),load:taskSignal=>streamModels(key,taskSignal),unload:()=>retireModels(key)}])),
   roads:{needed:f=>enabled(f,'roads'),dependencies:['weather','bridges'],load:async taskSignal=>{
    const ctx=taskContext(taskSignal,'Transport');
    const retire=()=>{targets.roads=[];roadShoulders.clear();ctx.rollback();};
    try{
     await loadRoads(modelGroups.get('bridges').world.bridgeRoadSeams,ctx);
     taskSignal.throwIfAborted();framePreparation?.prepare();refresh();retireRoads=retire;
    }catch(error){retire();throw error;}
   },unload:()=>{retireRoads?.();retireRoads=null;}},
   decals:{needed:f=>!solidMap&&enabled(f,'decals'),dependencies:['weather','bridges'],load:async taskSignal=>{const ctx=taskContext(taskSignal,'Surface Decals');let detail;try{detail=await loadDetails('decals',taskSignal,{decals:true,puddles:false,effects:false});await loadRoadDecals({region,...ctx,root:ctx.root,terrain:sample,hexBit,weatherSurfaceBit,weatherMaterial,groundBit:excavationMask.bit,bridgeRoadSeams:modelGroups.get('bridges').world.bridgeRoadSeams,includeRails:false});taskSignal.throwIfAborted();targets.decals=[ctx.root];framePreparation?.prepare();refresh();retireDecals=()=>{detail?.dispose();targets.decals=[];ctx.rollback();};}catch(error){detail?.dispose();targets.decals=[];ctx.rollback();throw error;}},unload:()=>{retireDecals?.();retireDecals=null;}},
   puddles:{needed:f=>!solidMap&&enabled(f,'puddles'),dependencies:['weather'],load:taskSignal=>loadDetails('puddles',taskSignal,{decals:false,puddles:true,effects:false}),unload:()=>detailGroups.get('puddles')?.dispose()},
   ...Object.fromEntries(effectLayers.map(category=>[category+'Effects',{needed:f=>!solidMap&&enabled(f,'effects')&&enabled(f,category),load:taskSignal=>loadDetails(category+'Effects',taskSignal,{decals:false,puddles:false,effects:true},category),unload:()=>detailGroups.get(category+'Effects')?.dispose()}])),
  };
  // Late shell enablement uses the same region; it never requires a model reload.
  tasks.shell={needed:f=>enabled(f,'shell'),load:async taskSignal=>{if(targets.shell.length)return;const ctx=taskContext(taskSignal,'Region Shell');try{const shell=await loadShellGeometry(ctx.json),material=ctx.mat(new Material3D({baseColor:REGION_SHELL_COLOR,roughness:.95,doubleSided:true,extraBits:[shellDepthBit]}));material.data.shellDepthBias=.000001;const part=(indices,label)=>ctx.root.addChild(new Mesh3D({label,geometry:ctx.geo(new Geometry3D({positions:shell.positions,normals:shell.normals,indices})),material,castShadow:false,receiveShadow:false}));if(shell.wallIndices){part(shell.floorIndices,'Region Floor');shell.wallIndices.forEach((indices,i)=>shellWalls[i]=part(indices,'Region Wall '+i));}else part(shell.indices,'Region Shell Geometry');targets.shell=[ctx.root];scene.setShellEdges(shellEdgeFlags);framePreparation?.prepare();refresh();}catch(error){ctx.rollback();throw error;}}};
  if(usesDeferredTerrain)for(const [key,task] of Object.entries(tasks)){
   if(key==='terrain'||key==='shell')continue;
   const load=task.load;
   task.load=taskSignal=>scheduleLayerTask(async()=>{
    await provider.ensureFullManifest?.();
    taskSignal.throwIfAborted();
    if(key==='decals')await loadSourceTerrain();
    taskSignal.throwIfAborted();
    return load(taskSignal);
   },taskSignal);
  }
  if(provider.loadProfile)for(const [key,task] of Object.entries(tasks)){
   const load=task.load;task.load=(...args)=>provider.profile('layer:'+key,()=>load(...args));
  }
  demand=createLayerDemand({tasks,signal,onChange:states=>{scene.metrics.layers=states.map(({error,...state})=>({...state,...(error?{error:String(error)}:{})}));const requested=states.filter(s=>s.requested);layerProgress=requested.length?{completed:requested.filter(s=>s.loaded).length,total:requested.length,unit:'layers'}:undefined;if(!initialComplete&&!disposed&&layerProgress)onProgress({phase:'Preparing layers',...scene.metrics,progress:layerProgress});if(initialComplete){if(!states.some(s=>s.loading)&&!modelGroups.size&&!streamingBusy())provider.releaseModels?.();const pending=states.filter(s=>s.requested&&!s.loaded&&!s.error),failed=states.find(s=>s.requested&&s.error);if(pending.length||states.some(s=>s.loading)){layerCycleStarted??=performance.now();onProgress({phase:pending.length?'Loading layers: '+pending.map(s=>s.key).join(', '):'Finishing layer cleanup',...scene.metrics,...(layerProgress?{progress:layerProgress}:{})});}else{if(layerCycleStarted!==null){preparedMs+=performance.now()-layerCycleStarted;layerCycleStarted=null;}if(!streamingBusy())Object.assign(scene.metrics,provider.finish());scene.metrics.readyMs=preparedMs;onProgress({phase:failed?'error':'Ready',...scene.metrics,...(failed?{error:String(failed.error)}:{})});}}}});
  demand.setLayers(loadFlags());await demand.whenIdle();signal.throwIfAborted();
  order();prepareNode();refresh();
  Object.assign(scene.metrics,provider.finish(),{loadProfile:provider.loadProfile,progressive,adaptiveStreaming,modelLod,foliageLod:foliageLod&&progressive&&!modelLod&&!adaptiveStreaming,terrainLod,adaptiveTextures,vegetationDensity,vegetationShadows,resident:!adaptiveStreaming,frustumCulling,revealedBatches,terrainSurface});preparedMs=scene.metrics.readyMs;initialComplete=true;return scene;
 }catch(error){destroy();throw error;}finally{loading=false;if(disposed)await retire();}
}
