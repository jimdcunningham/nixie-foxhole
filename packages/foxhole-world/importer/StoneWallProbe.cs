using CUE4Parse.UE4.Assets.Exports;
using CUE4Parse.UE4.Assets.Exports.Component;
using System.Text.Json;

// Export sparse edits to existing blueprint parts, without rebuilding the region.
public static class StoneWallProbe {
 public static void Run(UObject[] objects,string output){
  var changes=new SortedDictionary<string,SortedDictionary<string,object>>();
  foreach(var group in objects.OfType<USceneComponent>()
   .Where(c=>c.Outer?.Name.ToString().Contains("StoneWall")==true && c.GetAttachParent()!=null)
   .GroupBy(c=>c.Outer!.Name.ToString())){
   bool Has(USceneComponent c,string name)=>c.Properties.Any(p=>p.Name.ToString()==name);
   if(!group.Any(c=>Has(c,"RelativeLocation")||Has(c,"RelativeRotation")))continue;
   var nodes=new SortedDictionary<string,object>();
   foreach(var c in group){
    var matrix=SceneProbe.Matrix(c.GetRelativeTransform());
    nodes[c.Name.ToString()]=new {
     parent=c.GetAttachParent()!.Name.ToString(),
     location=Has(c,"RelativeLocation")?matrix[12..15]:null,
     basis=Has(c,"RelativeRotation")?matrix[..12]:null
    };
   }
   changes[group.Key]=nodes;
  }
  File.WriteAllText(output,JsonSerializer.Serialize(changes,new JsonSerializerOptions{WriteIndented=true}));
 }
}
