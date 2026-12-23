using CUE4Parse.FileProvider;
using CUE4Parse.UE4.Assets.Exports;
using CUE4Parse.UE4.Objects.Core.Math;
using CUE4Parse.UE4.Objects.UObject;
using System.Text.Json;

// Run emplacement-wire <tools/foxwatch/scripts/emplacement-wire-targets.json> after game updates.
public static class EmplacementWireProbe {
 public static void Run(DefaultFileProvider provider,string output){
  var targets=new SortedDictionary<string,object>();
  foreach(var a in provider.LoadPackage("War/Content/Blueprints/Structures/Trenches/BPTrenchEmpCommonMods.uasset").GetExports()){
   if(!a.GetOrDefault("bOverrideSplineTarget",false))continue;
   var pos=a.GetOrDefault<FVector>("RelativeLocation");
   var rot=a.GetOrDefault<FRotator>("RelativeRotation");
   var target=a.GetOrDefault<FName>("SplineTargetComponentNameOverride").ToString();
   targets.Add(a.Name.ToString().Replace("_GEN_VARIABLE",""),new{x=pos.X,z=pos.Y,yaw=rot.Yaw,target});
  }
  if(targets.Count!=8)throw new InvalidDataException("Expected eight emplacement spline targets");
  File.WriteAllText(output,JsonSerializer.Serialize(targets,new JsonSerializerOptions{WriteIndented=true})+"\n");
 }
}
