# Packaged Product Catalogs

The Planner uses a FoxWatch-generated catalog packaged inside its
`.nxext`. SDK/CLI previews and asset release `2026-10-24.1` are published;
Planner `0.4.0` and Studio deployment remain separate, unperformed actions.

FoxWatch owns extraction interpretation, product metadata, model-layer metadata,
browser atlases, and delivery receipts. Planner's ordinary build validates and
copies `catalog.v1.json`; it must not generate another catalog or remote alias
index. Generated catalogs/media stay out of the public source repository.

## Prepare a Release

Use the existing ignored `tools/foxwatch/local/asset-publication.json` for the
generated assets directory, output directory, and R2 target. Preparation does
not read upload credentials or send requests:

```powershell
node tools/foxwatch/run-foxwatch.mjs catalog-prepare --release 2026-10-24.1 --output C:\path\to\new-snapshot
```

Choose a new readable release ID. The output must be a new directory outside
the generated input tree. The command holds FoxWatch's refresh lock, interprets
existing generated extraction data, and produces:

- `catalog.v1.json`, the single document to package with Planner.
- `payload/`, a frozen set of media and metadata ready for upload.
- `plan.json`, consumed by the existing immutable publication/retry machinery.
- `extension-pin.json`, the catalog and completion-document digests/URLs for a
  future extension release. Preparation does not install this pin into source.

New catalogs use the Foxhole-owned `data.compactKeys` version 1 dictionary for
repeated metadata keys and one-character keys in world file receipts. Planner
and FoxWatch restore the metadata names at their read boundaries and still
accept catalogs without the dictionary. Ship the updated readers before
adopting a compact catalog pin in a release.

The world file inventory for explicit full offline downloads is a separate
pinned R2 document. Catalog-only downloads and the Studio map loader do not
request it. The packaged catalog advertises available region IDs, and Studio
reads the pinned world directory when a spatial map needs it. Each directory
entry points to its own full manifest and its optional terrain preview
receipts. Studio fetches those documents only for requested regions.

Example delivery keys under the configured `foxhole-planner` prefix:

```text
foxhole-planner/releases/2026-10-24.1/catalog.v1.json
foxhole-planner/releases/2026-10-24.1/types/structures/hospital/hospital.icon.default.webp
foxhole-planner/releases/2026-10-24.1/types/structures/hospital/hospital.model.base.glb
foxhole-planner/releases/2026-10-24.1/shared/icons/browser-0.webp
foxhole-planner/releases/2026-10-24.1/shared/models/part-0001.glb
foxhole-planner/releases/2026-10-24.1/release.json
```

Hashes verify bytes; filenames stay readable. Catalog receipts describe
HTTP-decoded bytes. GLBs retain Brotli transport compression with encoded
receipts in the upload plan. Resource IDs remain stable, including shared model
IDs; their public filenames do not need to expose their internal identities.

The catalog uses shared path templates for ordinary product resources and
records shared/exceptional resources once. The client derives its lookup from
that catalog. It never needs a second remote asset index to interpret products.
Atlas frames, model dependencies, variants, localization, and recipes are still
explicit generated data where naming conventions cannot express them.

The prepared release also retains eight original extraction JSON inputs under
`source/` for source/geometry regression tests. Their receipts are in the
completion document's `buildInputs`. This is a CI fixture inventory, not another
client asset lookup. Ordinary builds consume only the catalog; source tests can
retrieve the fixtures and resolve their model inputs through that catalog.

## Publication Order

Run `assets-publish --plan <plan.json> --verify` to check all payloads and
the Planner suite locally. For an approved publication, `--upload` rechecks
the suite and payloads before writing media, the catalog and the completion
document in order. Matching objects are reused. Conflicting receipts block
promotion. The Planner inspection pointer is separate from the extension
pin and the private world's channel. See [the publication guide](asset-publication.md#prepare-and-publish-a-pinned-release)
for staged uploads and recovery.

After completion verifies, adopt the generated catalog pin and publish a new
extension package. R2 retains a copy of the exact catalog for public CI build
inputs. Supabase retains the extension archive containing that same catalog.
Installed clients use the package's catalog and fetch only needed media from R2.

