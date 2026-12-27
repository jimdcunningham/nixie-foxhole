# Publishing Planner

The SDK extension is published independently of Nixie Studio. Studio's private
Foxhole server APIs and compatibility adapters still ship with Studio; publishing
an extension does not deploy or replace them.

## First Release

Before enabling the workflow:

1. Distribute `@nixiejs/extension-sdk` and `@nixiejs/extension-package` at the exact
   versions declared in `package.json`. Both are standalone npm packages; the
   publisher is the package tool's `nixie-extension publish` command. No access to
   the private Nixie repository is required by this workflow.
2. Ensure the registry migrations and publishing broker exist in the target
   Supabase project. If the broker is not deployed yet, run the new Nixie server
   locally against that project for the first publication. Studio's cutover
   deployment requires a compatible published package before it can proceed.
3. Provision a publisher grant for `nixie.foxhole-planner` from
   `jimdcunningham/nixie-foxhole`, then create a scoped `nxp_` automation token.
4. Store that token as the repository secret `NIXIE_EXTENSION_PUBLISH_TOKEN`.
   Do not provide a Supabase service-role key or a private Nixie repository token.
5. Publish and verify the canonical catalog and completion referenced by
   `src/catalog-release-pin.json`.

## Release Changes

Bump the extension's semantic version in both `package.json` and
`nixie.extension.json` for each changed release. Set `engines.nixie` to the Studio
versions that actually support this runtime and its remaining private adapters.
Keep the range narrow while those contracts are evolving; a private adapter change
must advance the Studio version before a new extension can depend on it.

Dispatching **Publish Planner SDK Extension**
builds an isolated consumer, verifies it, packages the generated runtime manifest,
and checks the published registry against the exact `.nxext` hash. The workflow
skips publishing identical bytes for an existing version and fails if that
version has a different hash. Publication never deploys Studio or changes
its private integration source pin. Nixie chooses the newest stable compatible
release when a user installs or updates; an open editor keeps its accepted runtime.

For local packaging after installing the exact tooling dependencies and preparing
the pinned build metadata:

```sh
npm run typecheck
npm test
npm run build
npm run pack
# Requires the scoped token and source repository/commit environment variables:
npm run publish:extension
```

The production asset library remains remote and pinned. Maps and models are not
copied into the published package merely to make them available to Studio.

## Region picker rollout

Release Studio with SDK resource reads first. Pin the matching published SDK and
package tool in the independent Planner consumer before publishing Planner.
FoxWatch's normal catalog preparation includes the region atlas. Publish and
verify that catalog and its completion before advancing the release pin.
The package check requires every region to have a frame and both the atlas and
light world background to resolve through the catalog. Older hosts retain
label-based selection when image reads are unavailable.

### Offline browser check

Run from the Foxhole repository root with the pinned catalog cached, FoxWatch's
generated map assets available, and a Studio checkout with installed dependencies
and a built SDK. Use an empty output location. This creates a **local preview**
without an upload plan or release completion. Keep the release pin unchanged.

```sh
node tools/foxwatch/catalog/preview-region-atlas.mjs --assets-root /path/to/foxhole/assets --output .tmp/picker-preview
export NIXIE_FOXHOLE_CATALOG_FILE="$PWD/.tmp/picker-preview/catalog.v1.json"
export NIXIE_FOXHOLE_CATALOG_PIN_FILE="$PWD/.tmp/picker-preview/extension-pin.json"
export NIXIE_HOST_ROOT=/path/to/nixie
npm run build --prefix extensions/foxhole-planner
npm run pack --prefix extensions/foxhole-planner
node extensions/foxhole-planner/build/verify-publication-package.mjs extensions/foxhole-planner/artifacts/extension.nxext
node extensions/foxhole-planner/build/check-region-picker.mjs "$NIXIE_HOST_ROOT" .tmp/picker-preview
```

The browser check uses Studio's Playwright and esbuild installations. Set
`CHROME_PATH` to use an installed Chromium browser and `PICKER_SCREENSHOTS=1`
to save wide and narrow captures in the preview directory. It runs the built
extension inside Studio's sandbox with local responses for the pinned URLs.
It verifies keyboard selection while images are pending, image decoding,
reopening and a fresh runtime with the remote assets unavailable. Timings
measure the local fixture only. The independent publication workflow uses
the installed npm SDK and never requires the Studio checkout.
