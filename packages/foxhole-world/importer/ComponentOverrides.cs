using CUE4Parse.FileProvider;
using CUE4Parse.UE4.Assets.Exports;
using CUE4Parse.UE4.Assets.Exports.Component;
using CUE4Parse.UE4.Objects.UObject;
using System.Text.Json;

public static class ComponentOverrides {
 public record Edit(string? parent,float[]? location,float[]? basis,float[]? scale,bool hidden);
 public static SortedDictionary<string,SortedDictionary<string,Edit>> Read(UObject[] objects){
  var result=new SortedDictionary<string,SortedDictionary<string,Edit>>();
  var actors=objects.Where(o=>o.ExportType.EndsWith("_C")&&o.Properties.Any(p=>p.Name.Text=="RootComponent")).ToDictionary(o=>o.Name.ToString());
  foreach(var group in objects.OfType<USceneComponent>().Where(c=>c.Outer!=null && actors.ContainsKey(c.Outer.Name.ToString())).GroupBy(c=>c.Outer!.Name.ToString())){
   var root=actors[group.Key].GetOrDefault<FPackageIndex?>("RootComponent")?.Load<USceneComponent>();
   if(root==null)continue;
   var parts=new SortedDictionary<string,Edit>();
   bool changed=false;
   foreach(var c in group){
    if(c.Name.ToString()==root.Name.ToString())continue;
    bool Has(string key)=>c.Properties.Any(p=>p.Name.Text==key);
    var parent=c.GetAttachParent();
    if(parent==null||parent.Outer?.Name.ToString()!=group.Key)continue;
    var t=c.GetRelativeTransform();
    var matrix=SceneProbe.Matrix(t);
    var hidden=(Has("bHiddenInGame")&&c.GetOrDefault("bHiddenInGame",false))
       || (Has("bVisible")&&!c.GetOrDefault("bVisible",true))
       || (Has("StaticMesh")&&c.GetOrDefault<FPackageIndex?>("StaticMesh")?.IsNull==true);
    var edit=new Edit(parent.Name.ToString()==root.Name.ToString()?null:parent.Name.ToString(),
     Has("RelativeLocation")?matrix[12..15]:null,
     Has("RelativeRotation")?SceneProbe.Matrix(new CUE4Parse.UE4.Objects.Core.Math.FTransform(t.Rotation,CUE4Parse.UE4.Objects.Core.Math.FVector.ZeroVector,new(1,1,1)))[..12]:null,
     Has("RelativeScale3D")?[t.Scale3D.X,t.Scale3D.Z,t.Scale3D.Y]:null,hidden);
    changed|=edit.location!=null||edit.basis!=null||edit.scale!=null||hidden;
    parts.Add(c.Name.ToString(),edit);
   }
   if(changed)result.Add(group.Key,parts);
  }
  return result;
 }
 public static void Export(DefaultFileProvider provider,string output){
  Directory.CreateDirectory(output);
  foreach(var path in provider.Files.Keys.Where(p=>(p.EndsWith("Hex.umap")||p.EndsWith("/MarbanHollow.umap"))&&p.Contains("/Maps/Master/")||p.EndsWith("/HomeRegionC.umap")||p.EndsWith("/HomeRegionW.umap")).OrderBy(p=>p,StringComparer.Ordinal)){
   var file=Path.Combine(output,Path.GetFileNameWithoutExtension(path)+".json");
   var changes=Read(provider.LoadPackage(path).GetExports().ToArray());
   File.WriteAllText(file,JsonSerializer.Serialize(changes));
   Console.WriteLine($"{file}: {changes.Count} edited actors");
  }
 }
}
