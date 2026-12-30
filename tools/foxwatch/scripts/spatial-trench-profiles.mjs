// Keep the corner fill in the cap's original parent space. It then follows
// the same endpoint transform and disappears with the cap at a connection.
function includeCapFill(id,part,sourceNodes,assets){
 const side=id==='dirtback'?'SideBack':id==='dirtfront'?'SideFront':null;
 if(!side)return;
 const visit=node=>{
  const parent=sourceNodes.find(source=>source.id===node.id);
  for(const child of node.children??[])visit(child);
  if(!node.children?.some(child=>child.name?.split(':').at(-1).toLowerCase()===id))return;
  for(const fill of parent?.children??[]){
   if(!fill.spatialFillTags?.includes(side)||!fill.meshId)continue;
   const mesh=assets.meshes.find(entry=>entry.id===fill.meshId);
   if(!mesh)throw Error('Missing trench cap fill: '+fill.meshId);
   if(!part.assets.meshes.some(entry=>entry.id===mesh.id))part.assets.meshes.push(structuredClone(mesh));
   const copy=structuredClone(fill);
   delete copy.spatialFillTags;
   copy.visible=true;
   node.children.push(copy);
  }
 };
 part.scene.roots.forEach(visit);
}

/** Export one canonical native prototype per authored component. Placement remains runtime-derived. */
export async function prepareSpatialTrenchScene(asset,input,load){
 if(!/^trenchconnectort[123]$/.test(asset.id))return input;
 const sourceNodes=[];const visit=node=>{sourceNodes.push(node);(node.children??[]).forEach(visit);};input.scene.roots.forEach(visit);
 const height=name=>sourceNodes.find(node=>node.name?.split(':').at(-1)===name)?.unrealLocationCentimeters?.[2];
 const floorZ=height('FloorQuadrilateralCover');if(!Number.isFinite(floorZ))throw Error('Missing authored trench floor height: '+asset.id);
 const roofZ=height('BPTrenchConnectorRoofModSlot')??floorZ,defenseZ=height('LeftDefenseModSlot');
 const result=structuredClone(input);result.scene.roots=[];result.assets={meshes:[],materials:[]};
 delete result.spatialLayerGroups;delete result.spatialModifications;result.spatialTrenchParts={};
 const layers=[...(asset.renderLayers??[]).map(layer=>{
  const id=layer.i??layer.id,name=layer.cn??layer.componentName;
  // Raw declarations may include components absent from this tier's extracted scene.
  // Native mesh prototypes remain required even when absent from the preview pose.
  const absent=name&&!name.startsWith('mesh:')&&!sourceNodes.some(node=>node.name?.split(':').at(-1).toLowerCase()===name.split(':').at(-1).toLowerCase());
  return [id,asset.id+'/components/'+id+'.scene.json',absent];
 }),['floor','trencht'+asset.id.at(-1)+'/components/floor.scene.json']];
 for(const [id,path,absent]of layers){const part=await load(path);if(!part){if(absent)continue;throw Error('Missing trench spatial prototype: '+path);}
  const key='spatial-trench-'+id,copy=structuredClone(part),ids=new Map();
  includeCapFill(id,copy,sourceNodes,input.assets);
  for(const mesh of copy.assets.meshes){const qualified=key+':'+mesh.id;ids.set(mesh.id,qualified);mesh.id=qualified;result.assets.meshes.push(mesh);}
  result.assets.materials.push(...copy.assets.materials??[]);
  const qualify=node=>{node.id=key+':'+node.id;delete node.spatialGroup;if(node.meshId)node.meshId=ids.get(node.meshId);(node.children??[]).forEach(qualify);};copy.scene.roots.forEach(qualify);
  const z=id.startsWith('piece-') ? /^piece-trench(?:connector|barbed)/.test(id) ? defenseZ : /^piece-trencht3roof/.test(id) ? roofZ : floorZ : 0;
  if(!Number.isFinite(z))throw Error('Missing authored trench prototype height: '+id);
  result.scene.roots.push({id:key,name:key,visible:true,spatialGroup:key,unrealLocationCentimeters:[0,0,z],children:copy.scene.roots});result.spatialTrenchParts[id]=key;
 }
 // Roof01 maps only a narrow patch of the atlas. Keep its profile for
 // older clients, and expose the matching full bay from the straight roof
 // for renderers that can align the texture joins beneath the ribs.
 if(result.spatialTrenchParts['piece-trencht3roof01']){
  const roof=await load('trencht3/modifications/trenchroof.scene.json');
  const nodes=[];
  const walk=node=>{nodes.push(node);node.children?.forEach(walk);};
  roof?.scene.roots.forEach(walk);
  const panel=nodes.find(node=>node.name==='RoofEndFront');
  const mesh=roof?.assets.meshes.find(entry=>entry.id===panel?.meshId);
  if(!mesh||!panel)throw Error('Missing concrete trench roof bay');
  const key='spatial-trench-roof-bay';
  result.assets.meshes.push({...mesh,id:key});
  result.scene.roots.push({id:key,name:key,visible:true,spatialGroup:key,
   unrealLocationCentimeters:[0,0,roofZ],children:[{...panel,id:key+':panel',meshId:key,children:[]}]});
  result.spatialTrenchParts.roofBay=key;
 }
 return result;
}
export function spatialTrenchProfile(scene,document,exported){
 if(!scene.spatialTrenchParts)return undefined;const parts={};
 for(const[id,key]of Object.entries(scene.spatialTrenchParts)){
  const group=document.nodes.find(node=>node.name===exported.semanticGroups?.[key]),meshes=new Set();
  const visit=node=>{if(node.mesh!==undefined)meshes.add(node.mesh);(node.children??[]).forEach(index=>visit(document.nodes[index]));};if(group)visit(group);
  if(!meshes.size)throw Error('Trench prototype has no exported geometry: '+id);
  parts[id]={meshIndex:[...meshes][0],...(meshes.size>1?{meshIndices:[...meshes]}:{}),origin:[0,0,0]};
 }
 return {version:1,parts};
}
