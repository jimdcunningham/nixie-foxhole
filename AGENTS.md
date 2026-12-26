# Branches and worktrees

- Keep the primary checkout on `dev`, the next release candidate. Integrate only verified changes intended to ship together.
- `main` tracks the released version. Advance it only for an approved release or hotfix.
- Start each independent change on `feature/<topic>` from `main`. If it requires another feature, start from that feature and record the dependency. Use matching topic names for changes spanning Studio and Foxhole.
- Start urgent production fixes on `hotfix/<topic>` from `main` and verify them independently. Preserve `archive/*` recovery points.

Check status, upstreams, branch tips and worktrees before branching. Use separate worktrees for concurrent work and preserve local edits, ignored assets and running servers. Commit focused changes, inspect the incoming commits and diff, integrate one ready feature at a time into `dev`, and verify the combined result. Keep experiments and unresolved regressions isolated. Only clean up idle worktrees and fully integrated branches after checking for unique work.

Studio pins a specific Foxhole commit in `config/foxhole-private-integration.json`. Verify that revision is available on GitHub before using it in Studio CI. Keep pushes within the user's authorization. Get explicit release approval before advancing `main`, publishing or deploying. Sync released fixes back into `dev`.

# Foxhole Planner and FoxWatch

- For Foxhole gameplay behavior, start with FoxWatch. Inspect native blueprints, inherited defaults, components and data tables before adding Planner logic. Trace values through extraction, manifest compaction, product metadata and the actual pinned catalog. Fix missing fields upstream and regenerate derived data. Never substitute hand-maintained asset lists, name patterns or guessed dimensions for extractable facts.
- Test coverage against generated data across all applicable families and tiers, including negative cases. Check the actual editor interaction. A test repeating an implementation list cannot establish coverage. If a value is unavailable, record what was checked, cite the evidence, label estimates and isolate the fallback with a removal condition. Keep editor preferences and interaction thresholds separate from game rules.

# Planner UI

- Follow the Studio checkout's `packages/nixie/DESIGN.md` and match the closest editor surface using the shared Nx controls. Compare at normal and narrow widths, including empty, hover and keyboard states.
- Never use inline prompts, browser dialogs or custom confirmation panels. Use the shared `requestNxConfirmDialog()` for confirmation and `NxModal` for input or review. Preserve the user's work on cancel.
