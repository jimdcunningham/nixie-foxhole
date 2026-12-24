# FoxWatch asset output specification

This document is the **authoritative specification** for what FoxWatch produces: intermediate workspace layout, published file paths, image roles, formats, and manifest URL rules. Implementation should converge on this spec; when code and this doc disagree, treat the doc as the intended design unless an issue explicitly tracks a deliberate exception.

Operator setup and CLI workflows live in `tools/foxwatch/README.md`. Blender scene import details live in `tools/foxwatch/blender/README.md`.

## Pipeline stages

```
Foxhole paks
    │
    ▼
┌─────────────────────────────────────────────────────────────┐
│ 1. Extract (C# / FoxWatchService)                           │
│    manifest, meshes, blueprint UI icons, render scene JSON  │
└─────────────────────────────────────────────────────────────┘
    │
    ▼
┌─────────────────────────────────────────────────────────────┐
│ 2. Render (Blender)                                         │
│    top-down textures, angled preview masters, pencil default│
└─────────────────────────────────────────────────────────────┘
    │
    ▼
┌─────────────────────────────────────────────────────────────┐
│ 3. Publish (Node: publish-manifest, publish-structure-icons)│
│    encode WebP, subtype overlays, manifest URLs, pruning    │
└─────────────────────────────────────────────────────────────┘
    │
    ▼
packages/extensions/foxhole/public/foxhole/assets/
```

| Stage | Owns |
| --- | --- |
| Extract | Structured data, mesh paths, blueprint default icon **sources**, render scene bundles |
| Blender | **Pixels** for board textures and angled previews; pencil default when no blueprint icon exists |
| Publish | **Final** WebP deliverables, subtype composition, manifest paths, dedup aliases, pruning |

Subtype overlays are applied **only in publish**, never in Blender. That keeps lossless masters clean and lets preview stay unbadged while default/rendered icons carry subtype badges. Publish applies overlays both when co-locating blueprint/default icons (`publish-structure-icons`) and when deriving WebP icons from Blender PNG masters during raw sync (`preview.png` → `icon.rendered`, pencil `icon.default.png` → `icon.default`).

Top-down structure/vehicle projections may include an optional `contactShadow` in the adjacent `*.texture.json`. It references a sibling `*.shadow.webp` with its own padded frame and root projection; the main surface footprint remains unchanged. See [the readability profile](./blender/readability-profile.md) for the contract and review workflow.

## Intermediate workspace (`tools/foxwatch/tmp/`)

These paths are **not** served to the planner. They are inputs to publish.

| Path | Contents |
| --- | --- |
| `foxwatch-manifest.v1.json` | Raw generated manifest (pre-publish) |
| `modification-render-index.v1.json` | Canonical `renderId` index for modification variants |
| `renders/` | Per-asset render scene bundles (`scene.json`, `output.json`, index) |
| `assets/` | Extracted mesh / material packages used as Blender import inputs |
| `rendered-assets/` | Blender image outputs (`types/…`, `shared/…`) synced by publish |
| `foxhole-icons/` | Extracted blueprint UI icons (PNG/WebP sources) from `extract-ui-assets` |

For deep refreshes, `assets/` and `foxhole-icons/` are stable active views into the
verified PAK-addressed decoded bundle under
`tmp/decoded-asset-bundles/v1/<pak-fingerprint>/`. The bundle stores no copied
`.uasset`, `.uexp`, or `.ubulk` files. Its reusable sections are:

| Bundle path | Contents |
| --- | --- |
| `packages/War/Content/...json` | Generic decoded Unreal package exports |
| `inspections/foxwatch-package-inspections.v1.json` | Canonical package index plus decoded blueprint, modification, mesh-bound, and animation-pose lookups used by scene generation |
| `assets/War/Content/...glb` | Canonical mesh geometry and hierarchy |
| `assets/War/Content/...json` | Canonical material metadata and texture references |
| `assets/War/Content/...png` | Lossless decoded material textures |
| `icons/War/Content/Textures/UI/...png` | Lossless decoded UI icon sources |
| `icons/icon-source-index.v1.json` | Published icon-key lookup into canonical Unreal paths |

The original Unreal virtual path is preserved below each section. Published
Foxhole Planner paths remain unchanged and are still owned by the publish stage.
The bundle is activated only after its PAK identity and extraction provenance are
rechecked; the stable active views are then switched together.

### Per-structure render bundle (`tmp/renders/<structureId>/`)

Each renderable asset has a bundle folder containing:

| File | Purpose |
| --- | --- |
| `scene.json` | Living structure scene graph for Blender |
| `destroyed.scene.json` | Destroyed variant scene (when applicable) |
| `modifications/<variantId>.scene.json` | Host-local modification variant scene |
| `modifications/<variantId>/components/<layerId>.scene.json` | Host-local component-layer scene (splines, pipe spans, etc.) |
| `components/<layerId>.scene.json` | Structure component layer (when used) |

