import {worldShadowBit,shadowAppearanceId} from './shadow-appearance.mjs';
import {createTerrainPlanningOverlays} from './terrain-planning-overlays.mjs';
import {mapTerrainLightingBit,simpleTerrainBit} from './simple-terrain-shader.mjs';
import {terrainTextureTier} from '../runtime/terrain-texture-quality.mjs';
import {compileNativeTerrainShader,nativeTerrainGlobalGroup} from './native-terrain-bindings.mjs';
import {framedMaterialBits,framedTerrainTemplate} from '../runtime/spatial-frame.mjs';
import {BufferImageSource,UniformGroup,BindGroup,State,CubeTexture} from 'pixi.js';
import {Pass3D,RenderPass,getCameraData,pbrLightingBit,iblBit,envSourceCubeBit,envSourceHemisphereBit,envSourceDefaultBit,acesToneMappingBit,srgbEncodeBit} from '@pixi/3d';
import {shadowBitsGpu,shadowBitsGl} from './pixi3d-backend-shaders.mjs';
import {liveTerrainBit,liveTerrainTemplate,withContourHeight} from './live-terrain-shader.mjs';

class NativeTerrainDraw extends RenderPass {
 constructor(renderer,owner){super({renderer,name:'native-terrain-surface'});this.owner=owner;this.shader=null;this.key='';this.state=new State();this.state.depthTest=true;this.state.depthMask=true;this.state.culling=false;this.state.blend=false;}
 setup(b){b.writeColor(b.targetColor);b.writeDepth(b.targetDepth);}
 condition(){return this.owner.visible&&!!this.owner.current?.geometry;}
 render(session){const current=this.owner.current;if(!this.owner.visible||!current)return;const filtered=!!current.geometry.attributes?.aContourHeight;
  const gl='gl' in session.renderer,env=session.view3d.environment instanceof CubeTexture?'cube':session.view3d.environment?'hemisphere':'none',filter=session.view3d.shadowFilter||'pcf',linear=!!session.view3d._graph?.sceneIsLinear,key=linear+":"+shadowAppearanceId(session.view3d)+current.meta.region+env+filter+(current.surface||'native')+this.owner.generation+':'+filtered;
  if(!this.shader||key!==this.key){this.shader?.destroy();const shadows=(gl?shadowBitsGl:shadowBitsGpu)[filter]||(gl?shadowBitsGl:shadowBitsGpu).pcf;
   const mask=this.owner.excavationMask,base=mask?{...liveTerrainTemplate,bindGroups:[...liveTerrainTemplate.bindGroups,'excavation']}:liveTerrainTemplate,bits=[current.surface&&current.surface!=='native'?simpleTerrainBit(current.surface):liveTerrainBit(current.meta),...(mask?[mask.nativeBit]:[])];
   const overlays=filtered?this.owner.planning.filteredBit:this.owner.planning.bit;
   const template=filtered?withContourHeight(base,!!this.owner.frame):base;
   this.shader=compileNativeTerrainShader(this.pipe.renderer,[...(this.owner.frame?framedMaterialBits(bits,'terrain'):bits),worldShadowBit(shadows,session.view3d),env==='cube'?envSourceCubeBit:env==='hemisphere'?envSourceHemisphereBit:envSourceDefaultBit,iblBit,worldShadowBit(pbrLightingBit,session.view3d),...(current.surface==='map'?[mapTerrainLightingBit]:[]),...(linear?[]:[current.surface==='map'?srgbEncodeBit:acesToneMappingBit]),...(this.owner.frame?framedMaterialBits([overlays],'terrain'):[overlays])],this.owner.frame?framedTerrainTemplate(template):template);this.key=key;
  }
  if(current.uniforms.uniforms.weather){current.uniforms.uniforms.weather[0]=this.owner.weather.wetness;current.uniforms.uniforms.weather[1]=this.owner.weather.snow;current.uniforms.update();}
  
  this.shader.groups[0]=gl?session.globalBindGroup:(this.globalGroup=nativeTerrainGlobalGroup(session,this.globalGroup));this.shader.groups[1]=getCameraData(session.view3d.camera).bindGroup;this.shader.groups[2]=current.group;
  if(this.owner.excavationMask)this.shader.groups[3]=this.owner.excavationMask.group;
  const geometries=this.owner.geometryLod?this.owner.geometryLod.getDraws(getCameraData(session.view3d.camera).frustum?.planesData):[current.geometry];
  for(const draw of geometries){
   if(draw.baseVertex!==undefined){
    const {geometry,start,size,baseVertex}=draw;
    this.pipe.renderer.encoder.draw({geometry,start,size,baseVertex,shader:this.shader,state:this.state});
   }else this.pipe.renderGeometry(this.owner.wireframeGeometry?.(draw)??draw,this.shader,this.state);
  }
 }
 destroy(){this.shader?.destroy();this.shader=null;this.globalGroup?.destroy();this.globalGroup=null;}
}
export class LiveTerrainPass extends Pass3D {
 constructor(){super();this.work=new Set();this.qualityAbort=new AbortController();this.planning=createTerrainPlanningOverlays();this.generation=0;this.overrideSize=null;this.requestedSize=128;this.stage='afterOpaque';this.visible=true;this.current=null;this.weather={wetness:0,snow:0};this.environment='game';}
 build(graph,io){graph.addPass(new NativeTerrainDraw(io.renderer,this));}
 track(task){if(!task?.then)return task;this.work.add(task);void task.then(()=>this.work.delete(task),()=>this.work.delete(task));return task;}
 async whenDisposed(){while(this.work.size)await Promise.allSettled([...this.work]);}
 clear(){this.qualityAbort.abort();this.qualityAbort=new AbortController();this.generation++;this.textureContext=null;const old=this.current;this.current=null;if(old){old.group.destroy();this.track(old.textureSet?.release());for(const source of old.ownedSources||old.sources)source.destroy();}}
 destroy(){this.clear();this.planning.destroy();}
 updateMapTexture(load){const current=this.current,generation=this.generation,revision=this.mapTextureRevision=(this.mapTextureRevision||0)+1;if(current?.surface!=='map')return Promise.resolve(false);return this.track((async()=>{const paint=await load();if(this.current!==current||this.generation!==generation||revision!==this.mapTextureRevision)return false;const group=new BindGroup({0:current.uniforms,1:paint.source,2:paint.source.style,3:this.planning.source});current.group.destroy();current.group=group;current.sources=[paint.source];return true;})());}
 setPlanningOverlays(options,state){const changed=this.planning.set(options,state);if(changed)this.current?.uniforms.update();return changed;}
 load(region,geometry,options){return this.track(this.loadWork(region,geometry,options));}
 async loadWork(region,geometry,{json,zipped,status,prepareTerrain=()=>{},terrainDescriptor,texturePool,signal,onTerrainObservation,surface='native',texture,mapTexture}){
  this.clear();const generation=this.generation;
  if(surface==='plain'||surface==='map'){
   status(surface==='map'?'Loading processed terrain map…':'Preparing plain terrain…');
   const paint=surface==='map'?(await mapTexture?.()??await texture(region+'/map/terrain.webp')):null;
   if(generation!==this.generation||signal?.aborted)throw signal?.reason||new DOMException('Terrain retired','AbortError');
   const uniforms=new UniformGroup({...(this.frame?{foxholeFrame:{value:this.frame,type:'vec4<f32>'}}:{}),surfaceColor:{value:new Float32Array([.195,.216,.119,1]),type:'vec4<f32>'},terrainOverlayInfo:{value:this.planning.info,type:'vec4<f32>'},terrainMapOverlayInfo:{value:this.planning.mapInfo,type:'vec4<f32>'},terrainGridOverlayInfo:{value:this.planning.gridInfo,type:'vec4<f32>'},terrainActivityOverlayInfo:{value:this.planning.activityInfo,type:'vec4<f32>'},...this.planning.gapUniforms});
   const group=new BindGroup({0:uniforms,...(paint?{1:paint.source,2:paint.source.style}:{}),[paint?3:1]:this.planning.source});
   // The provider owns the map bitmap. No native arrays, masks or weather textures
   // are requested or retained by these two lightweight surface modes.
   this.current={meta:{region},surface,geometry,uniforms,group,sources:paint?[paint.source]:[],ownedSources:[],qualityCap:0};
   return {surface};
  }
  status('Loading native terrain material textures…');const meta=await json(`${region}/terrain-live/material.json`),sources=[],arraySources=[];
  const source=async(data,width,height,layers,format,repeat=true,array=true)=>{const s=new BufferImageSource({resource:new Uint8Array(data),width,height,arrayLayerCount:layers,viewDimension:array?'2d-array':'2d',format,alphaMode:'no-premultiply-alpha',autoGenerateMipmaps:true,scaleMode:'linear',mipmapFilter:'linear',addressMode:repeat?'repeat':'clamp-to-edge',maxAnisotropy:16});sources.push(s);await prepareTerrain(s);return s;};
  let textureSet;
  try{
  let weight;
  const descriptors=terrainDescriptor?meta.buckets.flatMap((bucket,i)=>['albedo','normal'].map(name=>terrainDescriptor(`${region}/terrain-live/${name}-${i}.bin.gz`,name==='albedo'?'color':'normal'))).concat(terrainDescriptor(`${region}/terrain-live/weights.bin.gz`,'weights',{width:meta.weights.width,height:meta.weights.height,layers:meta.layers.length})):null;
  if(descriptors){textureSet=await texturePool.acquire(descriptors,128,{signal,onProgress:progress=>status('Loading terrain textures',progress),onObservation:onTerrainObservation,onDrain:drain=>this.track(drain)});status('Preparing terrain material');if(generation!==this.generation||signal?.aborted){this.track(textureSet.release());throw signal?.reason||new DOMException('Terrain retired','AbortError');}arraySources.push(...textureSet.sources.slice(0,-1));weight=textureSet.sources.at(-1);for(const resource of textureSet.sources)await prepareTerrain(resource);}
  else{for(const [i,b]of meta.buckets.entries()){for(const name of ['albedo','normal']){const bytes=await zipped(`${region}/terrain-live/${name}-${i}.bin.gz`);arraySources.push(await source(bytes,b.size,b.size,b.count,name==='albedo'?'rgba8unorm-srgb':'rgba8unorm'));}}weight=await source(await zipped(`${region}/terrain-live/weights.bin.gz`),meta.weights.width,meta.weights.height,meta.layers.length,'r8unorm',false);}

  const noise=await source(await zipped(`${region}/terrain-live/noise.bin.gz`),meta.noise.width,meta.noise.height,1,'rgba8unorm',true,false);
  const snowMaterial=await source(await zipped(`${region}/terrain-live/snowMaterial.bin.gz`),meta.snowMaterial.width,meta.snowMaterial.height,1,'rgba8unorm',true,false);
  const uniforms=new UniformGroup({...(this.frame?{foxholeFrame:{value:this.frame,type:'vec4<f32>'}}:{}),weightTransform:{value:new Float32Array([meta.weights.minX,meta.weights.maxZ,meta.weights.width,meta.weights.height]),type:'vec4<f32>'},weather:{value:new Float32Array(4),type:'vec4<f32>'},terrainOverlayInfo:{value:this.planning.info,type:'vec4<f32>'},terrainMapOverlayInfo:{value:this.planning.mapInfo,type:'vec4<f32>'},terrainGridOverlayInfo:{value:this.planning.gridInfo,type:'vec4<f32>'},terrainActivityOverlayInfo:{value:this.planning.activityInfo,type:'vec4<f32>'},...this.planning.gapUniforms});
  const groupFor=(arrays,weights)=>{const entries={0:uniforms};let slot=1;for(const resource of arrays)entries[slot++]=resource;for(const resource of [weights,arrays[0].style,weights.style,noise,snowMaterial,this.planning.source])entries[slot++]=resource;return new BindGroup(entries);};
  if(generation!==this.generation||signal?.aborted)throw signal?.reason||new DOMException('Terrain retired','AbortError');
  const group=groupFor(arraySources,weight);this.current={meta,geometry,sources:[...(textureSet?.sources||[]),...sources],ownedSources:sources,uniforms,group,textureSet,qualityCap:textureSet?.cap||Infinity};
  if(descriptors)this.textureContext={pool:texturePool,descriptors,groupFor,prepareTerrain,signal,onTerrainObservation};
  return {...meta,layers:meta.layers.length,sourceResolution:meta.size,textureSlices:meta.slices};
  }catch(error){this.track(textureSet?.release());for(const s of sources)s.destroy();throw error;}
 }
 /** Publish an exact low-resolution preview while retaining the original full-quality final path. */
 loadProgressive(region,geometry,options,progressive){return this.track(this.loadProgressiveWork(region,geometry,options,progressive));}
 async loadProgressiveWork(region,geometry,options,{terrainDescriptor,texturePool,onPreview=()=>{}}={}){
  if((options.surface??'native')!=='native'||!terrainDescriptor||!texturePool)return this.load(region,geometry,options);
  const originalGeneration=this.generation,key=`${region}/terrain-live/material.json`,meta=await options.json(key);
  if(originalGeneration!==this.generation||options.signal?.aborted)throw options.signal?.reason||new DOMException('Terrain retired','AbortError');
  const descriptors=meta.buckets.flatMap((_,i)=>['albedo','normal'].map(name=>terrainDescriptor(`${region}/terrain-live/${name}-${i}.bin.gz`,name==='albedo'?'color':'normal')));
  const validTier=slice=>{const tier=slice.tiers?.[128],ref=tier?.resource;return tier?.width===128&&tier?.height===128&&/^[a-f0-9]{64}$/.test(tier.pixelHash||'')&&/^[a-f0-9]{64}$/.test(ref?.hash||'')&&/^[a-f0-9]{64}$/.test(ref?.decodedHash||'')&&typeof ref?.path==='string';};
  const complete=descriptors.some(d=>d.entry.size>128)&&descriptors.every(d=>Array.isArray(d.entry.slices)&&d.entry.slices.length>0&&d.entry.slices.every(slice=>d.entry.size<=128||validTier(slice)));
  const json=id=>id===key?meta:options.json(id),fullOptions={...options,json};
  if(!complete)return this.load(region,geometry,fullOptions);
  this.clear();const generation=this.generation;
  // Staged passes share the active planning data but never clear the active
  // pass. Only the active pass owns planning; candidates transfer their group.
  const stage=()=>{const candidate=new LiveTerrainPass();candidate.planning.destroy();candidate.planning=this.planning;candidate.frame=this.frame;return candidate;};
  const retired=()=>generation!==this.generation||options.signal?.aborted;
  const abort=()=>options.signal?.reason||new DOMException('Terrain retired','AbortError');
  const preview=stage();
  try{
   try{await preview.load(region,geometry,{...fullOptions,terrainDescriptor,texturePool});}
   catch(error){preview.clear();if(retired())throw abort();return await this.load(region,geometry,fullOptions);}
   if(retired())throw abort();
   this.current=preview.current;preview.current=null;onPreview();
   const full=stage();
   try{
    const result=await full.load(region,geometry,fullOptions);
    if(retired())throw abort();
    const old=this.current;this.current=full.current;full.current=null;
    if(old){old.group.destroy();this.track(old.textureSet?.release());for(const source of old.ownedSources||old.sources)source.destroy();}
    return result;
   }finally{full.clear();this.track(full.whenDisposed());}
  }catch(error){if(generation===this.generation)this.clear();throw error;}finally{preview.clear();this.track(preview.whenDisposed());}
 }
 get textureQuality(){return {cap:this.current?.qualityCap,requested:this.requestedSize,pending:!!this.pendingQuality,error:this.qualityError,pool:this.textureContext?.pool.stats};}
 setTextureSize(size=null){this.overrideSize=size;const wanted=size||this.automaticSize||128;this.requestedSize=wanted;return this.changeTextureSize(wanted);}
 updateQuality(camera){
  if(!this.textureContext||!this.current)return;this.automaticSize=this.visible?terrainTextureTier(camera,this.current.geometry.bounds3D):128;
  const wanted=this.overrideSize||this.automaticSize,now=performance.now();if(wanted!==this.candidateSize){this.candidateSize=wanted;this.candidateSince=now;}
  const delay=wanted>this.current.qualityCap?180:900;
  if(wanted!==this.current.qualityCap&&now-this.candidateSince>=delay&&now>=(this.retryQualityAt||0)){this.requestedSize=wanted;void this.changeTextureSize(wanted).catch(error=>{if(!this.textureContext?.signal?.aborted){this.qualityError=String(error);this.retryQualityAt=performance.now()+10000;}});}
 }
 changeTextureSize(wanted){
  const context=this.textureContext;if(!context||!this.current||this.current.qualityCap===wanted)return Promise.resolve();
  if(this.pendingQuality&&this.pendingWanted===wanted)return this.pendingQuality;
  const generation=this.generation;this.pendingWanted=wanted;
  const task=context.pool.schedule(async()=>{
   const old=this.current;if(!old||generation!==this.generation||wanted!==this.requestedSize)return;
   const next=await context.pool.acquire(context.descriptors,wanted,{signal:context.signal,onObservation:context.onTerrainObservation,onDrain:drain=>this.track(drain)});
   if(this.current!==old||generation!==this.generation||wanted!==this.requestedSize||context.signal?.aborted){this.track(next.release());return;}
   if(next.cap===old.qualityCap){this.track(next.release());this.retryQualityAt=performance.now()+2000;return;}
   try{for(const source of next.sources)await context.prepareTerrain(source);if(this.current!==old||generation!==this.generation||wanted!==this.requestedSize||context.signal?.aborted){this.track(next.release());return;}const group=context.groupFor(next.sources.slice(0,-1),next.sources.at(-1));
    this.current={...old,group,textureSet:next,qualityCap:next.cap,sources:[...next.sources,...old.ownedSources]};old.group.destroy();this.track(old.textureSet.release());this.qualityError=null;
   }catch(error){this.track(next.release());throw error;}
  },{signal:this.qualityAbort.signal});
  this.track(task);this.pendingQuality=task;void task.finally(()=>{if(this.pendingQuality===task)this.pendingQuality=null;}).catch(()=>{});return task;
 }

}

