using CUE4Parse.UE4.Assets.Exports;
using CUE4Parse.UE4.Assets.Exports.Component;
using CUE4Parse.UE4.Assets.Exports.StaticMesh;
using CUE4Parse.UE4.Assets.Exports.SkeletalMesh;
using CUE4Parse.UE4.Assets.Exports.Material;
using CUE4Parse.UE4.Assets.Exports.Texture;
using CUE4Parse.UE4.Objects.UObject;
using CUE4Parse.UE4.Objects.Core.Math;
using CUE4Parse.FileProvider;
using CUE4Parse_Conversion;
using CUE4Parse_Conversion.Meshes;
using CUE4Parse_Conversion.Textures;
using FoxWatchService;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using System.Text.Json;
using System.Text.RegularExpressions;
public static class ExtraProbe{
 public static List<UMaterialInterface?> ResolveMaterials(DefaultFileProvider provider,FoxWatchBlueprintComponentReference component,IEnumerable<UMaterialInterface?> defaults){
  var materials=defaults.ToList();
  foreach(var assignment in component.MaterialOverrides){if(assignment.Index<0||assignment.Index>=materials.Count)throw new Exception("Native component material slot outside mesh");materials[assignment.Index]=provider.LoadPackage(assignment.MaterialPath).GetExports().OfType<UMaterialInterface>().First();}
  return materials;
 }
 static FVector Vector(string s,FVector fallback){var v=Regex.Matches(s??"",@"[-+]?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?").Select(m=>float.Parse(m.Value,System.Globalization.CultureInfo.InvariantCulture)).ToArray();return v.Length>=3?new FVector(v[0],v[1],v[2]):fallback;}
 static FTransform Local(FoxWatchBlueprintComponentReference c){var r=Vector(c.RelativeRotation,FVector.ZeroVector);return new FTransform(new FRotator(r.X,r.Y,r.Z).Quaternion(),Vector(c.RelativeLocation,FVector.ZeroVector),Vector(c.RelativeScale,new FVector(1,1,1)));}
 public static void Run(UObject[] objects,string output,string paks,DefaultFileProvider provider,bool bridges=false){
  var exporter=new FoxWatchAssetMeshExporter(NullLogger<FoxWatchAssetMeshExporter>.Instance,Options.Create(new FoxWatchOptions{PakDirectoryPath=paks}));
  var known=new HashSet<string>();using(var j=JsonDocument.Parse(File.ReadAllText(Path.Combine(output,"scene-full.json"))))foreach(var p in j.RootElement.GetProperty("prototypes").EnumerateArray())foreach(var a in p.GetProperty("placements").EnumerateArray())known.Add(a.GetProperty("actor").GetString()??"");using(var j=JsonDocument.Parse(File.ReadAllText(Path.Combine(output,"catalog-full.json"))))foreach(var p in j.RootElement.GetProperty("prototypes").EnumerateArray())foreach(var a in p.GetProperty("placements").EnumerateArray())known.Add(a.GetProperty("name").GetString()??"");
  var changes=ComponentOverrides.Read(objects);
  var prototypes=new List<object>();var errors=new List<string>();var inspected=new List<object>();int id=0;
  foreach(var group in objects.Where(o=>o.ExportType.EndsWith("_C")&&(bridges?o.ExportType.Contains("Bridge",StringComparison.OrdinalIgnoreCase):!known.Contains(o.Name.ToString()))).GroupBy(o=>o.ExportType))try{
   var actor=group.First();var classPath=actor.Class?.GetPathName();if(string.IsNullOrEmpty(classPath))continue;var components=exporter.InspectBlueprintComponentsAsync(classPath.Split('.')[0]+".uasset").GetAwaiter().GetResult();Console.WriteLine($"Inspected {group.Key}: {components.Count} components");inspected.Add(new{type=group.Key,components});var byName=components.GroupBy(c=>c.ComponentName).ToDictionary(g=>g.Key,g=>g.First());
   FTransform Absolute(FoxWatchBlueprintComponentReference c,HashSet<string> seen){var local=Local(c);if(!seen.Add(c.ComponentName))return local;return byName.TryGetValue(c.AttachParentName,out var parent)?local*Absolute(parent,seen):local;}
   var placements=new List<(string actor,float[] matrix)>();foreach(var a in group){var root=a.GetOrDefault<FPackageIndex?>("RootComponent")?.Load<USceneComponent>();if(root!=null)placements.Add((a.Name.ToString(),SceneProbe.Matrix(root.GetAbsoluteTransform())));}
   if(placements.Count==0)continue;
   foreach(var c in components.Where(c=>(bridges?c.MeshType=="skeletal":c.MeshType=="static"||(c.MeshType=="skeletal"&&!group.Key.Contains("Bridge",StringComparison.OrdinalIgnoreCase)))&&!string.IsNullOrEmpty(c.MeshPath)&&c.IsVisible&&!c.IsHiddenInGame&&!Regex.IsMatch(c.MeshPath,"/Measurement/|Engine/|collision|lightbeam",RegexOptions.IgnoreCase)))try{
    var pack=provider.LoadPackage(c.MeshPath);var mesh=pack.GetExports().OfType<UStaticMesh>().FirstOrDefault();var skeletal=pack.GetExports().OfType<USkeletalMesh>().FirstOrDefault();var options=new ExporterOptions{MeshFormat=EMeshFormat.Gltf2,ExportMaterials=false,LodFormat=ELodFormat.FirstLod};var export=skeletal!=null?FastAssets.Exporter(skeletal,options):mesh!=null?FastAssets.Exporter(mesh,options):null;if(export==null)continue;if(!export.TryWriteToDir(new DirectoryInfo(Path.Combine(output,bridges?"bridges":"extra")),out _,out var file))continue;
    var references=ResolveMaterials(provider,c,skeletal!=null?skeletal.Materials.Select(m=>m?.Load<UMaterialInterface>()):mesh!.Materials.Select(m=>m?.Load<UMaterialInterface>()));
    var materials=new List<object>();foreach(var material in references){if(material==null){materials.Add(new{name="material_"+materials.Count,diffuse=(string?)null,masked=false});continue;}var pars=new CMaterialParams();material.GetParams(pars);var nativeParams=new CMaterialParams2();material.GetParams(nativeParams,EMaterialFormat.AllLayers);string? texFile=null;if(pars.Diffuse is UTexture texture){texFile="model-textures/"+texture.Name+".png";FastAssets.Defer(texture,texFile);}materials.Add(new{name=material.Name,source=material.GetPathName().Split((char)46)[0]+".uasset",diffuse=texFile,masked=nativeParams.BlendMode.ToString()=="BLEND_Masked"});}
    // Keep the shared blueprint defaults. Only map-edited actors need a
    // component entry, including unchanged children of a rotated parent.
    var rows=placements.Select(row=>{
     if(changes.TryGetValue(row.actor,out var parts)&&parts.TryGetValue(c.ComponentName,out var componentEdit))
      return (object)new{name=row.actor,row.actor,row.matrix,componentEdit};
     return new{name=row.actor,row.actor,row.matrix};
    }).ToArray();
    prototypes.Add(new{name=group.Key+"/"+c.ComponentName,path=c.MeshPath,category=bridges?"infrastructure":"structures",kind="environment",file=Path.GetRelativePath(output,file).Replace('\\','/'),materials,placements=rows,localMatrix=SceneProbe.Matrix(Absolute(c,[]))});Console.WriteLine($"Extra {group.Key}/{c.ComponentName}: {placements.Count}");id++;
   }catch(Exception e){errors.Add(group.Key+"/"+c.ComponentName+": "+e.Message);}
  }catch(Exception e){errors.Add(group.Key+": "+e.Message);}
  if(!bridges)File.WriteAllText(Path.Combine(output,"blueprint-components.json"),JsonSerializer.Serialize(inspected));File.WriteAllText(Path.Combine(output,bridges?"scene-bridges.json":"scene-extra.json"),JsonSerializer.Serialize(new{prototypes,errors}));Console.WriteLine($"Extra {id} prototypes; {errors.Count} warnings");
 }
}



