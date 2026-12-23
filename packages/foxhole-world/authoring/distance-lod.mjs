import {MESH3D_LANE_VISIBILITY} from '@pixi/3d';
import {uploadLodVisibility} from './lod-visibility-upload.mjs';
export function chooseLod({distance,radius,tinyRadius=radius,height,fov,category,cover,previous=0,tinyCover=true,orthographicHeight=null}){
 return chooseLodValues(distance,radius,orthographicHeight?height/orthographicHeight:height/(2*Math.tan(fov*Math.PI/360)),category,cover,previous,tinyCover,!!orthographicHeight,tinyRadius);
}
function chooseLodValues(distance,radius,projection,category,cover,previous,tinyCover,orthographic=false,tinyRadius=radius){ const near=(category==='vegetation'||category==='trees')?120:180,d=Math.max(0,distance-radius),diameter=2*radius*projection/(orthographic?1:Math.max(1,distance));
 // Small ground-cover cards need detail according to their on-screen size,
 // including orthographic views. The tree proximity floor would otherwise keep
 // a nine-pixel grass tuft at full geometry throughout the nearest 130 metres.
 if(cover){
  // Only the subpixel visibility decision uses the projected tuft size.
  // Native detail transitions and the near guard still use the full bounds.
  const tinyDiameter=tinyRadius===radius?diameter:2*tinyRadius*projection/(orthographic?1:Math.max(1,distance));
  if(tinyCover&&d>Math.max(2,radius*4)&&tinyDiameter<(previous===-1?.95:.7))return -1;
  let level=diameter>=48?0:diameter>=16?1:2;
  if(previous===0&&diameter>40)level=0;
  if(previous===1&&diameter>14&&diameter<55)level=1;
  if(previous===2&&diameter<19)level=2;
  return level;
 }
 if(d<near+10)return 0;
 if(previous===0&&d<near+25)return 0;
 let level=diameter>=100?0:diameter>=30?1:2;
 if(d<near*2)level=Math.min(1,level);
 if(previous===0&&diameter>85)level=0;
 if(previous===1&&diameter>26&&diameter<115)level=1;
 if(previous===2&&diameter<35&&d>=near*2)level=2;
 return level;
}
// The pinned Pixi 3D beta has no slot-visibility setter. Keep its CPU field and
// GPU visibility lane in sync, without changing pass membership or rebuilding
// draw commands. Both WebGL replay and WebGPU compaction consume these fields.
export function setLodSlotVisible(batch,index,visible,dirty){
 if(batch.setVisibleAt){batch.setVisibleAt(index,visible);return;}
 const item=batch.items[index],value=visible?1:0;if(item._worldVisible===value)return;
 const store=batch.batch.storeBuffer,row=item._storeIndex;
 if(store.stride!==24||MESH3D_LANE_VISIBILITY!==19)throw Error('Unsupported Pixi 3D slot layout');
 item._worldVisible=value;store.u32Data[row*store.stride+MESH3D_LANE_VISIBILITY]=value;
 const span=dirty.get(batch);if(span){span[0]=Math.min(span[0],row);span[1]=Math.max(span[1],row);span[2].push(row);}else dirty.set(batch,[row,row,[row]]);
}
function flush(dirty){for(const [batch,[min,max,rows]]of dirty){uploadLodVisibility(batch.batch.storeBuffer,min,max,rows);batch.batch._visibilityDirtyId++;}}
// Keep native placement decisions unchanged. Each cell shares a proximity
// policy and a half-octave radius band so nearby large trees do not force
// distant grass to be retested. Centres and radii are fixed at import time.
function buildLodCells(records){
 const buckets=new Map();
 for(const r of records){
  const {center,radius,cover,category}=r;
  const policy=cover?0:category==='vegetation'||category==='trees'?1:2;
  const key=Math.floor(center[0]/96)+512*Math.floor(center[2]/96)
   +262144*(policy+3*Math.floor(2*Math.log2(Math.max(.01,radius))));
  let cell=buckets.get(key);
  if(!cell){
   cell={category,cover,records:[],level:0,minRadius:Infinity,maxRadius:0,minTiny:Infinity,maxTiny:0,
    x:Infinity,y:Infinity,z:Infinity,maxX:-Infinity,maxY:-Infinity,maxZ:-Infinity,extent:0};
   buckets.set(key,cell);
  }
  cell.records.push(r);
  cell.x=Math.min(cell.x,center[0]);cell.maxX=Math.max(cell.maxX,center[0]);
  cell.y=Math.min(cell.y,center[1]);cell.maxY=Math.max(cell.maxY,center[1]);
  cell.z=Math.min(cell.z,center[2]);cell.maxZ=Math.max(cell.maxZ,center[2]);
  cell.minRadius=Math.min(cell.minRadius,radius);cell.maxRadius=Math.max(cell.maxRadius,radius);
  const tiny=r.tinyRadius??radius;
  cell.minTiny=Math.min(cell.minTiny,tiny);cell.maxTiny=Math.max(cell.maxTiny,tiny);
 }
 const cells=[...buckets.values()];
 for(const cell of cells){
  cell.x=(cell.x+cell.maxX)/2;cell.y=(cell.y+cell.maxY)/2;cell.z=(cell.z+cell.maxZ)/2;
  cell.extent=Math.hypot(cell.maxX-cell.x,cell.maxY-cell.y,cell.maxZ-cell.z)+1e-7;
 }
 return cells;
}

