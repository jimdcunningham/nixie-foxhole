import treeProfiles from '../runtime/tree-collision.json' with {type:'json'};
import obstacleProfiles from '../runtime/obstacle-collision.json' with {type:'json'};
// Classify native meshes consistently even when a blueprint exports them as props.
export const worldModelLayers=['building','structures','rocks','trees','vegetation','infrastructure'];
export const isVegetationLayer=category=>category==='trees'||category==='vegetation';
// Audited native building families include static scenery, blueprint assemblies,
// and catalog markers. Classify an assembly by its owner so roofs and fixtures
// stay with the building, rather than testing each component mesh in isolation.
const townBuildings=/^(?:Town[CW](?:ExtraSmall|Small|Med|Large|Greenhouse)|Unique[CW](?:Church|BellTower|CoalPlant|Pub|TrainStation|Warehouse|WaterMill|WindMill))/i;
const smallBuildings=/^(?:Barn(?:[0-9]|South|$)|Shack[_0-9]|Shanty[0-9]|House[0-9]|Lighthouse(?:[0-9]|$)|Outhouse[_0-9]|(?:Camp|Canvas|Medical|Hunters)Tent(?:[0-9]|Destroyed|$)|BombStorage[0-9])/i;
const nativeBuildings=/^BP(?:(?:Destroyed)?(?:Garrison(?:Barn|(?:House)?FishHut)|RelicBase|Keep|ObservationTower)|RVT[123]Room|Factory|Refinery|StorageFacility|Seaport|Hospital|MassProduction|VehicleFactory|AircraftDepot|AircraftFactory|ConstructionYard|EngineeringCenter|TownBase)(?:[0-9_]|$)/i;
const buildingFamily=name=>{name=name.replace(/_C$/i,'');return townBuildings.test(name)||smallBuildings.test(name)||nativeBuildings.test(name);};
// The original importer's infrastructure category also includes walls, fences,
// floors and stairs. Only keep traffic surfaces and their bridge/track assemblies.
const transportAssemblies=/^BP(?:ConcreteBridge(?:NoBlocker)?|Drawbridge[A-Z]|TrainBridge[A-Z]|PlatformBridge|TrenchBridge|(?:NoVis|Preplaced)?RailTrackSpline(?:Biarc|Foundation)?|RailBumper|AircraftRunwayT[0-9]+)(?:_|$)/i;
const transportMeshes=/^(?:Bridge(?:Broken|Medium|SmallMiddle|$)|DamBridge[0-9T]|DrawBridgeDestroyed|TrainBridge(?:End|Section)|TrenchBridge(?:Body|Ramp)|WoodSmallBridgePath|Railroad[_0-9]|RailBumper(?:[0-9_]|$)|SK_RailTrackSwitch(?:[0-9_]|$)|RoadGreatMarch|SingleRoadBrick[0-9])/i;
// Native glacier/ice shelves are natural formations, including blueprint chunks.
const rockMeshes=/^(?:(?:UnderWater)?Rock(?!et)|ShorelineRocks|SnowRocks(?:[0-9_]|$)|Cliff|Boulder|IcePlatform(?:Sharp|Soft)_)/i;
export function worldModelLayer(prototype){
 if(prototype.kind==='building')return 'building';
 const mesh=(prototype.path||prototype.name||'').split('/').at(-1).split('.')[0];
 // Extracted trunks and stumps must stay visible even without decorative
 // foliage. Additional blocking bushes retain their normal rendering policy.
 const path=prototype.path?.split('.')[0];
 if(treeProfiles[path]&&!treeProfiles[path][0].vegetation)return 'trees';
 if(prototype.category==='rocks'||rockMeshes.test(mesh))return 'rocks';
 if(/^(?:DeadTree|FallenTree|Tree(?:Trunk|Stump|_|[0-9]|$)|Stump|Birch|SilverBirch|Pine|Fir(?:[0-9]|Snow|Dead|$)|(?:Aspen|Olive|Cypress)Tree(?!Bush)|PoplarTree|BeechTree|OakTree|Willow)/i.test(mesh))return 'trees';
 if(prototype.category==='vegetation'&&(obstacleProfiles[path]||prototype.catalogBinding?.kind==='fixed'))return 'structures';
 if(prototype.category==='vegetation'||/\/Foliage\//i.test(prototype.path||''))return 'vegetation';
 if(prototype.category==='structures'||prototype.category==='infrastructure'){
  const owner=(prototype.name||'').split('/')[0];
  if(buildingFamily(owner)||buildingFamily(mesh))return 'building';
  if(prototype.file==='native-roads.glb'||transportAssemblies.test(owner)||transportMeshes.test(mesh))return 'infrastructure';
  return 'structures';
 }
 return prototype.category;
}
const normalized=new WeakMap();
export function normalizeWorldModelLayers(data){
 if(normalized.has(data))return normalized.get(data);
 let changed=false;const prototypes=data.prototypes.map(p=>{
  // Older building exports store the native actor ID in the placement name.
  if(p.kind==='building'){
   if(!p.placements?.some(row=>!row.actor&&row.name))return p;
   changed=true;
   return {...p,placements:p.placements.map(row=>row.actor||!row.name?row:{...row,actor:row.name})};
  }
  const category=worldModelLayer(p);if(category===p.category)return p;changed=true;return {...p,category};
 });
 const result=changed?{...data,prototypes}:data;normalized.set(data,result);normalized.set(result,result);return result;
}
