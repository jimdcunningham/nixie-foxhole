# Planner placement messages

Run from the Foxhole repository root with the CUE4Parse submodule initialized.

```powershell
dotnet run --project tools/foxwatch/tools/placement-messages -- <path-to-War/Content/Paks> extensions/foxhole-planner/src/placement-messages.json --check
```

Omit `--check` to regenerate after changing the game build or adding a supported key. The tool reads the English `War` namespace directly from `Foxhole-CodeStrings.locres` and fails on missing or empty entries. These game UI strings are independent of the localized catalog product names. The initial extraction used Steam build 27386789.

The mapping from conditions to keys uses the 2026-12-08 and 2026-12-28 in-game placement tests. Both `ObstructedByOther` and `PlacementObstructed` read “Area obstructed”. Planner uses `PlacementObstructed` for generic blocked footprints. The native priority between simultaneous failures is unknown, so Planner chooses one reason in a stable order. The numeric slope line displays the angle measured by the current check. Connector slope uses the world-space endpoint chord as an approximation.
