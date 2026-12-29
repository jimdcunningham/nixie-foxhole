using System.Text.Json;
using CUE4Parse.FileProvider;
using CUE4Parse.UE4.Localization;
using CUE4Parse.UE4.Versions;

// Game messages live in CodeStrings. The product catalog's localized names and
// descriptions use separate string references and cannot identify these keys.
if (args.Length is < 2 or > 3 || (args.Length == 3 && args[2] != "--check"))
{
    Console.Error.WriteLine("Usage: PlacementMessages <pak-directory> <placement-messages.json> [--check]");
    return 1;
}
const string source = "War/Content/Localization/Foxhole-CodeStrings/en/Foxhole-CodeStrings.locres";
const string ns = "War";
string[] keys =
[
    "BunkersRequiredForUpgrade3x3",
    "ConnectorConfigurationInvalid",
    "ConnectorRadiusInvalid",
    "ConnectorTooLong",
    "ConnectorTooShort",
    "PlacementIsFloating",
    "PlacementObstructed",
    "PlacementTooCloseToResourceField",
    "StructureUnderLandscape",
    "TooFarFromFoundation",
    "TooFarFromLandscape",
    "TooFarFromResourceField",
    "TooManyNearResourceField",
    "TooSteep",
    "TooSteepLandscapeReticleFormat",
    "TooSteepSnappedReticleFormat",
];

using var provider = new DefaultFileProvider(args[0], SearchOption.TopDirectoryOnly,
    new VersionContainer(EGame.GAME_UE4_24), StringComparer.OrdinalIgnoreCase);
provider.Initialize();
provider.Mount();
if (!provider.Files.TryGetValue(source, out var file) || !file.TryCreateReader(out var archive))
    throw new FileNotFoundException(source);
using var reader = archive;
var resource = new FTextLocalizationResource(reader);
var table = resource.Entries.Single(group => group.Key.Str == ns).Value
    .ToDictionary(item => item.Key.Str, item => item.Value.LocalizedString, StringComparer.Ordinal);
var messages = new SortedDictionary<string, string>(StringComparer.Ordinal);
foreach (var key in keys)
{
    if (!table.TryGetValue(key, out var text) || string.IsNullOrWhiteSpace(text))
        throw new InvalidDataException($"Missing {ns}:{key} in {source}");
    messages.Add(key, text);
}
var json = JsonSerializer.Serialize(new { source, ns, messages }, new JsonSerializerOptions { WriteIndented = true })
    .ReplaceLineEndings("\n") + "\n";
if (args.Length == 3)
{
    if (File.ReadAllText(args[1]).ReplaceLineEndings("\n") != json)
        throw new InvalidDataException("Placement messages have changed. Regenerate and verify the affected diagnostics.");
}
else File.WriteAllText(args[1], json);
Console.WriteLine($"{messages.Count} {ns} messages from {source}");
return 0;
