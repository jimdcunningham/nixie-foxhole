import {BufferImageSource,Texture} from 'pixi.js';
import {MAP_OVERLAY_SIZE,planningTerritories,rasterizePlanningTerritories} from './terrain-map-raster.mjs';
import {rdzExemptions,CONTOUR_INTERVAL} from './terrain-overlay-policy.mjs';

// RGBA8 carries exact float bytes, as in the existing excavation mask. No float
// texture filtering feature or extra render pass is needed. The optional 512²
// territory field shares this texture and costs about 1 MiB per selected region.
const gapNames=Array.from({length:6},(_,i)=>'contourGap'+i);
const gapBindings=Object.fromEntries(gapNames.map(name=>[name,'vec4<f32>']));
export function terrainPlanningOverlayBit({water=false,solidWater=false,filtered=false}={}){
 // Native water supplies its own body/foam albedo, leaving the PBR base-color
 // sampler free for the shared mask. Keep water within WebGL's eight packed
 // material samplers; adding a ninth aliases the first slot's four-bit index.
 const glFetch=water?'sampleBaseColorDirect((vec2(p)+vec2(0.5))/vec2(options.w,planningTextureHeight(info,options)))':'texelFetch(uTerrainExemptions,p,0)';
 const gpuFetch=water?'sampleBaseColorDirect((vec2<f32>(p)+vec2<f32>(0.5))/vec2<f32>(options.w,planningTextureHeight(info,options)))':'textureLoad(uTerrainExemptions,p,0)';
 const gl=`${water?'vec4 sampleBaseColorDirect(vec2 uv);':''}
float planningTextureHeight(vec4 info,vec4 options){return max(1.0,ceil(info.z*4.0/options.w))+(options.w>256.0?options.w*3.0:0.0);}
vec4 planningTexel(ivec2 p,vec4 info,vec4 options){return ${glFetch};}
float planningScalar(int i,vec4 info,vec4 options){int width=int(options.w);uvec4 b=uvec4(round(planningTexel(ivec2(i%width,i/width),info,options)*255.0));return uintBitsToFloat(b.x|(b.y<<8u)|(b.z<<16u)|(b.w<<24u));}
vec4 planningMap(vec2 uv,vec4 info,vec4 options){ivec2 p=ivec2(clamp(uv,vec2(0.0),vec2(0.999999))*options.w);p.y+=int(max(1.0,ceil(info.z*4.0/options.w)));return planningTexel(p,info,options);}
float planningDivision(vec2 uv,vec4 info,vec4 options){vec2 p=uv*options.w-vec2(0.5);vec2 cell=floor(p),f=fract(p);vec2 a=(cell+vec2(0.5))/options.w;vec4 tl=planningMap(a,info,options),tr=planningMap(a+vec2(1.0,0.0)/options.w,info,options),bl=planningMap(a+vec2(0.0,1.0)/options.w,info,options),br=planningMap(a+vec2(1.0,1.0)/options.w,info,options);vec4 d=vec4(tl.b,tr.b,bl.b,br.b)*64.0-vec4(32.0);if(tl.a==tr.a&&tl.a==bl.a&&tl.a==br.a){d=abs(d);}return abs(mix(mix(d.x,d.y,f.x),mix(d.z,d.w,f.x),f.y));}
vec2 planningFaction(vec2 uv,vec4 info,vec4 options,float width){
 vec4 center=planningMap(uv,info,options);
 float packedCenter=round(center.r*255.0),depth=floor(packedCenter/4.0),team=packedCenter-depth*4.0;
 if(depth*0.25>6.0+width)return vec2(team==1.0?center.g:0.0,team==2.0?center.g:0.0);
 vec2 p=uv*options.w-0.5,f=fract(p),a=(floor(p)+0.5)/options.w;
 vec2 dx=vec2(1.0,0.0)/options.w,dy=vec2(0.0,1.0)/options.w;
 vec4 tl=planningMap(a,info,options),tr=planningMap(a+dx,info,options);
 vec4 bl=planningMap(a+dy,info,options),br=planningMap(a+dx+dy,info,options);
 vec4 codes=round(vec4(tl.r,tr.r,bl.r,br.r)*255.0),steps=floor(codes/4.0);
 vec4 teams=codes-steps*4.0,distances=max(steps*0.25,vec4(0.125));
 vec4 blend=vec4((1.0-f.x)*(1.0-f.y),f.x*(1.0-f.y),(1.0-f.x)*f.y,f.x*f.y);
 vec4 opacity=vec4(tl.g,tr.g,bl.g,br.g);
 vec4 green=vec4(equal(teams,vec4(1.0))),blue=vec4(equal(teams,vec4(2.0)));
 vec2 coverage=smoothstep(vec2(-width),vec2(width),vec2(dot(blend,distances*(2.0*green-1.0)),dot(blend,distances*(2.0*blue-1.0))));
 coverage/=max(1.0,coverage.x+coverage.y);
 return coverage*vec2(dot(blend*green,opacity)/max(0.00001,dot(blend,green)),dot(blend*blue,opacity)/max(0.00001,dot(blend,blue)));
}
vec4 planningActivity(vec2 uv,float layer,vec4 info,vec4 options){vec2 p=uv*options.w-vec2(0.5);vec2 cell=floor(p),f=fract(p);ivec2 a=ivec2(clamp(cell,vec2(0.0),vec2(options.w-1.0)));ivec2 b=ivec2(clamp(cell+vec2(1.0),vec2(0.0),vec2(options.w-1.0)));int row=int(max(1.0,ceil(info.z*4.0/options.w))+options.w*layer);return mix(mix(planningTexel(ivec2(a.x,a.y+row),info,options),planningTexel(ivec2(b.x,a.y+row),info,options),f.x),mix(planningTexel(ivec2(a.x,b.y+row),info,options),planningTexel(ivec2(b.x,b.y+row),info,options),f.x),f.y);}
float planningContour(float h,float interval,float width){float d=abs(h-round(h/interval)*interval);return (1.0-smoothstep(width*0.5,width*1.5,d))*(1.0-smoothstep(interval*0.2,interval*0.45,width));}
`;
 const gpu=`
fn planningTextureHeight(info:vec4<f32>,options:vec4<f32>)->f32{return max(1.0,ceil(info.z*4.0/options.w))+select(0.0,options.w*3.0,options.w>256.0);}
fn planningTexel(p:vec2<i32>,info:vec4<f32>,options:vec4<f32>)->vec4<f32>{return ${gpuFetch};}
fn planningScalar(i:i32,info:vec4<f32>,options:vec4<f32>)->f32{let width=i32(options.w);let b=vec4<u32>(round(planningTexel(vec2<i32>(i%width,i/width),info,options)*255.0));return bitcast<f32>(b.x|(b.y<<8u)|(b.z<<16u)|(b.w<<24u));}
fn planningMap(uv:vec2<f32>,info:vec4<f32>,options:vec4<f32>)->vec4<f32>{var p=vec2<i32>(clamp(uv,vec2<f32>(0.0),vec2<f32>(0.999999))*options.w);p.y+=i32(max(1.0,ceil(info.z*4.0/options.w)));return planningTexel(p,info,options);}
fn planningDivision(uv:vec2<f32>,info:vec4<f32>,options:vec4<f32>)->f32{let p=uv*options.w-vec2<f32>(0.5);let cell=floor(p);let f=fract(p);let a=(cell+vec2<f32>(0.5))/options.w;let tl=planningMap(a,info,options);let tr=planningMap(a+vec2<f32>(1.0,0.0)/options.w,info,options);let bl=planningMap(a+vec2<f32>(0.0,1.0)/options.w,info,options);let br=planningMap(a+vec2<f32>(1.0,1.0)/options.w,info,options);var d=vec4<f32>(tl.b,tr.b,bl.b,br.b)*64.0-vec4<f32>(32.0);if(tl.a==tr.a&&tl.a==bl.a&&tl.a==br.a){d=abs(d);}return abs(mix(mix(d.x,d.y,f.x),mix(d.z,d.w,f.x),f.y));}
fn planningFaction(uv:vec2<f32>,info:vec4<f32>,options:vec4<f32>,width:f32)->vec2<f32>{
 let center=planningMap(uv,info,options);
 let packedCenter=round(center.r*255.0);
 let depth=floor(packedCenter/4.0);
 let team=packedCenter-depth*4.0;
 if(depth*0.25>6.0+width){return vec2<f32>(select(0.0,center.g,team==1.0),select(0.0,center.g,team==2.0));}
 let p=uv*options.w-0.5;
 let f=fract(p);
 let a=(floor(p)+0.5)/options.w;
 let dx=vec2<f32>(1.0,0.0)/options.w;
 let dy=vec2<f32>(0.0,1.0)/options.w;
 let tl=planningMap(a,info,options);
 let tr=planningMap(a+dx,info,options);
 let bl=planningMap(a+dy,info,options);
 let br=planningMap(a+dx+dy,info,options);
 let codes=round(vec4<f32>(tl.r,tr.r,bl.r,br.r)*255.0);
 let steps=floor(codes/4.0);
 let teams=codes-steps*4.0;
 let distances=max(steps*0.25,vec4<f32>(0.125));
 let blend=vec4<f32>((1.0-f.x)*(1.0-f.y),f.x*(1.0-f.y),(1.0-f.x)*f.y,f.x*f.y);
 let opacity=vec4<f32>(tl.g,tr.g,bl.g,br.g);
 let green=select(vec4<f32>(0.0),vec4<f32>(1.0),teams==vec4<f32>(1.0));
 let blue=select(vec4<f32>(0.0),vec4<f32>(1.0),teams==vec4<f32>(2.0));
 var coverage=smoothstep(vec2<f32>(-width),vec2<f32>(width),vec2<f32>(dot(blend,distances*(2.0*green-1.0)),dot(blend,distances*(2.0*blue-1.0))));
 coverage/=max(1.0,coverage.x+coverage.y);
 return coverage*vec2<f32>(dot(blend*green,opacity)/max(0.00001,dot(blend,green)),dot(blend*blue,opacity)/max(0.00001,dot(blend,blue)));
}
fn planningActivity(uv:vec2<f32>,layer:f32,info:vec4<f32>,options:vec4<f32>)->vec4<f32>{let p=uv*options.w-vec2<f32>(0.5);let cell=floor(p);let f=fract(p);let a=vec2<i32>(clamp(cell,vec2<f32>(0.0),vec2<f32>(options.w-1.0)));let b=vec2<i32>(clamp(cell+vec2<f32>(1.0),vec2<f32>(0.0),vec2<f32>(options.w-1.0)));let row=i32(max(1.0,ceil(info.z*4.0/options.w))+options.w*layer);return mix(mix(planningTexel(vec2<i32>(a.x,a.y+row),info,options),planningTexel(vec2<i32>(b.x,a.y+row),info,options),f.x),mix(planningTexel(vec2<i32>(a.x,b.y+row),info,options),planningTexel(vec2<i32>(b.x,b.y+row),info,options),f.x),f.y);}
fn planningContour(h:f32,interval:f32,width:f32)->f32{let d=abs(h-round(h/interval)*interval);return (1.0-smoothstep(width*0.5,width*1.5,d))*(1.0-smoothstep(interval*0.2,interval*0.45,width));}
`;
 // Native vertex positions are metres. Gate each contour family by projected
 // spacing so distant slopes cannot turn into a solid band. Contours at
 // shared elevations combine with max, never by stacking their opacities.
 const coordinates=`vec3 planningPoint=vPosition;
float borderDistance=min(945.0-abs(planningPoint.z),(1092.0-abs(planningPoint.x)-abs(planningPoint.z)*(546.0/945.0))/sqrt(1.0+(546.0/945.0)*(546.0/945.0)));
float borderAA=max(length(vec2(dFdx(borderDistance),dFdy(borderDistance))),0.00001);`;
 const body=`
${coordinates}
if(terrainOverlayInfo.x>0.5${water?'':'||terrainOverlayInfo.y>0.5'}){
${water?'':`float contourHeight=${filtered?'vContourHeight':'planningPoint.y'};
// Only a genuinely flat face has no crossing. At high zoom a shallow
// hillside can change by much less than a tenth of a millimetre per pixel.
float planningWidth=length(vec2(dFdx(contourHeight),dFdy(contourHeight)));
`}
if(terrainOverlayInfo.x>0.5&&borderDistance>=0.0&&borderDistance<=150.0+borderAA){
 bool exempt=false;
 for(int i=0;i<int(terrainOverlayInfo.z);i++){if(float(i)<terrainActivityOverlayInfo.w){continue;}float cx=planningScalar(i*4);float cz=planningScalar(i*4+1);float r=planningScalar(i*4+2);vec2 delta=planningPoint.xz-vec2(cx,cz);if(dot(delta,delta)<=r*r){exempt=true;break;}}
 if(!exempt){float edge=1.0-smoothstep(150.0-borderAA,150.0+borderAA,borderDistance);float hatch=step(0.65,fract((planningPoint.x+planningPoint.z)/12.0));finalColor=mix(finalColor,vec3(0.78,0.17,0.08),edge*(0.24+0.10*hatch));}
}
${water?'':`if(terrainOverlayInfo.y>0.5&&planningWidth>0.0){
 float contourStep=terrainOverlayInfo.w;
 float fineLine=planningContour(contourHeight,contourStep*0.1,planningWidth*0.60);
 float middleLine=planningContour(contourHeight,contourStep*0.5,planningWidth*0.65);
 float indexLine=planningContour(contourHeight,contourStep,planningWidth*0.70);
 float majorLine=planningContour(contourHeight,contourStep*5.0,planningWidth*0.75);
 // Fade each level by the actual space between contours in screen pixels.
 float fineFade=1.0-smoothstep(0.12,0.26,planningWidth);
 float midFade=1.0-smoothstep(0.60,1.30,planningWidth);
 float thinLines=max(fineLine*fineFade*0.48,middleLine*midFade*0.64);
 float boldLines=max(indexLine*0.76,majorLine*0.84);
 float brightness=dot(finalColor,vec3(0.2126,0.7152,0.0722));
 // Choose contrast against the ground independently of elevation.
 vec3 darkInk=vec3(0.045);
 vec3 lightInk=vec3(0.94);
 vec3 contourInk=mix(lightInk,darkInk,smoothstep(0.13,0.29,brightness));
 float contourAlpha=max(thinLines,boldLines);
 // Cut only the labeled contour. Leave the terrain, adjacent levels and
 // every other overlay visible behind the text.
 if(contourAlpha>0.0){
  ${gapNames.map(g=>'if('+g+'.w>0.0&&abs(contourHeight-'+g+'.z)<0.5&&distance(planningPoint.xz,'+g+'.xy)<'+g+'.w){contourAlpha=0.0;}').join('\n  ')}
 }
 finalColor=mix(finalColor,contourInk,contourAlpha);
}`}
}
`;
 const mapBody=`
if(borderDistance>=0.0&&terrainGridOverlayInfo.x>0.5){
 vec2 gridPoint=vec2(planningPoint.x+1092.0,945.0-planningPoint.z);
 vec2 gridAA=max(fwidth(gridPoint),vec2(0.05));
 vec2 gridDistance=abs(fract(gridPoint/125.0+vec2(0.5))-vec2(0.5))*125.0;
 float gridLine=1.0-smoothstep(0.5,1.5,min(gridDistance.x/gridAA.x,gridDistance.y/gridAA.y));
 finalColor=mix(finalColor,vec3(1.0),0.05);
 finalColor=mix(finalColor,vec3(0.0),gridLine*0.14);
 vec2 subPoint=gridPoint-terrainGridOverlayInfo.yz;
 if(terrainGridOverlayInfo.w>0.5&&subPoint.x>=0.0&&subPoint.y>=0.0&&subPoint.x<=125.0&&subPoint.y<=125.0){
  vec2 subDistance=abs(fract(subPoint/(125.0/3.0)+vec2(0.5))-vec2(0.5))*(125.0/3.0);
  float subLine=1.0-smoothstep(0.5,1.5,min(subDistance.x/gridAA.x,subDistance.y/gridAA.y));
  finalColor=mix(finalColor,vec3(0.0),subLine*0.09);
 }
}
// One screen pixel in native metres. A world-space minimum would make
// the stroke expand indefinitely when inspecting a small area.
float surfacePixel=sqrt(0.5*(dot(dFdx(planningPoint.xz),dFdx(planningPoint.xz))+dot(dFdy(planningPoint.xz),dFdy(planningPoint.xz))));
float factionWidth=clamp(length(fwidth(planningPoint.xz)),0.5,2.0);
if(borderDistance>=0.0){
 if(terrainMapOverlayInfo.z>0.5||terrainMapOverlayInfo.y>0.5){
  vec2 territoryUv=vec2(planningPoint.x/2184.0+0.5,0.5-planningPoint.z/1890.0);
  if(terrainMapOverlayInfo.z>0.5){
   vec2 faction=planningFaction(territoryUv,terrainOverlayInfo,terrainMapOverlayInfo,factionWidth);
   finalColor=finalColor*(1.0-faction.x-faction.y)+vec3(0.0,0.62745*faction.x,faction.y);
  }
  if(terrainMapOverlayInfo.y>0.5){float divisionWidth=clamp(surfacePixel,0.00001,12.0);float division=1.0-smoothstep(divisionWidth*0.5,divisionWidth*1.5,planningDivision(territoryUv,terrainOverlayInfo,terrainMapOverlayInfo));finalColor=mix(finalColor,vec3(0.0),division*0.15);}
 }
 if(terrainMapOverlayInfo.x>0.5){float border=1.0-smoothstep(borderAA*0.5,borderAA*1.5,borderDistance);finalColor=mix(finalColor,vec3(1.0),border*0.18);}
}
`;
 // First records are coverage in metres. Use screen derivatives before
 // divergent control flow so a camera change never needs a new raster.
 const activityBody=`
// All world bases use the current overlay tint. Blend once per pixel.
float baseOpacity=0.0;
vec3 baseTint=vec3(0.0);
for(int i=0;i<int(terrainActivityOverlayInfo.w);i++){
 vec2 center=vec2(planningScalar(i*4),planningScalar(i*4+1));
 float distanceToRing=length(planningPoint.xz-center)-planningScalar(i*4+2);
 float pixel=max(fwidth(distanceToRing),0.0001);
 float rgb=planningScalar(i*4+3);
 baseTint=vec3(floor(rgb/65536.0),floor(rgb/256.0)-floor(rgb/65536.0)*256.0,rgb-floor(rgb/256.0)*256.0)/255.0;
 float line=1.0-smoothstep(0.5,1.5,abs(distanceToRing)/pixel);
 baseOpacity=max(baseOpacity,max(0.12*step(distanceToRing,0.0),0.85*line));
}
finalColor=mix(finalColor,baseTint,baseOpacity*step(0.0,borderDistance));

if(borderDistance>=0.0&&terrainMapOverlayInfo.w>256.0){
 vec2 activityUv=vec2(planningPoint.x/2184.0+0.5,0.5-planningPoint.z/1890.0);
 if(terrainActivityOverlayInfo.y>0.5){vec4 heat=planningActivity(activityUv,2.0,terrainOverlayInfo,terrainMapOverlayInfo);finalColor=mix(finalColor,heat.rgb,heat.a*terrainActivityOverlayInfo.z);}
 if(terrainActivityOverlayInfo.x>0.5){vec4 front=planningActivity(activityUv,1.0,terrainOverlayInfo,terrainMapOverlayInfo);finalColor=mix(finalColor,front.rgb,front.a);}
}
`;
 const fragment=(body+mapBody+activityBody).replace(/planningScalar\((i\*4(?:\+[123])?)\)/g,'planningScalar($1,terrainOverlayInfo,terrainMapOverlayInfo)');
 const wgsl=fragment.replace(/\bcontourGap\d+\b/g,'terrain.$&').replaceAll('vContourHeight','input.vContourHeight').replaceAll('dFdx(','dpdx(').replaceAll('dFdy(','dpdy(').replaceAll('vPosition','input.vPosition').replaceAll('terrainOverlayInfo',water?'material.terrainOverlayInfo':'terrain.terrainOverlayInfo').replaceAll('terrainMapOverlayInfo',water?'material.terrainMapOverlayInfo':'terrain.terrainMapOverlayInfo').replaceAll('terrainGridOverlayInfo',water?'material.terrainGridOverlayInfo':'terrain.terrainGridOverlayInfo').replaceAll('terrainActivityOverlayInfo',water?'material.terrainActivityOverlayInfo':'terrain.terrainActivityOverlayInfo')
  .replaceAll('vec3(','vec3<f32>(').replaceAll('vec2(','vec2<f32>(')
  .replace(/\bvec4 (\w+)=/g,'let $1=').replace(/\bfloat (\w+)=/g,'var $1=').replace(/\bvec3 (\w+)=/g,'var $1=').replace(/\bvec2 (\w+)=/g,'let $1=')
  .replace('float(i)','f32(i)').replace(`for(int i=0;i<int(${water?'material':'terrain'}.terrainActivityOverlayInfo.w);i++)`,`for(var i=0;i<i32(${water?'material':'terrain'}.terrainActivityOverlayInfo.w);i++)`)
  .replace('bool exempt=false','var exempt=false').replace(`for(int i=0;i<int(${water?'material':'terrain'}.terrainOverlayInfo.z);i++)`,`for(var i=0;i<i32(${water?'material':'terrain'}.terrainOverlayInfo.z);i++)`);
 return {...(filtered?{attributes:{aContourHeight:'float32'},interStage:{vContourHeight:'f32'}}:{}),name:filtered?'filteredTerrainPlanningOverlays':solidWater?'solidWaterPlanningOverlays':water?'waterPlanningOverlays':'terrainPlanningOverlays',bindings:{[water?'material':'terrain']:{terrainOverlayInfo:'vec4<f32>',terrainMapOverlayInfo:'vec4<f32>',terrainGridOverlayInfo:'vec4<f32>',terrainActivityOverlayInfo:'vec4<f32>',...(water?{}:{...gapBindings,uTerrainExemptions:'texture_2d<f32>'})}},
  gpu:{header:gpu,fragment:{...(solidWater?{material:'albedo = material.baseColor.rgb; alpha = material.baseColor.a;'}:{}),end:wgsl}},gl:{header:gl,fragment:{...(solidWater?{material:'albedo = material.baseColor.rgb; alpha = material.baseColor.a;'}:{}),end:water?fragment.replaceAll('terrainOverlayInfo','material.terrainOverlayInfo').replaceAll('terrainMapOverlayInfo','material.terrainMapOverlayInfo').replaceAll('terrainGridOverlayInfo','material.terrainGridOverlayInfo').replaceAll('terrainActivityOverlayInfo','material.terrainActivityOverlayInfo'):fragment}}};
}