Blueprint default icon sources for the asset (when extracted) travel with the mesh/material export and are referenced from manifest `iconUrl` / slot variant icons until publish co-locates them.

A meshless `BuildSocketComponent` named `PowerSocket` is retained as a transform
parent even when its local `bVisible` flag is false. That flag hides the socket
helper, not an independently visible `PowerLineConnector` child. The connector
keeps its source mesh and socket-relative transform. Explicitly hidden connector
meshes, hidden-in-game sockets, and ordinary hidden mesh subtrees remain excluded.
Run the focused regression with `dotnet run --project tools/foxwatch/tools/power-connector-tests`;
optionally pass the active decoded inspection snapshot after `--` to check the
seven affected facility Blueprints and the vehicle factory/crane controls.
Resource-field node populations are texture-only scene content. Their base `scene.json`
renders the top-down board texture, while `preview.scene.json` excludes the generated
nodes so preview framing and the derived rendered icon remain focused on the center island.

Authored reference roads use connector component layers instead of stretching their
standalone board texture. Road `span` component scenes rotate 90 degrees to align their
repeating texture with the runtime spline UV axis without changing their previews. They are
published without endpoint caps; the standalone Great March endpoint mesh is excluded because
its alignment and material do not match the repeating road span.

Provisional Road's planner span deliberately omits native end caps. It
exports the original body XYZ vertices and UV0 into the span sidecar's
`nativeSurface` metadata (published as `ns`). A separate opaque UV material tile
uses PlayerBuildRoad's existing albedo/normal bindings. The body deforms once
from endpoint to endpoint; only the material repeats, at the native typed
`SplineMaterialScaling` density. No cap insets, constant-width rectification,
silhouette stitching or RGB seam paint is applied.

The native body includes a wide skirt below the terrain. The top-down renderer
intersects the original triangles with a flat ground plane at zero, using the
authored mesh offset (5cm for this road). It retains UV interpolation at the
cut and keeps the original vertices in metadata. Additional bend tessellation
stays inside the public mesh vertex/index budgets without changing UV density.
Variable terrain, native shader weather/depth effects and randomized decals
remain separate fidelity work. The selected path, socket locations and saved
scene geometry are never rewritten by the surface renderer. Native cap meshes
remain available in the original game data and isolated catalog reference;
they are not instantiated along planner roads.

Authored item overrides may set `renderRotationDegrees: [x, y, z]` in
`tools/foxwatch/asset-overrides/<id>/manifest.json`. The generator wraps the complete
scene in that Euler rotation before every render mode, so preview, rendered icon, and
top-down texture remain consistent. Keep this visual-only override limited to items;
interactive structures also require their sockets, ranges, hit areas, and other local
metadata to be transformed.

Authored structure overrides may set `renderExcludedMeshIds: ["mesh-id"]` to remove
every scene node referencing those extracted mesh IDs before any render mode runs.
Unused mesh assets are pruned from the resulting render bundle. Use this for decorative
or environmental geometry that should never appear in the board texture, preview, or
generated icons.

### Blender image output (`tmp/rendered-assets/types/...`)

Blender writes **intermediate** images here before publish transforms them.

| Output | Format | Notes |
| --- | --- | --- |
| `<id>.texture.webp` | Lossy WebP | Final top-down board image; publish may sync as-is |
| `<id>.preview.png` | PNG | Lossless angled master at 512×512; publish converts to lossy WebP |
| `<id>.icon.default.png` | PNG | Pencil fallback when no blueprint default exists; only when `generateDefaultIcon` or equivalent applies |
| `destroyed.*` | Same pattern | Prefixed with `destroyed.` where applicable |

Blender does **not** emit `icon.rendered` in the target design. Publish derives rendered icons from the preview master.

Blender does **not** run the `icon` render mode in the target design (preview PNG replaces a separate icon pass).

Raw Blender PNG/WebP masters stay unbadged. When publish converts masters into co-located icon WebPs (`icon.rendered` from preview PNG, pencil `icon.default` from PNG), it applies subtype overlays in that same sharp write.

## Published output root

```
packages/extensions/foxhole/public/foxhole/assets/
├── manifest.v1.json
├── planner-compat.json
├── localizations/
│   └── <locale>.json
├── icons/                          # Global shared icon pool (see below)
├── maps/
├── ui/
├── shared/
│   ├── modifications/
│   │   └── <renderId>/
│   │       ├── <renderId>.texture.webp
│   │       ├── <renderId>.preview.webp
│   │       ├── <renderId>.icon.default.webp
│   │       └── <renderId>.icon.rendered.webp
│   └── packaging/
│       └── <shippableType>/
│           └── ...
└── types/
    ├── structures/
    ├── items/
    └── vehicles/
        └── <codename>/
            ├── <codename>.texture.webp
            ├── <codename>.texture.json          # sprite anchor sidecar
            ├── <codename>.preview.webp
            ├── <codename>.icon.default.webp
            ├── <codename>.icon.rendered.webp
            ├── <codename>.destroyed.texture.webp
            ├── <codename>.destroyed.preview.webp
            ├── <codename>.destroyed.icon.default.webp
            ├── <codename>.destroyed.icon.rendered.webp
            ├── components/
            │   └── <layerId>/
            │       └── <layerId>.texture.webp
            └── modifications/
                └── <variantId>/
                    ├── <variantId>.texture.webp
                    ├── <variantId>.preview.webp
                    ├── <variantId>.icon.default.webp
                    ├── <variantId>.icon.rendered.webp
                    └── components/
                        └── <layerId>/
                            └── <layerId>.texture.webp
```