// With a common previous level, decreasing distance or increasing radius can
// only select finer detail. Testing conservative extremes covers every point
// in the cell, including hysteresis, orthographic scale and subpixel cover.
const MIXED=-2;
function unchanged(cell,x,y,z,projection,tinyCover,orthographic){
 const previous=cell.level;
 if(previous===MIXED)return false;
 const dx=cell.x-x,dy=cell.y-y,dz=cell.z-z,d=Math.sqrt(dx*dx+dy*dy+dz*dz);
 return chooseLodValues(d-cell.extent,cell.maxRadius,projection,cell.category,cell.cover,previous,tinyCover,orthographic,cell.maxTiny)===previous
  &&chooseLodValues(d+cell.extent,cell.minRadius,projection,cell.category,cell.cover,previous,tinyCover,orthographic,cell.minTiny)===previous;
}
export function createDistanceLod(records,sourceTriangles){
 // Building/catalog-only cells have no authored native LOD. Keep their report,
 // but do not allocate selection scratch or inspect the moving camera.
 if(!records.length){
  const report={mode:'native',eligiblePlacements:0,full:0,medium:0,distant:0,subpixelCover:0,sourceTriangles,selectedTriangles:sourceTriangles,changedPlacements:0,selectionCpuMs:0,note:'No native LOD candidates; source geometry retained.'};
  return {update:({full=false}={})=>{report.mode=full?'full':'native';return false;},snapshot:()=>report};
 }
 const dirty=new Map(),activeBatches=new Map(),counts=[records.length,0,0];let lastTime=-Infinity,hasPosition=false,lastX=0,lastY=0,lastZ=0,lastSpan=null,lastHeight=null,lastProjection=null,lastFull=null,lastTinyCover=null,report={},selectedTriangles=sourceTriangles,hidden=0;
 for(const r of records){for(const s of r.levels[0]){setLodSlotVisible(s.batch,s.index,true,dirty);if(!activeBatches.has(s.batch))activeBatches.set(s.batch,s.batch.size);}r.level=0;r.triangles=r.levels.map(slots=>slots.reduce((sum,s)=>sum+s.triangles,0));for(const level of [1,2])for(const s of r.levels[level]){setLodSlotVisible(s.batch,s.index,false,dirty);if(!activeBatches.has(s.batch))activeBatches.set(s.batch,0);}}
 flush(dirty);for(const [b,count]of activeBatches)b.visible=count>0;
 const cells=buildLodCells(records);
 function update({position,height,fov,orthographicHeight=null,full=false,tinyCover=true,now=performance.now(),force=false}){
  // Scalar camera state avoids per-cell arrays and string keys on every frame.
  const projectionKey=orthographicHeight?'orthographic':fov,sameView=height===lastHeight&&projectionKey===lastProjection&&full===lastFull&&tinyCover===lastTinyCover,scaleChanged=orthographicHeight&&Math.abs(orthographicHeight-(lastSpan||0))>.01,moved=hasPosition?Math.hypot(position[0]-lastX,position[1]-lastY,position[2]-lastZ):Infinity;
  if(!force&&sameView&&(full||moved<.01&&!scaleChanged||now-lastTime<150&&moved<5))return false;
  const started=performance.now(),projection=orthographicHeight?height/orthographicHeight:height/(2*Math.tan(fov*Math.PI/360));
  const x=position[0],y=position[1],z=position[2],orthographic=!!orthographicHeight;
  dirty.clear();
  let changed=0,checked=0;
  for(const cell of cells){
   if(full?cell.level===0:unchanged(cell,x,y,z,projection,tinyCover,orthographic))continue;
   checked+=cell.records.length;
   let common;
   for(const r of cell.records){
    const dx=r.center[0]-x,dy=r.center[1]-y,dz=r.center[2]-z;
    const previous=r.level;
    const level=full?0:chooseLodValues(Math.sqrt(dx*dx+dy*dy+dz*dz),r.radius,projection,r.category,r.cover,previous,tinyCover,orthographic,r.tinyRadius);
    if(common===undefined)common=level;
    else if(common!==level)common=MIXED;
    if(level===previous)continue;
    if(previous<0)hidden--;
    else{
     counts[previous]--;selectedTriangles-=r.triangles[previous];
     for(const s of r.levels[previous]){
      setLodSlotVisible(s.batch,s.index,false,dirty);
      const count=activeBatches.get(s.batch)-1;
      activeBatches.set(s.batch,count);
      if(!count)s.batch.visible=false;
     }
    }
    if(level<0)hidden++;
    else{
     counts[level]++;selectedTriangles+=r.triangles[level];
     for(const s of r.levels[level]){
      setLodSlotVisible(s.batch,s.index,true,dirty);
      const count=activeBatches.get(s.batch);
      activeBatches.set(s.batch,count+1);
      if(!count)s.batch.visible=true;
     }
    }
    r.level=level;changed++;
   }
   cell.level=common;
  }
  flush(dirty);lastTime=now;lastHeight=height;lastProjection=projectionKey;lastFull=full;lastTinyCover=tinyCover;lastSpan=orthographicHeight;lastX=position[0];lastY=position[1];lastZ=position[2];hasPosition=true;report={mode:full?'full':'native',eligiblePlacements:records.length,full:counts[0],medium:counts[1],distant:counts[2],subpixelCover:hidden,sourceTriangles,selectedTriangles,checkedPlacements:checked,changedPlacements:changed,selectionCpuMs:performance.now()-started,note:'Selected resident triangle candidates before frustum culling; nearby source geometry and native texture resolutions retained.'};return changed>0;
 }
 return{update,snapshot:()=>report};
}
