# Planner gameplay data audit

Scope covers the placement, rendering, rail and coverage paths reviewed for the King's Cage hotfix. This is a source audit. A missing field in the current extractor does not establish that the game never supplies it.

| Priority | Planner source under extensions/foxhole-planner/src | Finding and next verification |
| --- | --- | --- |
| Immediate | surface-placement.ts | The six-ID allowlist, three-tier pattern and fixed depth duplicated incomplete extraction. Check native weapon families, provider capability and the component transform through the catalog. Exercise both placement and moving an existing weapon. |
| High | structure-placement.ts | Eight procedural support factors are keyed by asset ID, including an inherited default. Extract ProceduralUseVolumeFactor and the flag selecting that behavior alongside UseAreaBox. Check default inheritance and a non-default factor before replacing the table. |
| High | maintenance-supply.ts, scene-v2-structure-range-overlays.ts | Base radii are wiki planning values keyed by ID. World icons use numeric mappings. Flak substitutes 200 m for two codenames. Inspect upgrade effects, native weapon modes and projectile lifetime separately from direct fire. Preserve planning estimates explicitly where server logic is absent. |
| High | rail-vehicle-snapping.ts | Rail eligibility uses wheelbase and couplers, but gauge uses a smalltrain prefix and a crane exception. Mass uses ID cases. Trace track classes and physics bodies before relying on these values for simulation. |
| Medium | modification-spline.ts, structure-floor-mask.ts | Wire anchors are measured constants shared across tiers. Floor masks and modification slots depend on specific family names. Check component endpoints and hole geometry per model, including rotations. |
| Medium | connector-behavior.ts, surface-placement.ts | Road, rail, trench, wall and foundation detection uses name patterns alongside metadata. Compare socket categories, connector configs and foundation surfaces before removing compatibility rules. |
| Medium | night-ranges.ts, powerline-clearance.ts | Keep nighttime estimates and default clearance distinct from measured, authored ranges. Check spotlight data and clearance volumes for each family. |

Preserve legacy import aliases, visual sorting policy in height-categories.ts, UI capture thresholds and performance limits. Those serve editor behavior or compatibility. They do not establish game eligibility.

For each migration, compare the complete generated population against the previous behavior, inspect additions and removals, and cover unknown IDs and nonmatching siblings. Verify the pinned catalog used by the browser. Record any remaining fallbacks and when to retire them.

## Emplacement cross-check

A separate CUE4Parse scan of default objects under War/Content/Blueprints/Structures found 12 with EmplacedTrackingModifier. Six derive directly from EmplacedWeapon or EmplacedWeaponWithShieldedSeat. Six derive from EmplacedArtillery, including both Flak guns. Three providers set bSupportsEmplacedStructures and reference an EmplacementLocation component. The modifier is corroborating evidence, not an explicit permission flag. Recheck the two populations independently when updating the game.

From the private repository root, run FoxWatchService generate-manifest --strict --pak-path <Paks> --output .tmp/emplacements.json, then node tools/foxwatch/catalog/emplacement-metadata.mjs .tmp/emplacements.json to refresh the old catalog supplement. New catalogs carry these fields directly. Remove the supplement and its decoder when replacing the legacy pin.