`<codename>` and host-local `<variantId>` are lowercase normalized identifiers. Shared modification folders under `shared/modifications/` still use `<renderId>` (`variantId` + content hash).

Color variants (when present) use a hex suffix: `<codename>.texture.<rrggbb>.webp`, `<codename>.preview.<rrggbb>.webp`, etc.

Faction material variants use a faction suffix: `<codename>.texture.c.webp` and `<codename>.texture.w.webp`. Raw previews use the same `c` / `w` suffix; publish keeps the Colonial preview as the canonical asset preview while both board textures remain available through `variants.c` and `variants.w`.

Packaged variants use a `packaged.` infix: `<codename>.packaged.texture.webp`, etc.

Dedicated packaged meshes inherit the intact blueprint's coherent planar body frame
before rendering. This retains the asset's canonical heading when the planner swaps
between intact and packaged visuals, while leaving the placed node's rotation unchanged.
The packaged projection and contact shadow are regenerated from that oriented scene.
Assets without a dedicated packaged mesh continue to use their intact board texture.

Shared pallets keep their canonical vehicle/structure heading defaults and authored
`packaged.palletOffset` overrides. Pallet offsets remain local to the placed asset;
changing the packaged body frame does not rewrite an authored pallet offset. Ambiguous,
non-planar, or unsupported body frames produce a scoped warning and retain the standalone
mesh orientation for further review.

## Image roles

| Role | Filename suffix | Typical size | WebP encoding | Subtype overlay |
| --- | --- | --- | --- | --- |
| Board texture | `.texture.webp` | Variable (64 px/m top-down) | Lossy | No |
| Inspector preview | `.preview.webp` | 512×512 | Lossy (`quality: 90`, `alphaQuality: 100`) | No |
| Default icon | `.icon.default.webp` | ≤256×256 | **Lossless** | **Yes** (when applicable) |
| Rendered icon | `.icon.rendered.webp` | ≤256×256 | Lossy (`quality: 90`) | **Yes** (when applicable) |

### Default icon sources (priority)

1. **Blueprint extraction** — UI icon from game assets (`extract-ui-assets` → `tmp/foxhole-icons/`).
2. **Blender pencil** — Freestyle lineart fallback when no blueprint icon exists and the asset is configured to generate one (`generateDefaultIcon`).

If dense crease linework makes the pencil result nearly transparent, Blender uses the
rendered alpha silhouette so the default icon remains legible.

Publish always materializes a co-located `<codename>.icon.default.webp` (or modification equivalent). The manifest `icons.default` URL points at that file.

### Rendered icon derivation

When a preview master exists:

```
preview.png (lossless, 512)
    → compose subtype at full resolution (if applicable)
    → downscale to ≤256
    → encode lossy WebP → icon.rendered.webp
```

When no preview exists, the manifest references the **same URL** as `icons.default` for `icons.rendered` / `previewIconUrl`. **Do not copy the file** — URL alias only.

### Destroyed visuals

Structures with a trustworthy `destroyed.scene.json` get a parallel `destroyed.*` file set under the same codename folder.

Destroyed default and rendered icons **always** receive the wrecked subtype overlay at publish unless an explicit `subTypeIconUrl` overrides it.

## `/icons/` vs co-located assets

### `icons/` — global shared pool

Path: `/foxhole/assets/icons/<iconKey>.webp`

**Purpose:** Icons referenced by **many** manifest entries by game icon name, not owned by a single structure folder.

| Belongs in `icons/` | Does not belong in `icons/` |
| --- | --- |
| Extracted blueprint item/material icons used as publish **inputs** | Structure `texture`, `preview`, `icon.rendered` |
| Subtype badge sources (`subtypewreckedicon`, `subtypemetal`, …) | Co-located `types/.../<codename>.icon.default.webp` |
| Category icons | Modification renders under `types/.../modifications/` |
| Legacy `iconUrl` keys that truly are global game icons | Duplicates of co-located structure defaults |

Publish syncs **only** icon keys still referenced by the manifest under `/foxhole/assets/icons/`. When a structure’s `icons.default` is co-located, the manifest must point at the co-located path, not `/icons/<codename>`.

