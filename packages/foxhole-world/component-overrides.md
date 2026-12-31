# Map component overrides

Fresh ExtraProbe imports keep sparse map edits on the affected blueprint placements. Compact publication bakes those edits into actor-relative matrices. A previously published map can be regenerated from its matching game build without re-exporting textures and models.

1. Run the FoxWatch world importer with `<paks> component-overrides <scan-folder>`. Use an empty scan directory.
2. Run `node regenerate-component-overrides.mjs <original-assets/world> <scan-folder> <overlay>`. Start with the original, unpatched compact assets. Match the installed game build to those assets because actor names can change across builds.
3. Review `changes.json` outside the served asset directory. Copy the generated content directory and index over a separate staging copy of the original world. Retain all unchanged content and shared models.
4. Check the staged assets with `buildAssetPublicationInventory({assetsRoot, worldOnly:true})` before catalog packing. Do not deploy the index without the assets it references.
5. If you will export from the older prepared input again, copy the overlay's `component-overrides/` directory alongside its `viewer/` and `blobs/` directories. Keep the scans out of the served assets. Compact export uses a scan only when the original prepared world blob matches exactly and the placements have no embedded edits. A new source blob requires a fresh import or a matching scan.

## Local 1.12 hotfix audit

All 55 regions changed. 6,435 component placements moved, including 2,620 stone-wall parts in 39 regions and 226 stone-wall parts in King's Cage. 233 component placements were explicitly hidden or cleared. A missing parent prevented resolution of 18 explicit edits across industrial rubble, garrison barns and a home-region harvester. These retain their defaults. No stone-wall edits encountered missing parents.

At H8k8 check the bend on CoverFullStoneWall2ad2_6, particularly StaticMesh7 and StaticMesh9. The separate crossing near map X -685 and Z -13 involves multiple actors with unchanged component defaults. Keep the two cases distinct when reviewing the map.
