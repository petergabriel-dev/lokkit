---
id: ADR-0010
title: Lokkit writes the same engineering-docs format as pi-docs until the switchover
status: Active
date: 2026-12-09
readWhen: changing the docs manifest, pointer-block markers or the ADR index format; planning the switchover or a migrate step
---

# ADR-0010: Lokkit writes the same engineering-docs format as pi-docs until the switchover

## Decision

- **The same format on disk as `pi-docs`,** so both tools can manage one repository while `pi-extensions` stays installed:
  - **Manifest:** the same schema (`version` 1, `kind` `engineering-docs`).
  - **Pointer blocks:** the exact marker strings, `<!-- pi-docs:start (generated — edit docs/engineering/, not this block) -->` and `<!-- pi-docs:end -->`, around a block body byte-identical to `pi-docs`' output.
  - **ADR index:** byte-identical to `pi-docs`' output. That's `# Decisions` plus a table of ADR, Status, Summary and Read when, generated from ADR frontmatter, with `ADR-template.md` excluded. Missing fields fall back: `id` to the filename, `status` to "Unknown", and `title` to the filename. Rows are sorted by `id` with `localeCompare`.
- **Check** accepts whatever `pi-docs` accepts. It may report more, as [ADR-0009](ADR-0009-engineering-docs-module-and-cli.md) does with duplicate IDs and missing `readWhen`, because extra findings don't change the format on disk.
- **Malformed pointer files differ on purpose** (M2 review fixes, 2026-12-10, F9): `AGENTS.md` or `CLAUDE.md` might hold a start marker with no end marker after it, or more than one start marker. In that case, Lokkit's check reports an error naming the problem, and update and init leave the file unchanged and say why (`pointerMarkerProblem`, `src/docs/docs.ts:250`). `pi-docs` appends a second block instead, and its next update replaces everything from the stray marker to the new block's end, deleting the user's text in between (`filesystem.ts:153-169`). `pi-docs`' own check already calls both cases unhealthy, so check still accepts nothing `pi-docs` rejects. On well-formed files the output stays byte-identical, and `format.ts`'s ported merge is unchanged.
- **`managedBy`:** Lokkit keeps whatever value a repository already has. A fresh init writes `"lokkit"`, and the README it scaffolds names Lokkit. `pi-docs` doesn't check the value.
- **After the switchover:** renaming the markers, with a `migrate` step that accepts both forms, waits for a superseding ADR.

## To verify

Milestones are in the [roadmap](../../roadmap.md).

- Golden tests: Lokkit's and `pi-docs`' generators produce byte-identical indexes and pointer blocks on the same fixtures, including `pi-extensions`' 56 ADRs and this repository. **Verified in M1** (2026-12-09, row 12):
  - `test/golden.test.ts` runs Lokkit's update on copies of both fixtures. It writes nothing, and the index, `AGENTS.md` and `CLAUDE.md` are byte-equal to `pi-docs`' own output.
  - It also runs 10 pointer-block merge cases, LF and CRLF included.
  - The fixtures come from `pi-extensions` commit 5a5789d (2026-12-03) and are written by `scripts/pi-docs-goldens.ts` (`test/fixtures/SOURCE.md`).
- Each tool's check passes on a repository the other wrote. **Verified in M1** (2026-12-09, row 13):
  - Lokkit's check finds 0 errors on both `pi-docs`-written repositories (`pi-extensions`: 11 missing-`readWhen` warnings).
  - After Lokkit's update on each, and on a fresh Lokkit init, `pi-docs`' own check reports `managed`, a current index and healthy pointer blocks. These are the PASS lines from `scripts/pi-docs-goldens.ts`.

## Why

- It's the only level of compatibility that's safe while `pi-extensions` stays installed (`docs/interview-engineering-docs.md`, Branch 4 and W4):
  - `pi-docs` finds its pointer block by the exact marker strings. If they're absent, it appends a new block, so renamed markers would give `AGENTS.md` and `CLAUDE.md` two blocks. Kept markers with a different body would make the two tools overwrite each other (`~/Documents/Projects/pi-extensions/agent/extensions/engineering-docs/filesystem.ts:153-169`, `constants.ts:8-9`).
  - `pi-docs` compares the index byte for byte with its own output (`filesystem.ts:617`), so any difference would show as stale and the two tools would keep regenerating it.
- This repository is itself `pi-docs`-managed (`docs/engineering/manifest.json`).
- The cost is cosmetic: the marker text names `pi-docs`, which is a name, not a dependency ([invariant 8](../invariants.md)).
- Sorting valid IDs with `localeCompare` gave plain byte order in every locale tested, so the output is identical for every repository that passes check (`docs/interview-engineering-docs.md`, Verification 3).

## Affects

Docs:

- `docs/engineering/traps.md`
- `docs/engineering/manifest.json`
- `docs/engineering/decisions/README.md`
- `AGENTS.md`
- `CLAUDE.md`
- `docs/Overview.md`

Code:

- `src/docs/format.ts`: the ported index, pointer block and frontmatter parser.
- `src/docs/docs.ts`: the malformed-marker refusal.
- `test/golden.test.ts` and `test/fixtures/`: the frozen `pi-docs` output.
- `scripts/pi-docs-goldens.ts`: the dev-only script, run by hand, that regenerates the fixtures and runs `pi-docs`' check on Lokkit's output.

## Consequences

- Good: both tools can manage one repository without fighting.
- Good: Lokkit can manage this repository, and other `pi-docs` repositories, without a migration.
- Bad/risk: the identical output holds only for repositories that pass check. A missing or duplicate `id` leaves the row order to `readdir`.
- Bad/risk: Lokkit's format is tied to `pi-docs`' output until the switchover.
- Bad/risk: a file with stray markers needs fixing by hand before Lokkit updates it, where `pi-docs` would write over part of it.
- Bad/risk: the golden fixtures are frozen. A later `pi-docs` change goes unnoticed until someone re-runs `scripts/pi-docs-goldens.ts`. Since 2026-12-10 that script replaces each fixture through a temp file and a rename (F14), so an interrupted run leaves no half-written file.

## Read when

- changing the docs manifest
- changing the pointer-block markers or body
- changing how the ADR index is generated
- planning the switchover or a `migrate` step

## Supersedes

- None.
