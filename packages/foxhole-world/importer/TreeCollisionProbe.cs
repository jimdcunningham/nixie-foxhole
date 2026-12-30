using CUE4Parse.FileProvider;
using CUE4Parse.UE4.Assets;
using CUE4Parse.UE4.Assets.Exports;
using CUE4Parse.UE4.Assets.Exports.Component.StaticMesh;
using CUE4Parse.UE4.Assets.Objects;
using CUE4Parse.UE4.Objects.Core.Math;
using CUE4Parse.UE4.Objects.PhysicsEngine;
using CUE4Parse.UE4.Objects.UObject;
using System.Text.Json;
using System.Text.RegularExpressions;

public static class TreeCollisionProbe {
 // The runtime lookup is per mesh. Extend coverage only where every observed
 // placement uses FoliageBlocking. Mixed profiles need per-component metadata.
 static HashSet<string> BlockingFoliage(DefaultFileProvider provider) {
  var blocking = new HashSet<string>();
  var other = new HashSet<string>();
  foreach (var path in provider.Files.Keys.Where(p =>
      Regex.IsMatch(p, @"^War/Content/Maps/(Master/[^/]+|HomeRegion[CW])\.umap$"))) {
   var map = (Package)provider.LoadPackage(path);
   for (int i = 0; i < map.ExportMap.Length; i++) {
    if (!map.ExportMap[i].ClassIndex.Name.Contains("StaticMeshComponent")) continue;
    if (map.ExportsLazy[i].Value is not UStaticMeshComponent component || !SceneProbe.HasPlacements(component)) continue;
    var mesh = component.GetStaticMesh().ResolvedObject?.GetPathName().Split('.')[0];
    if (mesh == null || !mesh.Contains("/Environment/Foliage/")) continue;
    var body = component.GetOrDefault<FStructFallback>("BodyInstance");
    var profile = body?.GetOrDefault<FName>("CollisionProfileName").Text;
    (profile == "FoliageBlocking" ? blocking : other).Add(mesh);
   }
  }
  blocking.ExceptWith(other);
  if (blocking.Count == 0) throw new InvalidDataException("No native blocking foliage found in map exports.");
  return blocking;
 }

 static float[] Point(FVector v) => [v.X, v.Y, v.Z];

 // Run tree-collision <raw.json>, then node authoring/tree-collision.mjs <raw.json>.
 // Local Unreal XYZ in centimetres. Preserve the native capsule axis and both
 // hemisphere centres. FKConvexElem has a local transform even on some stumps.
 public static void Run(DefaultFileProvider provider, string output) {
  var blocking = BlockingFoliage(provider);
  var trees = new SortedDictionary<string,List<object>>(StringComparer.Ordinal);
  foreach (var path in provider.Files.Keys.Where(p => p.Contains("/Environment/Foliage/") && p.EndsWith(".uasset"))) {
   var key = path[..^7];
   var mesh = Path.GetFileNameWithoutExtension(path);
   // Keep the existing tree-layer inventory, including damaged asset variants.
   // Additional collision profiles must not change the vegetation layer.
   var vegetation = mesh.Contains("Bush", StringComparison.OrdinalIgnoreCase)
       || !Regex.IsMatch(mesh, "Tree|Birch|Pine|^Fir|Stump|Willow");
   if (vegetation && !blocking.Contains(key)) continue;
   var shapes = new List<object>();
   foreach (var body in provider.LoadPackage(path).GetExports().OfType<UBodySetup>()) {
    if (body.AggGeom is not { } geom) continue;
    foreach (var capsule in geom.SphylElems) {
     var half = new FQuat(capsule.Rotation).RotateVector(new FVector(0, 0, capsule.Length / 2));
     shapes.Add(new { type = "capsule", a = Point(capsule.Center - half),
         b = Point(capsule.Center + half), radius = capsule.Radius, vegetation });
    }
    foreach (var convex in geom.ConvexElems) {
     var vertices = convex.VertexData.Select(v => Point(convex.Transform.TransformPosition(v))).ToArray();
     shapes.Add(new { type = "convex", vertices, vegetation });
    }
   }
   if (shapes.Count > 0) trees.Add(key, shapes);
  }
  File.WriteAllText(output, JsonSerializer.Serialize(trees) + "\n");
 }
}
