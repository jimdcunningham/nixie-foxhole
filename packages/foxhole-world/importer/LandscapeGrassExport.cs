using CUE4Parse.UE4.Assets.Exports.Material;
using CUE4Parse.UE4.Assets.Exports.StaticMesh;
using CUE4Parse.UE4.Assets.Exports.Texture;
using CUE4Parse_Conversion;
using CUE4Parse_Conversion.Meshes;
using CUE4Parse_Conversion.Textures;
using CUE4Parse.FileProvider;
using CUE4Parse.UE4.Assets.Exports.Component.Landscape;
using CUE4Parse.UE4.Objects.Core.Math;
using Newtonsoft.Json.Linq;

static class LandscapeGrassExport {
 public static void Run(DefaultFileProvider provider,string region,string output){
  Directory.CreateDirectory(output);
  // Accept canonical map package names as well as short region names.
  // Marban Hollow and the home regions have no Hex suffix.
  var file=provider.Files.Keys.SingleOrDefault(k=>k.EndsWith("/"+region+".umap",StringComparison.OrdinalIgnoreCase))
   ??provider.Files.Keys.Single(k=>k.EndsWith("/"+region+"Hex.umap",StringComparison.OrdinalIgnoreCase));
  Export(provider,provider.LoadPackage(file).GetExports().OfType<ULandscapeComponent>(),output);
 }
 public static void Export(DefaultFileProvider provider,IEnumerable<ULandscapeComponent> components,string output){
  var layers=new Dictionary<string,JToken>();
  var cells=new List<object>();
  foreach(var c in components){
    var transform=c.GetAbsoluteTransform();
    var o=transform.TransformPosition(FVector.ZeroVector);
    var size=c.ComponentSizeQuads+1;
    foreach(var (key,bytes) in c.GrassData?.WeightData??new()){
     if(bytes.Length==0||!bytes.Any(x=>x!=0))continue;
     var type=key.Load();
     if(!layers.ContainsKey(type.Name)){
      var data=JObject.Parse(Newtonsoft.Json.JsonConvert.SerializeObject(type));
      layers[type.Name]=data["Properties"]?["GrassVarieties"]??new JArray();
     }
     if(!layers[type.Name].HasValues)continue;
     if(bytes.Length!=size*size)throw new InvalidDataException("Unexpected grass map size");
     cells.Add(new {x=o.X/100,y=o.Y/100,step=transform.Scale3D.X/100,size,layer=type.Name,weights=bytes});
    }
  }
  var meshes=new Dictionary<string,object>();
  var textures=new Dictionary<string,byte[]>();
  var options=new ExporterOptions{MeshFormat=EMeshFormat.Gltf2,ExportMaterials=false,LodFormat=ELodFormat.AllLods};
  foreach(var path in layers.Values.SelectMany(x=>x).Select(x=>x["GrassMesh"]?["ObjectPath"]?.ToString().Split('.')[0]).OfType<string>().Distinct()){
   var mesh=provider.LoadPackage(path).GetExports().OfType<UStaticMesh>().First();
   var lods=new DirectMesh(mesh,options).MeshLods;
   foreach(var reference in mesh.Materials){
    var mat=reference?.Load<UMaterialInterface>();if(mat==null)continue;
    var pars=new CMaterialParams2();mat.GetParams(pars,EMaterialFormat.FirstLayer);
    if(!pars.Textures.TryGetValue("Albedo",out var albedo)||albedo is not UTexture tex)continue;
    if(!textures.ContainsKey(tex.Name)){
     var bitmap=tex.Decode(512);
     if(bitmap==null)continue;
     textures[tex.Name]=bitmap.FastPng();
    }
    meshes[path]=new {texture=tex.Name,glb=lods[^1].FileData};
    break;
   }
  }
  Console.WriteLine($"Exported {cells.Count} cells, {layers.Count} grass types");
  File.WriteAllText(Path.Combine(output,"grass.json"),Newtonsoft.Json.JsonConvert.SerializeObject(new {layers,cells,meshes,textures}));
 }
}
