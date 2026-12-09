## Traps

### The ADR index matches `pi-docs` byte for byte only in repositories that pass check

- **What goes wrong:** in a repository with a missing or duplicate ADR `id`, a generator that sorts differently from `pi-docs` can produce a differently ordered index. Each tool then sees the other's index as stale, and golden tests on such fixtures fail.
- **Why:** `pi-docs` sorts rows with `a.meta.id?.localeCompare(b.meta.id ?? "") ?? 0`. A duplicate `id` compares as 0, and a missing `id` makes the comparison inconsistent, so the row order depends on the order `readdir` returns the files in. For valid IDs, `localeCompare` gave plain byte order in every locale tested.
- **What to do:** fix the check errors (missing or duplicate IDs) before comparing indexes, and build golden tests only from repositories that pass check.
- **Source:** `~/Documents/Projects/pi-extensions/agent/extensions/engineering-docs/filesystem.ts:678`; `docs/interview-engineering-docs.md`, Verification 3; [ADR-0010](decisions/ADR-0010-pi-docs-compatible-format.md).

### Don't rename the `pi-docs` markers or change the pointer-block body while `pi-extensions` is installed

- **What goes wrong:** with renamed markers, `pi-docs` finds no block in `AGENTS.md` or `CLAUDE.md` and appends a second one. With the same markers but a different body, the two tools keep overwriting each other's block.
- **Why:** `pi-docs` locates its block by the exact strings `<!-- pi-docs:start (generated — edit docs/engineering/, not this block) -->` and `<!-- pi-docs:end -->`, appends a new block when they're absent, and repairs blocks it sees as stale when `/docs check` runs in Build or Off mode.
- **What to do:** keep the exact markers and a byte-identical body. Rename them only after the switchover, with a `migrate` step that accepts both forms, recorded in an ADR that supersedes ADR-0010.
- **Source:** `~/Documents/Projects/pi-extensions/agent/extensions/engineering-docs/filesystem.ts:153-169` and `constants.ts:8-9`, and its `README.md:74`; `docs/interview-engineering-docs.md`, Branch 4; [ADR-0010](decisions/ADR-0010-pi-docs-compatible-format.md).