### Co-located — per-asset canonical paths

Path: `/foxhole/assets/types/<structures|items|vehicles>/<codename>/...`

Every structure (and host-local modification `variantId` folder) owns its published visuals here. This is what the planner loads for board placement and inspectors.

## Modifications

### Slots, `dataClassPath`, and `variantId`

- Each **modification slot** on a blueprint is a `ModificationSlotComponent` with a **`name`**, transform, and **`dataClassPath`** pointing at a modification **catalog** asset (lists barbed wire, bunk bed, insulation, etc.).
- A **`variantId`** (e.g. `bunkbed`, `insulation`, `barbedwire`) is an entry inside that catalog.
- **Directional trench/fort slots** (front, back, left, right) often have **different** `dataClassPath` values even when the template actor is identical; direction is `slot.name` + transform, not a different prop.
- **Facility pipe hosts** also have **different** `dataClassPath` values while often sharing the same insulation template actor; host-specific pixels are separated by scene fingerprint, not by hashing `dataClassPath`.

### Modification render identity (`renderId`)

Cross-host identity and shared file naming use a stable **`renderId`**, not bare `variantId`:

```
identity = variantId | templatePath
renderId = {variantId}-{sha256(identity)[0:12]}
```

| Input | Role |
| --- | --- |
| `variantId` | Human-stable mod name (`bunkbed`, `insulation`) |
| `templatePath` | Visual discriminator: `templateActorPath` → else `templateMeshPath` → else `previewMeshPath` |

**Not in the hash:** `dataClassPath`, `slotName`, `previewDirection`, structure id. Directional fort/trench slots share the same prop; pipe hosts that share a template actor keep one `renderId` even when their catalogs differ.

### Scene-fingerprint routing (shared vs host storage)

`renderId` answers “what mod is this?” Storage answers “can these Blender pixels be reused?”

1. Build a per-consumer modification scene for each `(structureId, slotName, variantId)`.
2. Group consumers by `renderId`.
3. Hash each scene (`CreateStandaloneModificationSceneFingerprint`: meshes, materials, node tree, render settings).
4. Before fingerprinting a non-upgrade global mod (e.g. `FortCommonMods`, `TrenchCommonMods`, `TrenchIntCommonMods`), detach its authored `upgrade:<variant>:root` subtree from the host structure and slot ancestors. Host wall/slot position/yaw must never enter the standalone scene.
5. Non-upgrade multi-host groups with one canonical fingerprint → one Blender output under `shared/modifications/<renderId>/`. The shared scene document’s `structure.id` is rewritten to `mods` (not the representative host).
6. Upgrade variants (`isUpgrade`) are never shared, even when fingerprints match. They stay under `types/structures/<host>/modifications/<variantId>/` (facility upgrades, pipe insulation, etc.).
7. Single-host non-upgrades stay host-local, even when used by several slots on that host. During a scoped refresh, an existing `storage: shared` entry is preserved only when its retained index consumers include at least two distinct host structures.
8. Destroyed/breached structures never expose modification slots and never count as modification consumers.

Host-local paths deliberately omit the render hash: `types/structures/<host>/modifications/<variantId>/`. Generation and publish fail if one `(host, variantId)` resolves to multiple `renderId` values, because that would make the host-local path ambiguous. Shared paths retain `renderId`.

An explicitly authored native spline endpoint is a slot context, not a new global modification identity. Owned slots retain a source-only `authoredSplineTarget` with the exact native slot/target component identities and the target in slot-local centimeters. The extractor resolves this from the existing full native component transforms, clones the cached template, and changes only that clone's connector endpoint. Sandbags then use the existing rigid interval mesh placement (30cm start/end offsets and 90cm spacing); no bitmap stretch or native mesh scaling is introduced.

These context scenes stay host-local at `modifications/<variantId>--slot-<lowercaseNativeSlotName>.scene.json`, and publish under the matching host-local folder. Slot lookup prefers this exact context before the ordinary variant/shared fallback. `renderId = hash(variantId | templatePath)` and the existing shared sample remain unchanged; neither sharing by global identity nor another slot may overwrite a contextual output. The final manifest uses the existing per-slot variant sprite fields, so this adds no planner state or runtime geometry contract.

The catalog bake represents the explicit authored target. Native Sandbags `Random` mesh selection/jitter and the runtime precedence of `MaxTargetDistance=330cm` versus a longer explicit slot target are not established by this static representation.


Fingerprint validates the detached global visual. It is **not** the public identity. Fingerprint divergence after detachment means the global assets genuinely differ.

Publish treats a render-scene entry as shared **only** when `structureId === "mods"`. Host-local modification scenes still list consumers; consumers alone must not mark them shared, or host-local Blender outputs are skipped during sync.

Offline check (no Blender/publish): `node ./tools/foxwatch/scripts/audit-modification-storage.mjs` against `tmp/renders`.

### Modification manifest rules

