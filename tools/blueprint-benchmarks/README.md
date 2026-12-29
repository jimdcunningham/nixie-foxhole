# Public Foxhole blueprint benchmark

This suite measures legacy import, Studio scene operations and Planner rendering. It runs against a pair of local checkouts and writes results outside the repository. No production code, extension pin or saved project changes are required.

Use Node 24. The full run needs a Studio checkout with dependencies installed, the SDK built and the local Yjs patch applied, plus a Planner checkout with its matching built `extensions/foxhole-planner/dist`. The renderer test and editor lifecycle depend on catalog-backed entities. Use a Studio revision including `feature/scene-load-validation` and a Planner revision including `feature/catalog-backed-entities` for the first baseline.

## Freeze a public snapshot

Run from the Foxhole repository root. These PowerShell examples assume sibling checkouts and use a separate local folder for each snapshot. Use Studio's current public Supabase environment. The script reads only `NUXT_PUBLIC_SUPABASE_URL` and `NUXT_PUBLIC_SUPABASE_KEY` and sends those public credentials only for the REST listing. No service key is needed.

```powershell
$tools = 'tools/blueprint-benchmarks'
$studio = (Resolve-Path ../nixie).Path
$planner = (Resolve-Path .).Path
$cache = '../blueprint-snapshot'
node --env-file="$studio/apps/nixie-studio/.env" "$tools/download.mjs" "$cache/corpus"
```

The query requires game Foxhole, public visibility, approval, a version and no deletion timestamp. Files use the blueprint and version IDs. The manifest stores exact identities and SHA-256 hashes. Rerun the same command to resume. If the published set changes, choose a new cache directory. Offline replay reads the manifest alone and rejects mismatched archives. Keep raw files, screenshots and individual results local.

## Profile the corpus

Scene runs resolve SDK imports from the built `packages/extension-sdk` in the selected Studio checkout. Rebuild that package after changing Studio revisions, including when worktrees share dependencies.

```powershell
$common = @('--studio', $studio, '--planner', $planner, '--corpus', "$cache/corpus")
node --experimental-transform-types "$tools/run.mjs" @common --out "$cache/all.ndjson"
node --experimental-transform-types "$tools/run.mjs" @common --out "$cache/checks.ndjson" --trace-edits --render-check
node "$tools/sample.mjs" "$cache/all.ndjson" "$cache/sample.json"
node "$tools/report.mjs" "$cache/all.ndjson" "$cache/runtime.html"
node "$tools/report.mjs" "$cache/checks.ndjson" "$cache/diagnostics.html"
```

Both passes run one plan at a time, warming up with the first ID and writing a line per completed plan. Use `--resume` after interruption with the same inputs. Use `--ids <json>` for an array of IDs or `--import-only` to stop after legacy mapping. A new output path keeps earlier measurements available. Repeat the same IDs on each branch. Keep the first pass free of diagnostic instrumentation.

- Import measures archive decoding, legacy upgrades and mapping to board snapshots. Image materialization is deferred to the browser. Warnings, skipped entities and unresolved references are counted separately. Successful import does not establish gameplay or visual parity.
- Convert builds in-memory layer roots and runs the same direct Scene V2 conversion as a new plan import. Initial save (`seedMs`) creates the native file and encodes the initial Yjs update together. Older reports used separate First write and Save metrics with a different serialization path. Reload creates a local project session with scene and spreadsheet content caches disabled, then applies the update. Open measures editable readiness including transform checks.
- Scene checks require one native scene, no legacy file or recovery components, and matching native entity data after replay. Compare `nativeHash` and `positionHash` across runs on the same input. The latter covers every entity ID and transform and must match again after undo. Adding or removing an entity can change generated IDs and both hashes. Check those changes against the source before accepting a new baseline.
- Selection prefers a visible, unlocked, movable catalog placement. Move changes X by one editor unit. Undo must restore the original XYZ. Plans without an eligible target have missing edit measurements. The edit size is the incremental Yjs update. Node timings exclude UI, extension move finalizers, graphics, network and disk.
- `--trace-edits` counts per-session content reads and editor loads. `--render-check` constructs Studio renderer contexts, invokes the Planner source handler on the verified packaged catalog and parses the returned plans with the SDK. The check mirrors the canvas capability flags at default settings, scale 1 and English locale. Keep those flags aligned with Studio when the rendering protocol changes. It excludes view-specific settings, IPC, Pixi and texture uploads. The SDK maps some nested validation exceptions to `handler_failed`. Render failures remain distinct from lifecycle exceptions.

## Profile the editor

Use an isolated Studio dev server with the same local Planner release selected. Keep the standard development canvas counters enabled. The browser runner uses Studio's Playwright and installed Chrome with fresh, disposable offline storage. Supply one or more local payload directories containing hash-named files from the matching asset release. Non-local requests are blocked. Only matching bytes from the supplied caches are served for the asset hostname.

```powershell
$payload = "$planner/packages/extensions/foxhole/public/foxhole/assets/payload"
node "$tools/browser.mjs" --studio $studio --corpus "$cache/corpus" --port 3002 --payload $payload --ids "$cache/sample.json" --out "$cache/browser.ndjson"
node "$tools/report.mjs" "$cache/all.ndjson" "$cache/report.html" "$cache/browser.ndjson" "$cache/checks.ndjson"
```

The sample includes p10, p50, p90 and p99 size cases with an available move and the maxima for building diversity, pending images, ZIP bytes, connection entries and source entity count. Keep the same sample file for repeat comparisons. With fewer than 20 observations, the browser p95 is the maximum. It is a diagnostic sample.

The browser timer starts at the project picker click or page reload and ends at the first canvas sync with prepared visuals. Incomplete syncs record the elapsed time separately and still proceed to reload. The heap measurement covers page JavaScript after forced collection. Browser interaction timings include automation, a 220 ms fit animation, and UI work. Move and Undo require both a canvas update and the expected inspector value on the same selected object. A timeout is a failed verification. Inspect the scene before drawing conclusions about the underlying document.

Use `--debug` for additional local logs and `--screenshots` for local evidence. Browser results append to the output. If a case is retried, the report shows its latest row. Any exception, unverified edit, page error or missing asset gives the browser command a nonzero exit. Retain those results. The report includes both partial results and failed cases.

## Checks

```powershell
$env:NIXIE_HOST_ROOT = $studio
$env:NIXIE_FOXHOLE_ROOT = $planner
node --experimental-transform-types --test "$tools/benchmark.test.mjs" "$tools/scene.test.mjs"
```

### Structural placement baseline

The diagnostic pass with `--render-check` validates the reopened scene and records `placementMs` for the full structural pass. Each flagged entity appears once in `placementDetails` with its ID, asset, support status and all overlapping peer IDs. The extra peer search runs outside the timer. Sort the report by unsupported or overlapping entities. Counts can overlap and other rules can also flag entities. These are warnings, not proof of invalid gameplay. No streamed terrain, live resource sites or road queries are available. Compare identical archive hashes and record the build and catalog. Never use this pass for clean timings.
