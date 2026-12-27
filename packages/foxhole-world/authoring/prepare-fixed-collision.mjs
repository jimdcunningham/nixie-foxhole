// Run after compact world publication with the matching decoded FoxWatch bundle.
// node authoring/prepare-fixed-collision.mjs <decoded-asset-bundle> <foxhole/assets>
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {brotliDecompressSync} from 'node:zlib';
import {catalogBindingFor,catalogPlacementAssets} from './catalog-world-policy.mjs';
import bindings from './native-catalog-bindings.json' with {type:'json'};
import {corners,convex} from './obstacle-vertices.mjs';
import {obstacleFaces} from './obstacle-faces.mjs';

const [bundle,assets]=process.argv.slice(2);
const json=(root,path)=>JSON.parse(readFileSync(join(root,path)));
const unpack=ref=>JSON.parse(brotliDecompressSync(readFileSync(join(assets,'world',ref.path))));
const meta=json(bundle,'decoded-asset-bundle.v1.json');
const inspections=json(bundle,'inspections/foxwatch-package-inspections.v1.json');
if(!meta.complete||meta.pakFingerprint!==inspections.PakFingerprint)throw Error('Inconsistent FoxWatch bundle');
const catalog={assets:Object.fromEntries(json(assets,'manifest.v1.json').assets.map(a=>[a.id,a]))};
const targets=new Set();
for(const region of Object.values(json(assets,'world/index.json').regions)){
 const manifest=unpack(region.manifest);
 const data=unpack(manifest.resources[region.id+'/world.json'].resource);
 for(const p of data.prototypes){
  if(p.catalogBinding?.kind!=='fixed')continue;
  for(const id of catalogPlacementAssets(catalogBindingFor(p,catalog))){
   if(!catalog.assets[id])throw Error('Missing fixed catalog asset '+id);
   if(!catalog.assets[id].isItem)targets.add(id);
  }
 }
}

function vector(text,keys){
 const v=Object.fromEntries(text.split(' ').map(field=>field.split('=')));
 const values=keys.map(key=>Number(v[key]));
 if(!values.every(Number.isFinite))throw Error('Invalid component transform '+text);
 return values;
}

function transform(component){
 const [x,y,z]=vector(component.AbsoluteLocation,['X','Y','Z']);
 const [sx,sy,sz]=vector(component.AbsoluteScale,['X','Y','Z']);
 const [pitch,yaw,roll]=vector(component.AbsoluteRotation,['P','Y','R']).map(a=>a*Math.PI/180);
 const [sp,syaw,sr]=[pitch,yaw,roll].map(Math.sin),[cp,cy,cr]=[pitch,yaw,roll].map(Math.cos);
 return point=>{
  const u=point.X*sx,v=point.Y*sy,w=point.Z*sz;
  const a=v*cr+w*sr,h=w*cr-v*sr,d=u*cp-h*sp;
  return [x+cy*d-syaw*a,y+syaw*d+cy*a,z+u*sp+h*cp].map(Math.round);
 };
}

function componentsFor(path){
 const components=inspections.BlueprintComponents[path];
 const exports=json(join(bundle,'packages'),path.replace(/\.uasset$/,'.json'));
 const meshes=components.filter(c=>{
  if(!c.MeshPath||c.MeshType!=='static'||c.IsHiddenInGame||c.IsVisible===false)return false;
  const source=exports.find(o=>o.Name===c.ComponentName||o.Name===c.ComponentName+'_GEN_VARIABLE');
  const body=source?.Properties?.BodyInstance;
  return !body?.CollisionEnabled?.endsWith('NoCollision')&&body?.CollisionProfileName!=='NoCollision';
 });
 // Blueprint tags identify the structural component separately from the
 // removable roof, weapon, windows and props. Untagged ruins can have several
 // independent bodies attached directly to the structure root.
 const primary=meshes.filter(c=>c.ComponentTags.some(t=>['MultiplexedHouse','MultiplexedBase','Multiplexed','Base'].includes(t)));
 return primary.length?primary:meshes.filter(c=>c.AttachParentName==='StructureArrow'&&!c.ComponentTags.includes('VToggle'));
}

function partsFor(c){
 const data=json(join(bundle,'packages'),c.MeshPath.replace(/\.uasset$/,'.json'));
 const project=transform(c);
 return data.filter(o=>o.Type==='BodySetup').flatMap(o=>{
  const {AggGeom:geom,DefaultInstance:body}=o.Properties;
  if(!geom||body?.CollisionProfileName!=='BlockAll'||body.CollisionEnabled?.endsWith('NoCollision'))return [];
  return [...(geom.BoxElems??[]).map(corners),...(geom.ConvexElems??[]).map(convex)].map(points=>{
   const vertices=points.flatMap(project);
   return {vertices,faces:obstacleFaces(vertices)};
  });
 });
}

const rows=[];
for(const id of [...targets].sort()){
 const types=Object.keys(bindings.blueprints).filter(k=>bindings.blueprints[k]===id);
 const paths=Object.keys(inspections.BlueprintComponents).filter(p=>types.includes(p.split('/').at(-1).replace(/\.uasset$/,'_C')));
 if(paths.length!==1)throw Error('Ambiguous or absent FoxWatch binding: '+id);
 const components=componentsFor(paths[0]).map(c=>({component:c.ComponentName,mesh:c.MeshPath,parts:partsFor(c)})).filter(c=>c.parts.length);
 if(!components.length)throw Error('Missing native collision: '+id);
 rows.push('  '+JSON.stringify(id)+': '+JSON.stringify(components));
}
const header={steamBuildId:meta.steamBuildId,pakFingerprint:meta.pakFingerprint};
writeFileSync(new URL('../runtime/fixed-collision.json',import.meta.url),
 '{"source":'+JSON.stringify(header)+',"assets":{\n'+rows.join(',\n')+'\n}}\n');
console.log(rows.length,'fixed collision profiles');