- Slot `variants` in `manifest.v1.json` reference URLs for texture, preview, and icons.
- When a visual is identical to another URL already in the manifest (shared mod, or fallback to default), emit the **same URL string** — never duplicate bytes on disk.
- Upgrade variants never receive `sharedModificationId` and never contribute entries to `shared.modifications`.
- `sharedModificationId` is **not** a published manifest field in the target design; `renderId` is a **file-path** concept, not a manifest hydration indirection.
- Publish sets `sharedModificationId` on slot variants **only** when the modification render index marks that consumer as fingerprint-shared (`storage: shared` or multi-host dedup). Same `renderId` with differing host fingerprints (pipe insulation, etc.) stays co-located under `types/structures/<host>/modifications/<variantId>/` and does **not** enter `shared.modifications`.

## Manifest URL rules (no duplicate files)

Publish writes a file **only when the bytes are unique**. Logical roles that share identical pixels use the same URL:

| Condition | `icons.rendered` / `previewIconUrl` |
| --- | --- |
| Preview master exists | Co-located `<codename>.icon.rendered.webp` (derived) |
| No preview | Same URL as `icons.default` |
| Mod uses shared deduped render | URL under `shared/modifications/<renderId>/...` |
| Mod matches host default | URL alias to existing icon (no copy into `modifications/` folder) |

The manifest is authoritative. The planner should not need runtime guesswork to find fallback paths.

### Published manifest icon fields (structures)

| Field | Meaning |
| --- | --- |
| `icons.default` | Blueprint or pencil default (lossless WebP, subtype applied) |
| `icons.rendered` | Angled thumbnail for UI lists (derived from preview, or alias of default) |
| `previewUrl` | Larger angled inspector image (lossy WebP, no subtype) |
| `previewIsIconFallback` | `true` only when `previewUrl` was published by falling back to the default icon; inspector UIs should inset it without loading the image first |
| `previewIconUrl` | Legacy alias; prefer `icons.rendered` |
| `variants.default.textureUrl` | Board placement texture |
| `sprite.*` | Anchor metadata; `sprite.source` typically matches texture URL |

### Emplacement pad fields (structures)

Emplacement snap is **not** a build socket. Extract publishes:

| Field | Side | Meaning |
| --- | --- | --- |
| `supportsEmplacedStructures` | Host (trench emp) | `bSupportsEmplacedStructures` |
| `emplacementLocation` | Host | Local `{ x, y, z }` from `EmplacementLocation` BoxComponent |
| `isEmplacedWeapon` | Guest | Blueprint parent is native `EmplacedWeapon` |

Do not invent `buildSockets` for these. Planner snaps guest origin to host pad XY only.

### Bunker integrity and breach-face fields (build sockets)

`buildSockets[].integrityBonus` reflects the blueprint component's `bContributeToIslandIntegrityBonus` opt-out. Extract publishes `false` when the game explicitly excludes a socket, including internal corner sockets. Eligible directional fort sockets otherwise represent structural-integrity edges even when that side has no compatible connection or breachable wall, such as a ramp entrance or the closed side of a fire-suppression room.

`buildSockets[].breachFace` is the authoritative visual breach-wall signal. Extract sets it to `true` only when the socket maps to physical wall geometry in the owning blueprint (including directional wall modification slots and angled corner walls). Connection-only sockets and open or non-breachable edges remain unmarked.

The planner may still use every compatible build socket for snapping and bunker-network connectivity. Breach indicators count only `breachFace: true`; compactness counts physical breach faces plus contributing directional fort edges. Publish compacts `breachFace` to `bf` and `integrityBonus` to `ib`.

### Rail coupler fields (structures)

Train coupling is **not** a BuildSocketComponent. Extract publishes:

| Field | Meaning |
| --- | --- |
| `railCouplers` | `FrontCoupler` / `RearCoupler` from `RailCouplerUseComponent` (`{ n, x, y, z, r }`) |

Default yaw when unset: Front `0°` (+X), Rear `180°` (−X). Planner merges these into effective snap/attachment sockets; do not invent `buildSockets`.

### Rail vehicle alignment fields (structures)

Rail vehicles publish the movement values authored by the game blueprint:

| Field | Meaning |
| --- | --- |
| `wheelBase` | Distance in centimeters between the two rail-contact anchors used to align the rigid vehicle body on a curved track |
| `trackGauge` | Normalized `small` or `standard` rail gauge |

The planner derives symmetric front/rear contact anchors from `wheelBase`. These are
separate from `railCouplers`, which align adjacent rolling stock rather than the vehicle
to the track. When Unreal omits the default standard-gauge enum value, FoxWatch publishes
`standard`; an explicit `ETrackGauge::Small` publishes `small`.

## Subtype overlays (publish only)

Applied via `composeSubtypeIcon` in:

- `publish-structure-icons` when co-locating composable icon kinds
- `publish-manifest` raw sync when deriving `icon.rendered` from preview PNG masters or converting pencil `icon.default.png`

