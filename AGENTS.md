# Foxhole Planner and FoxWatch

- For Foxhole gameplay behavior, start with FoxWatch. Inspect native blueprints, inherited defaults, components and data tables before adding Planner logic. Trace values through extraction, manifest compaction, product metadata and the actual pinned catalog. Fix missing fields upstream and regenerate derived data. Never substitute hand-maintained asset lists, name patterns or guessed dimensions for extractable facts.
- Test coverage against generated data across all applicable families and tiers, including negative cases. Check the actual editor interaction. A test repeating an implementation list cannot establish coverage. If a value is unavailable, record what was checked, cite the evidence, label estimates and isolate the fallback with a removal condition. Keep editor preferences and interaction thresholds separate from game rules.

# Planner UI

- Follow the Studio checkout's `packages/nixie/DESIGN.md` and match the closest editor surface using the shared Nx controls. Compare at normal and narrow widths, including empty, hover and keyboard states.
- Never use inline prompts, browser dialogs or custom confirmation panels. Use the shared `requestNxConfirmDialog()` for confirmation and `NxModal` for input or review. Preserve the user's work on cancel.