export function createTerrainPlanningOverlays(){
 const info=new Float32Array([0,0,0,CONTOUR_INTERVAL]),mapInfo=new Float32Array([0,0,0,256]),gridInfo=new Float32Array(4),activityInfo=new Float32Array([0,0,1,0]);
 const source=new BufferImageSource({resource:new Uint8Array(256*4),width:256,height:1,format:'rgba8unorm',autoGenerateMipmaps:false,scaleMode:'nearest',alphaMode:'no-premultiply-alpha'});
 const texture=new Texture({source});
 const disabled=new Float32Array(4);
 let lastItems,lastLabels,lastStyle,lastMinute,lastKey='',territoryKey='',ringKey='[]',circles=[],raster=null,frontPixels=null,heatPixels=null,disposed=false;
 const gaps=gapNames.map(()=>new Float32Array(4));
 const gapUniforms=Object.fromEntries(gapNames.map((name,i)=>[name,{value:gaps[i],type:'vec4<f32>'}]));
 function setGaps(labels){
  let dirty=false;
  for(let i=0;i<gaps.length;i++){
   const next=labels[i],gap=gaps[i];
   if(!next){if(gap[3]){gap[3]=0;dirty=true;}continue;}
   const {x,z,level,radius}=next;
   if(gap[0]===Math.fround(x)&&gap[1]===Math.fround(z)&&gap[2]===level&&gap[3]===Math.fround(radius))continue;
   gap[0]=x;gap[1]=z;gap[2]=level;gap[3]=radius;dirty=true;
  }
  return dirty;
 }
 return {gapUniforms,setGaps,info,mapInfo,gridInfo,activityInfo,source,bit:terrainPlanningOverlayBit(),filteredBit:terrainPlanningOverlayBit({filtered:true}),waterBit:terrainPlanningOverlayBit({water:true}),solidWaterBit:terrainPlanningOverlayBit({water:true,solidWater:true}),bindWater(material,enabled=true){material.data.terrainOverlayInfo=enabled?info:disabled;material.data.terrainMapOverlayInfo=enabled?mapInfo:disabled;material.data.terrainGridOverlayInfo=enabled?gridInfo:disabled;material.data.terrainActivityOverlayInfo=enabled?activityInfo:disabled;material.textures.baseColor=texture;},get enabled(){return !!(info[0]||info[1]||mapInfo[0]||mapInfo[1]||mapInfo[2]||gridInfo[0]||activityInfo[0]||activityInfo[1]||activityInfo[3]);},get key(){return Number(this.enabled);},
  set({rdz=false,topo=false,borders=false,divisions=false,faction=false,grid=false,gridCell=null,front=false,hotspots=false,baseRings=[],frontImage=null,heatImage=null,heatAlpha=1}={},state){
   if(disposed)return false;
   let changed=info[0]!==Number(rdz)||info[1]!==Number(topo)||mapInfo[0]!==Number(borders)||mapInfo[1]!==Number(divisions)||mapInfo[2]!==Number(faction),upload=false;
   const nextRings=JSON.stringify(baseRings);
   if(nextRings!==ringKey){upload=true;ringKey=nextRings;}
   const nextActivity=[Number(front),Number(hotspots),heatAlpha,baseRings.length];
   if(nextActivity.some((value,i)=>activityInfo[i]!==Math.fround(value))){activityInfo.set(nextActivity);changed=true;}
   if(frontImage&&frontImage!==frontPixels){frontPixels=frontImage;upload=true;}
   if(heatImage&&heatImage!==heatPixels){heatPixels=heatImage;upload=true;}
   if((frontPixels||heatPixels)&&!raster){raster=new Uint8Array(MAP_OVERLAY_SIZE*MAP_OVERLAY_SIZE*4);}
   const nextGrid=[Number(grid),gridCell?.[0]??0,gridCell?.[1]??0,Number(!!gridCell)];
   if(nextGrid.some((value,i)=>gridInfo[i]!==Math.fround(value))){gridInfo.set(nextGrid);changed=true;}
   const newlyEnabled=rdz&&!info[0];info[0]=Number(rdz);info[1]=Number(topo);mapInfo[0]=Number(borders);mapInfo[1]=Number(divisions);mapInfo[2]=Number(faction);
   if(rdz&&(newlyEnabled||lastItems!==state?.items)){
    lastItems=state?.items;const next=rdzExemptions(state),key=JSON.stringify(next);
    if(key!==lastKey){circles=next;lastKey=key;upload=true;}
   }
   const minute=Math.floor((state?.referenceTimestamp??Date.now())/60000),style=String(state?.warStart)+':'+String(state?.suppressFaction);
   if((divisions||faction)&&(!raster||lastLabels!==state?.labels||lastStyle!==style||lastMinute!==minute)){
    lastLabels=state?.labels;lastStyle=style;lastMinute=minute;
    const sites=planningTerritories(state),key=JSON.stringify(sites);
    if(!raster||key!==territoryKey){raster=rasterizePlanningTerritories(sites);territoryKey=key;upload=true;}
   }
   if(upload){
    const records=[...baseRings,...circles];info[2]=records.length;
    const width=raster?MAP_OVERLAY_SIZE:256,rows=Math.max(1,Math.ceil(records.length*4/width)),data=new Float32Array(width*(rows+(raster?width*3:0)));
    records.forEach((circle,i)=>data.set(circle,i*4));const bytes=new Uint8Array(data.buffer);if(raster)bytes.set(raster,width*rows*4);if(frontPixels)bytes.set(frontPixels,width*(rows+width)*4);if(heatPixels)bytes.set(heatPixels,width*(rows+width*2)*4);
    source.resource=bytes;source.resize(width,data.length/width);source.update();mapInfo[3]=width;changed=true;
   }
   return changed;
  },
  destroy(){if(disposed)return;disposed=true;texture.destroy(true);lastItems=null;lastLabels=null;raster=null;frontPixels=null;heatPixels=null;}
 };
}