| Source | When |
| --- | --- |
| Explicit `subTypeIconUrl` on structure or variant | Always wins |
| Wrecked subtype | Destroyed structures, breached structures, `*destroyed` / `*breached` codenames, destroyed icon asset kinds |
| Variant `subTypeIconUrl` from extraction | Mod slot variants that define one |

Overlay scale is ~28% of base icon in the top-left corner. Subtype source icons resolve from extracted `foxhole-icons/` / generated icon keys.

**Never** bake subtype into Blender output or preview masters. If publish copies or converts an icon with sharp into a public composable icon path, subtype must be applied in that write.

## Grouped stockpiles

Assets may publish additive `stockpiles[]` beside the unchanged legacy `stockpile` and `holdProfile` projection. Each store retains its native component name and known stockpile index, all typed configs in native order, component flags, retrieval modifier, and indexed access/render references. Configs retain entry domain, list type, quantity limit, total quantity limit, valid-entry overrides, and all quantity/total/pre-stock/retrieval override records. Absent configs inherit; an explicitly empty array overrides inheritance.

Bowhead has three stores and five configs: Hold 1 has Vehicles (10 / 0), Structures (20 / 0), and Items (30,000 / 30,000); Holds 2 and 3 each have Items (32,500 / 32,500). These are native quantity/total-limit pairs. Preserve zero verbatim; do not infer unlimited capacity or sum separate stores. Planner cargo markers use a component/config key and retain the legacy `markedItemCodenames` selection when a group has no explicit override. Markers identify cargo types; they do not simulate quantities.

## Component layers and splines

Some assets render extra top-down layers (pipe spans, barbed wire splines, trench upgrades):

```
types/structures/<codename>/components/<layerId>/<layerId>.texture.webp
types/structures/<codename>/modifications/<variantId>/components/<layerId>/<layerId>.texture.webp
```

Component layers are **texture-only** in the published tree unless a separate preview/icon spec is added later.

Dragon's Teeth (`tankstopsplinet3`) publishes one isolated marker layer for each native interval mesh: `span`, `spanalt`, `spanalt2`, and `spanalt3` in native mesh order. Export every variant independently of the minimum-length preview, which instantiates only two markers. These are discrete blocks at the native 375cm interval, not a continuous strip. Preserve the existing base, preview, packaging, and marker frames when adding missing variants.
The three `trenchconnectordestroyedt1` / `trenchconnectordestroyedt2` /
`trenchconnectordestroyedt3` assets may author component layers for their decoded
centre floor/rubble, endpoint dirt, and native side spline pieces. These authored
layers are generated, synced, and indexed even though the asset is destroyed.
Other standalone destroyed/breached assets retain their static publication policy.
The planner keeps the intact connector identity and endpoint geometry when selecting
these pieces; it does not stretch the whole fixed-length wreck sprite over the connector.

Spline component layers named `span` are emitted with `render.repeatAxis: "x"`. Blender keeps that
horizontal repeat axis at the fixed top-down pixel density and snaps near-integer floating-point bounds
to the intended whole-pixel width. After rendering, FoxWatch mirrors the better-covered boundary sample
onto both repeat edges so their RGBA values match under linear filtering. Together these prevent an
accidental transparent edge column from becoming a hairline seam when Pixi repeats the texture. The
publisher must preserve the render dimensions; it should not alpha-crop span masters because irregular
transparent edges can be intentional.

Assets that require a visually selected repeat boundary may author per-component
`repeatCropPixels.start` / `repeatCropPixels.end` in their manifest override. FoxWatch converts those
fixed-density pixel insets into camera bounds before rendering, so the final image is encoded once and
its width is the authoritative runtime repeat period. A temporary `calibrationBackgroundColor` may be
authored on the same component override to composite transparent pixels over a high-contrast background
while measuring the crop. Remove the calibration color before publishing production assets.

Small Gauge Railway Track (`smallrailtrackspline` and `smallrailtracksplinebiarc`) publishes the planar Trackbed01 as
`underlay`. Its source selects that bed at zero surface delta. Conditional raised beds
and their copied-placement supports remain separately published as `underlay02` and
`underlay03`; they must not be overlaid with the planar bed. The native end-cap mesh is
retained as non-repeating `underlaytransition`. Terrain-range evaluation, support
selection, and native endpoint transition placement remain unsupported by the planar
planner; retaining those layers does not claim those behaviors are implemented.
The planar bed uses its complete fixed-density profile without the former combined-bed
crop, while the independent rail/tie span retains its authored repeat crop.

