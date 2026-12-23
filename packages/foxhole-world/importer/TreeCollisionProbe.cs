using CUE4Parse.FileProvider;
using CUE4Parse.UE4.Assets.Exports;
using CUE4Parse.UE4.Assets.Objects;
using Newtonsoft.Json.Linq;
using System.Text.Json;

public static class TreeCollisionProbe {
 // Local XY in centimetres. Project trunk capsules and approximate stump hulls by inscribed circles.
 public static void Run(DefaultFileProvider provider,string output){
  var trees=new SortedDictionary<string,List<double[]>>();
  foreach(var path in provider.Files.Keys.Where(p=>p.Contains("/Environment/Foliage/")&&p.EndsWith(".uasset"))){
   var mesh=Path.GetFileNameWithoutExtension(path);
   if(mesh.Contains("Bush",StringComparison.OrdinalIgnoreCase)||!System.Text.RegularExpressions.Regex.IsMatch(mesh,"Tree|Birch|Pine|^Fir|Stump|Willow"))continue;
   var shapes=new List<double[]>();
   foreach(var body in provider.LoadPackage(path).GetExports().Where(a=>a.ExportType=="BodySetup")){
    var raw=body.GetOrDefault<FStructFallback>("AggGeom");
    if(raw==null)continue;
    var geom=JObject.Parse(Newtonsoft.Json.JsonConvert.SerializeObject(raw));
    foreach(var capsule in geom["SphylElems"]??new JArray()){
     var c=capsule["Center"]!;
     shapes.Add(new[]{(double)c["X"]!,(double)c["Y"]!,(double)capsule["Radius"]!});
    }
    foreach(var convex in geom["ConvexElems"]??new JArray()){
     var box=convex["ElemBox"]!;
     var lo=box["Min"]!;var hi=box["Max"]!;
     if((double)lo["Z"]!>10||(double)hi["Z"]!<0)continue;
     double mid(string axis)=>((double)lo[axis]!+(double)hi[axis]!)/2;
     shapes.Add(new[]{mid("X"),mid("Y"),Math.Min((double)hi["X"]!-mid("X"),(double)hi["Y"]!-mid("Y"))});
    }
   }
   if(shapes.Count>0)trees.Add(path[..^7],shapes);
  }
  File.WriteAllText(output,JsonSerializer.Serialize(trees,new JsonSerializerOptions{WriteIndented=true})+"\n");
 }
}