Studio's private Foxhole server/map integration retains its existing source and
world publication pins. Its region indexes are independent of this portable
product catalog. Do not delete or rewrite them while migrating Planner.

## Local Checks

FoxWatch builds one WebP atlas from the generated `maps/HexMaps/Icons` thumbnails,
including both Home Regions. The catalog stores frame coordinates by region key
and reuses the existing light world background. To rehearse against a locally
cached release catalog before preparing the full asset snapshot, run from the
repository root with a fresh output directory.

```powershell
node tools/foxwatch/catalog/preview-region-atlas.mjs --assets-root packages/extensions/foxhole/public/foxhole/assets --output .tmp/picker-catalog
$env:NIXIE_FOXHOLE_CATALOG_FILE = (Resolve-Path .tmp/picker-catalog/catalog.v1.json).Path
$env:NIXIE_FOXHOLE_CATALOG_PIN_FILE = (Resolve-Path .tmp/picker-catalog/extension-pin.json).Path
```

The preview keeps the origin and existing receipts from the installed catalog.
For local browser tests serve requests for the two catalog image paths from
`payload/<sha256>.webp` using a test fixture. The preview produces no upload plan
or completion receipt. Clear the two environment overrides before publication
and adopt the release pin only after the full snapshot has been published and verified.

```powershell
node --test tools/foxwatch/catalog/prepare-catalog.test.mjs
```

The producer test uses an in-memory publication transport to verify readable
paths, receipts, shared model dependencies, interruption/resume, and refused
overwrites. It does not contact R2. Real delivery rehearsal additionally requires
SDK validation, standalone Planner build/package verification, browser loading,
and private integration smoke checks before remote cutover.

## Local Migration Rehearsal

The October 24, 2026 local candidate is Planner `0.4.0`, using SDK
`0.1.0-preview.2` and CLI `0.1.0-preview.3`. A separately authorized publication
released those SDK/CLI previews to npm and the complete asset snapshot to R2.
Planner remains unpublished. The checked-in catalog pin now names verified
public URLs; ordinary builds can download the catalog without
`NIXIE_FOXHOLE_CATALOG_FILE`.

The prepared snapshot has 831 products and 4,718 resource records. An independent
consumer passed typechecking, 1,099 tests, build, packing, and publication-package
validation with one 7,343,090-byte catalog and no game media or remote alias
index. The resulting five-file archive is 8,052,274 bytes. Source/model regression
fixtures were verified independently and stay outside the package.

A local browser loaded the actual SDK runtime, decoded Hospital's atlas icon,
texture, model and shared part, produced a render plan, and restored a saved
component snapshot after reload using the verified media cache. It requested
readable release paths without a remote index. This isolated harness did not
exercise the full editor's placement or Undo UI. Studio also passed a fresh
production build and read-only API/published-loader smoke check with its
unchanged private integration pin; that smoke resolved existing Planner `0.3.1`.

## Live Publication Verification

On October 24, 2026, SDK `0.1.0-preview.2` and CLI `0.1.0-preview.3` were
published with the npm `preview` tag; `latest` remains at `0.1.0-preview.1`.
A fresh consumer installed both public versions, compared tarball integrities,
parsed the public catalog, and verified the unchanged local Planner archive.
The normal catalog preparation command also downloaded and validated its pinned
catalog from R2 without a local override.

R2 release `2026-10-24.1` contains 4,728 objects and 1,076,107,688 uploaded bytes.
All public object HEAD checks passed. Eighteen GET checks verified decoded sizes
and SHA-256 receipts; preflights passed for all eight configured origins. Brotli
and identity negotiation delivered the same decoded shared-model bytes. A browser
runtime harness fetched Hospital media directly from live R2 and produced its
render plan; reload restored the saved component snapshot from verified cache
without media requests. The full editor placement/Undo/private adapter checks
were performed separately against the local package before publication.

Deploying the matching catalog-aware host/broker, publishing Planner `0.4.0`, and
checking a fresh published extension-browser installation remain separate cutover
actions. No source was pushed, Studio deployed, Planner published, or remote data
deleted in this publication slice. Private world data/indexes and Studio's private
integration pin remain unchanged.