Standard Gauge Railway Track (`railtrackspline` and inspected `railtracksplinebiarc`) applies the same separation
using native `Railway_Trackbed_01` for the planar `underlay`, `_02`/`02_side`
and `_03`/`03_side` for their respective raised layers, and
`Railway_TrackbedTransition` as non-repeating retained endpoint art. The previous
24px combined-bed crop is removed; the independent 19px/6px rail/tie span crop
and fork/endcap flags stay unchanged. Other standard-gauge IDs are unaffected. Biarc inherits the same native bed configurations,
with MaxArcAngle=0; its fork/endcap/socket flags and span crop remain unchanged.
Native terrain-range and endpoint-transition behavior remain unclaimed.

Native material bindings in internal render-scene `materialSidecarNameOverridesByVariant`
may use package-qualified paths (`War/Content/.../Ivy.uasset`). `default` slot bindings
apply before selected-variant overrides. Exact paths never fall back to a basename;
ambiguous basename matches are refused instead of selecting another native package.
`townwmedg1` carries authored default slot paths for Ivy03/05/06, preserving the distinct
Environment/IVy and Environment/Props/Ivy materials. This corrects package identity only;
the cooked MasterFoliage opacity graph remains incomplete, so exact native mask/lighting
fidelity is unclaimed. Meshes, UVs, transforms, geometry and opacity constants are retained.

`uniquewwatermillg1destroyed` additionally carries the same qualified Props/Ivy
native slot for its Ivy06/09/10/11/14Corner/15 resources. This route is limited to
the inspected destroyed asset; the normal watermill and other candidates remain unchanged.

`uniquewwindmillg1destroyed` similarly binds only its inspected Ivy06/Ivy10/Ivy14Corner
resources to native Props/Ivy. Its material-only publication preserves pre-task
scene geometry/settings; normal windmill and uninspected candidates are excluded.

`uniquecchurchg1` binds inspected Ivy11/Ivy12/Ivy14Corner resources to their native
Props/Ivy identity. HouseMesh structural trim and every baseline world vertex remain
preserved in its material-only publication. The separate duplicate native CodeName
ambiguity for the destroyed Warden/Colonial church definitions remains open and unchanged.

## Compression summary

| Stage | Format | Lossless? |
| --- | --- | --- |
| Blender preview master | PNG | Yes |
| Blender pencil default | PNG | Yes |
| Blender texture | WebP | No (final) |
| Publish preview | WebP | No |
| Publish icon.default | WebP | Yes |
| Publish icon.rendered | WebP | No |

Publish never derives `icon.rendered` from an already-lossy `preview.webp`. It always forks from the lossless preview master (PNG in `tmp/`).

## Dedup lifecycle

1. **Manifest generation (C#)** computes `renderId` once per slot variant and writes `modification-render-index.v1.json`.
2. **Render scene generation** keys scenes and Blender `outputKey` paths by `renderId`; groups identical fingerprints into `mods/{renderId}` for shared Blender output.
3. **Blender** writes `shared/modifications/{renderId}/` when deduped, otherwise `types/structures/{host}/modifications/{variantId}/`.
4. **Publish** reads `renderId` from the raw manifest only, syncs assets, derives `preview.webp` and `icon.rendered` from PNG masters, and emits URL aliases instead of copying files.

## Pruning

After publish, orphaned files under `public/foxhole/assets/` that no manifest URL references should be removed. This includes:

- Stale `shared/modifications/` folders for retired `renderId` values
- Co-located structure files for removed codenames
- `icons/` entries no longer referenced

Scoped (`--only`) publishes skip global pruning unless explicitly intended.

## Visual-input caching

Normal refreshes pass a render cache directory to Blender. Complete structure groups
reuse their images and sidecars only when their visual inputs and every existing output
match content hashes. Shared modification and packaged-pallet scenes cache independently.
The key covers scene transforms/poses/variants, mesh bytes and external glTF resources,
material sidecars and decoded textures, Blender template/code/version, and render options.
Structure names, descriptions, categories, and balance metadata are excluded from that key.
File sizes and timestamps alone are never sufficient for reuse.

Render records are written atomically after deferred wall masks finish, and only for
completed groups. Missing/corrupt records or output files cause a normal render. Partial
structure groups, limited renders, and bounds-debug renders bypass reuse. `--force-render`
bypasses reuse while replacing successful cache records with the new output hashes.

Publishing preserves Blender's intermediate `.render.json` projection sidecars under
`tmp/renders/`. They are verified render-cache outputs and must survive publication;
they are not public asset deliverables. Cache output planning uses the same sidecar-path
function as the writer, including faction variants that emit only projection metadata.

Publishing uses separate keys for master image bytes, encoding options/library versions,
publication code, and resolved subtype overlay bytes. Output hashes are recorded after
all publication roles and pruning finish. Blank-preview fallback selection remains on its
normal source-selection path; selected co-located icons can still reuse their conversions.
Records live under `tmp/pipeline-cache/v1/renders/` and
`tmp/pipeline-cache/v1/published-images/`; `clear-cache` removes both.

## Validation

`tools/foxwatch/scripts/validate-assets.mjs` enforces the published tree shape. It should accept:

- Repeated URLs across manifest roles (same file, multiple references)
- Omitted `previewUrl` when no preview was rendered
- `icons.rendered` URL equal to `icons.default` URL without a separate `icon.rendered` file on disk

## Asset overrides

Structure-specific overrides live in `tools/foxwatch/asset-overrides/<codename>/manifest.json`. Cross-cutting modification overrides live in `tools/foxwatch/asset-overrides/modifications.json` under a `modifications` object.

`lineOfSightPolygons` is an optional structure override for planner-only top-down occlusion. Each entry is a `{ "shape": [x0, y0, x1, y1, ...] }` polygon in meters relative to the asset origin. In the Nixie dev editor, draw hitboxes on a Foxhole asset and run **Export Foxhole Line of Sight Override**; merge the downloaded payload into that asset's override manifest, then refresh the targeted asset to publish it.

`selectionPolygons` is an optional structure override for Nixie editor selection. It uses the same meter-relative polygon shape, supports multiple polygons, and remains independent from footprint and line-of-sight geometry.

Explorer uses the published asset order by default. Set `browserOrder` in `asset-overrides/categories.json` to `code` for natural code ordering with faction pairs, or `buildOrder` to prioritize the integer `buildOrder` in each asset's manifest. Zero is valid. Ties use code ordering and unranked products follow ranked products. Planner keeps tiers, damage states and upgrades with their parent. Run the Planner Explorer order test to review changes against the existing category pages.

Modification override keys resolve with this precedence (first match wins):

| Priority | Key format | Example |
| --- | --- | --- |
| 1 | `<structureId>/<slotName>/<variantId>` | `fortt2/pipefront/pipe` |
| 2 | `<structureId>/<variantId>` | `fortt2/bunkbed` |
| 3 | `<renderId>` | `bunkbed-47e016ce52d5` |
| 4 | `<variantId>` | `bunkbed` |

The same precedence is used in C# manifest hydration (`FoxWatchManifestReferenceHydrator`) and publish-time preview-direction preservation (`publish-manifest.mjs`). Prefer `renderId` keys in `modifications.json` when the same `variantId` appears in multiple slots or data classes.

## Related implementation files

| Area | Location |
| --- | --- |
| Manifest generation | `FoxWatchManifestAssetExtractor.cs`, `FoxWatchManifestGenerator.cs` |
| Render scene generation | `FoxWatchRenderSceneGenerator.cs` |
| Blueprint scene / slots | `FoxWatchRenderBlueprintSceneExtractor.cs` |
| Blender render | `tools/foxwatch/blender/render_render_scenes.py` |
| Publish | `tools/foxwatch/scripts/publish-manifest.mjs`, `publish-structure-icons.mjs` |
| Icon composition | `tools/foxwatch/scripts/publish-icon-utils.mjs` |
| Asset overrides | `tools/foxwatch/asset-overrides/` |
| Validation | `tools/foxwatch/scripts/validate-assets.mjs` |

## Implementation status

The pipeline implements the target design for:

- Canonical `renderId` as `variantId|templatePath` at manifest generation
- Scene-fingerprint routing for shared vs host modification storage
- PNG preview masters with publish-time WebP fork and derived `icon.rendered`
- Publish reads `renderId` from raw manifest without JS re-hash
- `modifications.json` override lookup by `structureId/slotName/variantId`, `structureId/variantId`, `renderId`, or `variantId`

Remaining convergence work is mostly operational validation across a full FoxWatch refresh cycle.

## Region World Delivery

`packages/foxhole-world` publishes prepared terrain, road and decal recipes plus their model/material dependencies to the private assets repository under `world/`. The lightweight `world/index.json` selects one region; `world/content/br/<sha256>/asset.*` and `world/content/raw/<sha256>/asset.*` store deduplicated immutable payloads. Brotli payloads require only `Content-Encoding: br`; legacy logical `.gz` resources are published as `.bin` to prevent static hosting from adding gzip a second time.

Compact recipes are the default. Encoded textures stay unchanged, geometry reconstruction is hash-verified in browser workers, and the cache is shared across region selections. The runtime is loaded only for a visible map with one selected region in a spatial view. Expanded GPU buffers remain an explicit research format.

Release packaging includes `models/` and the current world dependency closure, excluding superseded immutable objects. Large archives use a checksummed multipart index and 1 GiB parts; the Nixie CI resolver joins and verifies them. This does not make browsers download a full archive.


## Optional Remote Publication

`assets-prepare` snapshots these generated outputs into a separate local staging
directory after receipt validation. `assets-publish` checks the prepared snapshot
and uploads only with `--upload`. It publishes shared immutable objects first,
SDK catalog/region indexes and logical mappings next, and the pinned release
last. Existing generated assets, production consumer pins, and previous remote
releases are preserved. See `docs/asset-publication.md` for configuration,
credentials, resume behavior, and Monitor controls.
