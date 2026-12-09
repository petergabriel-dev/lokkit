# Interview — Lokkit engineering docs

> Copied from Brain `projects/lokkit/interview-engineering-docs.md` on 2026-12-09; links adjusted for this repo.

- **Objective:** resolve the open questions in Lokkit — engineering docs (Brain: projects/lokkit/engineering-docs.md), within the v1 scope the user approved on 2026-12-09 (Brain: REVIEW.md, LK-2026-12-09-02).
- **Status:** finalized. The user replied "approved" to the revised final understanding on 2026-12-09.
- **Started:** 2026-12-09, in Claude Code. The user invoked `/think` with "let's go through the open questions".
- **Last updated:** 2026-12-09.

## Context read at the start

- **The approved design:** the [Lokkit overview](Overview.md#conclusions) and engineering docs (Brain: projects/lokkit/engineering-docs.md).
- **Lokkit's repository** (`~/Documents/Projects/lokkit`, at `f96fd91`): `docs/engineering/architecture.md`, `invariants.md` and ADR-0005. Things relevant to this interview:
  - **Invariant 1:** agents change Lokkit's state only through the MCP plan tools.
  - **Invariant 2:** Discuss and Plan can't write to the project.
  - **Invariant 3:** Build agents can't write outside their worktree.
  - **Invariant 4:** only Lokkit commits, and only after the user reviews that task's diff.
  - **Invariant 5:** one writer per worktree.
  - **The MCP server** offers plan tools only. The main process makes commits and merges.
  - **ADR frontmatter** in the repository uses `id`, `title`, `status`, `date` and `readWhen`.
- **`pi-extensions`:**
  - Its Build prompt asks the agent to "run docs/engineering update-decision-index or equivalent" after an ADR task (`workflow-modes/index.ts:1170`). That depends on the agent remembering to do it.
  - ADR-0016 records that relying on hidden model extraction and tool compliance "proved unreliable", and that "deterministic tools remain the only persistence layer".

## Design tree

Dependency order. Branches 4 and 5 are mostly independent of the others.

1. **Where the docs operations run** (root): init, check, and regenerating the ADR index and pointer blocks. Candidates: the app's main process, the MCP server, a CLI, or the agent.
   - 1a. Who regenerates the derived files, and when.
   - 1b. When check runs, and whether it blocks anything.
   - 1c. When init is offered.
2. **Parallel Builds:** ADR numbering and index conflicts at merge. Depends on 1a.
3. **ADR metadata:** which fields check requires. Depends on 1b and on the index format.
4. **Markers and manifest:** whether the `pi-docs` markers and `"managedBy": "pi-docs-extension"` change, and how existing repositories migrate, Lokkit's own included. Partly depends on 1.
5. **Mode gates:** whether docs-write gates are needed, given invariants 2 and 3.

## Working decisions

Working decisions are not finalized conclusions. They become conclusions only when the user approves the interview's consolidated result.

### W1 — Where the docs operations run (2026-12-09)

**Decision (user):** "I like the recommended. But I think a CLI now, would be good." The user accepted the assistant's recommendation and added a CLI to v1.
- **One docs module** serves both the app's main process and the CLI.
- **Rebuilding derived files:** when an agent signals a task is done, Lokkit rebuilds the ADR index and the `AGENTS.md`/`CLAUDE.md` pointer blocks in the worktree before showing the diff. The rebuilt files are part of the diff the user reviews and Lokkit commits. Lokkit rebuilds them again after a merge.
- **Check** runs at each task's review and on demand. It shows warnings in the review panel and never blocks a commit.
- **Init** is offered when a project without `docs/engineering/` is opened. It previews what it will create and never overwrites existing files.
- **The MCP server never writes project files.**
- **A CLI ships in v1.** This changes the assistant's recommendation, which had deferred the CLI. Its scope is the next question.

**Why (assistant reasoning, accepted by the user):**
- Lokkit already commits every task (invariant 4, ADR-0005), so rebuilding there doesn't depend on the agent remembering to do it. The `pi-extensions` approach relied on the agent, and its ADR-0016 lesson argues against that.
- Rebuilding before review keeps invariant 4 true for the generated files.
- Keeping project writes out of the MCP server protects invariants 1 and 2.
- If Lokkit owns the rebuild, an index conflict at merge can be resolved by rebuilding (branch 2).

**Risk carried forward:** Lokkit writes in the worktree while the agent waits, which brushes against invariant 5. It's safe only if the agent is really paused, and ADR-0005 already lists that as unverified. Proposed mitigation: Lokkit owns the generated files and overwrites agent edits to them.

**Rejected:**
- the agent runs the rebuild (it depends on compliance);
- the MCP server writes project files (it widens what agents can reach);
- a CLI only, with no app integration.

### W2 — CLI scope (2026-12-09)

**Decision (user):** "yes that scope works", accepting the assistant's recommendation.
- **Three docs-only commands:**
  - `lokkit docs init` scaffolds `docs/engineering/` and never overwrites existing files.
  - `lokkit docs check` exits non-zero on errors, for CI. `--check` makes it read-only.
  - `lokkit docs update` rebuilds the ADR index and pointer blocks.
- **No commands touch Lokkit's state:** no plans, Builds, commits or ticks.
- **Agents use the CLI's read-only check** instead of an MCP docs tool, so the MCP server keeps to plan tools.
- **The app and the CLI** call the same docs module.

**Why (assistant reasoning, accepted):**
- A docs-only CLI has no route to approval or commits (invariant 1).
- The architecture doc limits the MCP server to "plan tools only".
- An agent running `update` in a Build worktree is harmless, because Lokkit rebuilds at review anyway (W1).

**To verify:** whether `lokkit` is on `PATH` and runnable inside each agent's sandbox. If it isn't, agents rely on the app's check at review.

**Conflict flagged, not resolved:** the Brain overview lists "an npm package plus an unsigned app" as unchanged and approved. The repository's `architecture.md` lists distribution as "Deferred (not decided)". The CLI would ship in that npm package.

## Ideas for more CLI commands (assistant, 2026-12-09, not decided)

The user asked "What more could the CLI do though?"
- **More docs commands:**
  - `docs new-adr "<title>"` creates the next ADR from the template. It depends on branch 2 (numbering).
  - `docs migrate` converts `pi-docs` markers and the manifest. It depends on branch 4.
  - `docs suggest` (patch suggestions) and the design-token commands are deferred in the approved scope, so adding them would revise it.
- **Read-only Lokkit commands:**
  - `lokkit doctor` reports agent CLI versions, sandbox support and conflicts with `pi-extensions`. It was in the 2026-12-08 spec (§6.11).
  - `lokkit status` and `lokkit plans` read the plans and tracker. They depend on where state lives (architecture open decision (a)).
  - `lokkit open <path>` opens a project in the app. It needs the local channel (open decision (b)).
- **Likely needed anyway:** an entry point that agent CLIs launch for the MCP server, for example `lokkit mcp`. That's packaging, not a feature.
- **Never in the CLI:** approving a Build, committing, ticking, merging, or launching a Build agent. Invariants 1 and 4 forbid them.

### W3 — No further CLI commands in v1 (2026-12-09)

**Decision (user):** "okay fair enough", accepting the assistant's recommendation.
- **v1:** the CLI keeps the three docs commands from W2.
- **Decided in their branches:** `new-adr` in branch 2 (numbering) and `migrate` in branch 4 (markers).
- **Later candidate:** `lokkit doctor`, as an install-health question outside this interview.

## Branch 4 — compatibility with `pi-docs` (taken up out of order)

**User position (2026-12-09):** "I'm thinking aswell here that lokkit should be backwards compatible with the pi-docs." The user raised this right after W3. Branch 4 doesn't depend on branches 2 and 3, so it's taken up next.

**Evidence (assistant read of `pi-extensions` 0.16.0 on 2026-12-09, `agent/extensions/engineering-docs/`):**
- **Manifest:** `readManifest` (`filesystem.ts:44-50`) only parses the JSON. The status logic (`filesystem.ts:630-637`) treats any manifest with no missing docs as "managed". `managedBy` is never checked, so a different value wouldn't break `pi-docs`.
- **Pointer blocks:**
  - `mergeSpokeContent` (`filesystem.ts:153-169`) looks for the exact marker strings (`constants.ts:8-9`), including the text "(generated — edit docs/engineering/, not this block)".
  - If they're absent, it appends a new block. `/docs check` repairs blocks in Build or Off mode.
  - So if Lokkit renamed the markers while `pi-extensions` was still installed, `pi-docs` would add a second block to `AGENTS.md` and `CLAUDE.md`. If Lokkit kept the markers but wrote a different block body, the two tools would keep overwriting each other.
- **Decision index:** `/docs check` compares `decisions/README.md` byte for byte with its own generated output (`filesystem.ts:612-619`). Any difference in Lokkit's output would show as stale in `pi-docs`, and the two tools would keep regenerating it differently.
- **Context:** `pi-extensions` stays installed until the switchover (approved), and Lokkit's own repository is `pi-docs`-managed today.

**Levels of compatibility (assistant):**
1. **Read only:** Lokkit reads and checks `pi-docs` repositories as they are, but writes its own format.
2. **Same format on disk:** Lokkit writes exactly what `pi-docs` writes: the manifest schema, the marker strings, and a byte-identical index and pointer block. Both tools can manage the same repository without fighting.
3. **Rename and migrate:** Lokkit uses its own markers and converts `pi-docs` repositories. That conflicts with `pi-docs` while both are installed.

### W4 — Level 2: the same format on disk (2026-12-09)

**Decision (user):** "yes level 2 looks right", accepting the assistant's recommendation.
- **The shared format:** Lokkit writes exactly what `pi-docs` writes. That means the manifest schema (`version` 1, `kind` `engineering-docs`), the exact marker strings, and an index and pointer block byte-identical to `pi-docs`' output. Both tools can manage the same repository during the coexistence period.
- **Check** accepts whatever `pi-docs` accepts. It may report more, because extra warnings don't change the on-disk format.
- **`managedBy`:** Lokkit keeps whatever value a repository already has. Like `pi-docs`, it doesn't check the value.
- **Renaming the markers** waits until after the switchover. A `migrate` step that accepts both forms could do it then, so `migrate` isn't in v1. This settles the item W3 left to branch 4.

**Why (assistant reasoning, accepted):** it's the only level that's safe while `pi-extensions` stays installed, and Lokkit's own repository is `pi-docs`-managed. The cost is cosmetic: the marker comment still says "pi-docs", which is a name, not a dependency (invariant 8).

**Resolved without asking (assistant; small and reversible):**
- **Fresh `init`** writes `"managedBy": "lokkit"`. `pi-docs` ignores the value, so this stays compatible.
- **The scaffolded README** names Lokkit rather than Pi. It's a curated file, never regenerated or compared.

**Matching details to keep (assistant, from `filesystem.ts:661-691`):**
- The index is `# Decisions` plus a table of ADR, Status, Summary and Read when, generated from frontmatter.
- **Fallbacks:** `id` falls back to the filename, `status` to "Unknown", and `title` (the Summary column) to the filename.
- **Sorting:** rows are sorted by `id` with `localeCompare`.
- **Duplicate IDs:** `pi-docs` doesn't detect them, so their order follows `readdir`.

## Branch 2 — parallel Builds

- **2a. Index conflicts at merge.**
  - **Assumption (assistant), following from W1:** when a merge conflicts only in generated files (the index or pointer blocks), Lokkit rebuilds them and completes the merge.
  - When other files also conflict, the user resolves those, then Lokkit rebuilds.
  - This holds because the index is derived from the ADR files, which don't conflict when their filenames differ.
- **2b. ADR number collisions.**
  - Two Builds that each add an ADR would both pick the next number, for example ADR-0009 with different slugs.
  - Git sees two different files, so there's no conflict, but the IDs are duplicated.
  - `pi-docs` doesn't detect this (no duplicate check in `filesystem.ts`).

### W5 — ADR number collisions: detect and warn (2026-12-09)

**Decision (user):** "yes that looks good", accepting the assistant's recommendation.
- **Check** reports duplicate ADR IDs as an error, an addition that W4 allows.
- **Merges:** before completing a merge that would create a duplicate ID, Lokkit warns the user. The user renumbers by hand or in a follow-up Build.
- **No automatic renumbering,** and no change to the `ADR-NNNN` scheme.
- **`new-adr` stays out of v1.** This settles the item W3 left to branch 2.
- **2a,** rebuilding generated files to resolve merge conflicts, stands as the assumption recorded under branch 2.

**Why (assistant reasoning, accepted):**
- Collisions need two of at most three parallel Builds each adding an ADR before either merges.
- Renumbering would rewrite the filename, `id`, heading and links in content the user already reviewed.
- A "next number" command can't see other worktrees.

**Rejected:**
- automatic renumbering at merge;
- numbers reserved in plans (more machinery in the plan format);
- date-based IDs (they break the convention and W4).

## Branch 3 — ADR metadata

**Evidence (assistant read on 2026-12-09):**
- **`pi-docs` rules** (`validateADRContent`, `filesystem.ts:735-760`):
  - The required fields are `id`, `title`, `status` and `date`, each non-empty.
  - `status` must be Proposed, Active, Superseded or Deprecated.
  - `id` must match `ADR-NNNN` (four or more digits).
  - Nothing else is checked.
- **`readWhen`** is optional in `pi-docs` but fills the index's "Read when" column (`filesystem.ts:684`).
  - In `pi-extensions`, 45 of 56 ADRs have it.
  - In Lokkit's repository, all 8 ADRs have it.
- **The fuller frontmatter** (`decision`, `why`, `affects`, `consequences`, `supersedes`) appears in `pi-extensions`' own ADRs but not in Lokkit's.

### W6 — What check requires of an ADR (2026-12-09)

**Decision (user):** "yup I agree", accepting the assistant's recommendation.
- **Errors** (non-zero exit, so CI fails):
  - exactly the `pi-docs` rules: `id`, `title`, `status` and `date` present; `status` one of the four values; `id` matching `ADR-NNNN`;
  - duplicate IDs (W5).
- **Warning:** a missing `readWhen`.
- **Not checked:** the fuller frontmatter and the body sections.

**Why (assistant reasoning, accepted):**
- Matching `pi-docs`' errors keeps W4's promise that anything valid in `pi-docs` is valid in Lokkit.
- `readWhen` helps agents choose which ADR to read, but requiring it would fail 11 of the 56 `pi-extensions` ADRs.
- Body sections already vary, for example Lokkit's "To verify" sections.

**Rejected:**
- requiring `readWhen` (it breaks existing repositories);
- checking body sections (noise).

## Branch 5 — mode gates

**Context:**
- **`pi-docs`** blocks docs writes in Discuss, Plan and an unknown mode, and allows them in Build and Off. These were command-level gates inside Pi sessions.
- **In Lokkit,** invariants 2 and 3 already stop agents writing to the project in Discuss and Plan, or outside their worktree in Build. They're enforced at launch by the sandbox (ADR-0003). An agent running `lokkit docs update` or `init` runs it under that sandbox.

### W7 — No docs-write gates (2026-12-09)

**Decision (user):** "agree", accepting the assistant's recommendation.
- **No separate docs-write gates.** The sandbox (invariants 2 and 3, ADR-0003) covers agents, including an agent running the CLI.
- **User actions aren't gated:** the app's init and the CLI run from the user's own terminal.
- **The app's init** writes to the main checkout only after the user confirms the preview. Lokkit then commits only the files it created.

**Why (assistant reasoning, accepted):**
- A second gate would duplicate the sandbox. This follows the approach of dropping hooks: limits are set once at launch.
- The preview serves as the review, in the spirit of invariant 4.

**Rejected:**
- `pi-docs`-style mode gates;
- leaving init's files uncommitted, which would leave the main checkout dirty for Discuss and Plan agents.

## Proposed final understanding (assistant, 2026-12-09, awaiting the user's approval)

All five branches have working decisions (W1 to W7).

1. **Where it runs:**
   - One docs module serves both the app's main process and the CLI.
   - Lokkit rebuilds the ADR index and pointer blocks before each task's review and after merges.
   - Check runs at review and on demand, and only warns.
   - Init is offered for projects without docs. It previews, never overwrites, and commits only its own files after confirmation.
   - The MCP server writes no project files and has no docs tool.
2. **CLI in v1:**
   - `lokkit docs init`, `lokkit docs check` (with `--check`, non-zero on errors) and `lokkit docs update`;
   - docs-only, with nothing that touches Lokkit's state;
   - agents use the read-only check;
   - no other commands; `doctor` is a later candidate.
3. **Compatibility with `pi-docs`:**
   - The same format on disk: manifest schema, marker strings, and a byte-identical index and pointer block.
   - An existing `managedBy` is kept. A fresh init writes `"lokkit"`, and the README names Lokkit.
   - Renaming the markers, with a `migrate` step, waits until after the switchover.
4. **Parallel Builds:**
   - A merge conflict only in generated files is resolved by rebuilding (assumption 2a).
   - Duplicate ADR IDs are a check error and a merge warning. The user fixes them.
   - There's no automatic renumbering and no `new-adr`.
5. **ADR checks:**
   - Errors are the `pi-docs` rules plus duplicate IDs.
   - A missing `readWhen` is a warning.
   - Nothing else is checked.
6. **No docs-write gates:** the sandbox covers agents.

**Unresolved and to verify:**
- **The CLI in the sandbox:** is `lokkit` on `PATH` and runnable inside each agent's sandbox (W2)?
- **The agent's pause:** is the agent really paused while Lokkit rebuilds in its worktree (invariant 5; ADR-0005's To verify)? Mitigation: Lokkit owns the generated files.
- **Byte-identical output:** `pi-docs` sorts with `localeCompare`, which may vary by locale or runtime. Duplicate-ID order follows `readdir`.
- **Distribution:** the Brain overview says npm plus an unsigned app is approved. The repository's `architecture.md` says "Deferred (not decided)".

**Provisional assumption:** 2a, rebuilding to resolve merge conflicts limited to generated files.

**Proposed validation (assistant):**
- **Golden tests:** Lokkit's and `pi-docs`' generators produce byte-identical indexes and pointer blocks on the same fixtures, including `pi-extensions`' 56 ADRs and Lokkit's repository. Each tool's check passes on a repository the other wrote.
- **A sandbox test:** `lokkit docs update` run by a Discuss or Plan agent fails to write to the project.
- **Merge tests:**
  - Two worktrees adding different ADRs merge cleanly after the rebuild.
  - Two worktrees adding the same number trigger the check error and the merge warning.

**On approval:**
- Add these conclusions to Lokkit — engineering docs (Brain: projects/lokkit/engineering-docs.md), replacing its open questions with links to this record.
- Mark this record finalized.
- The software spec and Lokkit's repository aren't changed without a separate request.

## Verification of the open items (2026-12-09)

The user asked to "resolve the things to verify" before approving. The assistant ran local tests in a scratch folder and fetched official docs.

### 1. The CLI inside each agent's sandbox: verified for Codex, documented for Claude

**Evidence:** [Helper CLIs inside the agents' sandboxes](research/agent-sandboxing-without-hooks.md#helper-clis-inside-the-agents-sandboxes-and-mcp-tool-timeouts-2026-12-09).
- **Codex 0.172.0, tested firsthand:**
  - Under `:read-only`, a test CLI outside the project was found on the inherited `PATH`, ran and read the docs, but its write failed with `EPERM`.
  - Under `:workspace`, it wrote in the worktree, and `.git` stayed read-only.
- **Claude Code, from the docs:** sandboxed commands can read most of the machine and inherit Claude Code's environment. Running programs outside the working directory isn't stated.

**Resolved without asking (assistant; small and reversible):** Lokkit puts the CLI's absolute path in each mode's prompt, so the agents don't depend on `PATH` or Codex's environment filtering.

**Still to test:** a live Claude Code run. It belongs with ADR-0003's prototype, which must test write denial in Discuss and Plan anyway.

### 2. Rebuilding while the agent waits: the pause can't be guaranteed

- **Reported defaults** (from summarized pages, not verified verbatim): Claude Code's MCP tool timeout is "about 28 hours" (`MCP_TOOL_TIMEOUT`), and Codex's `tool_timeout_sec` is 60 seconds per server. Lokkit could raise Codex's at launch with `-c`.
- **Inference (assistant):** even with a long timeout, the agent isn't guaranteed to stay paused.
  - The user can interrupt a waiting tool call in the terminal.
  - Claude can issue several tool calls in one turn.
  - So W1 shouldn't rely on the pause.

### 3. A byte-identical index: holds for repositories that pass check

- **Tested (assistant, Node 25.8.2):** sorting valid IDs (`ADR-` plus digits, 124 IDs including `ADR-9999` and `ADR-10000`) with `localeCompare` gave plain byte order in all 16 locales tried. It did the same with the process locale set to Turkish or Danish.
- **Where order can differ:** when an `id` is missing or duplicated, the `pi-docs` comparator returns 0, so the order follows `readdir`. Both cases are check errors (W5, W6).
- **Conclusion for the design:** the output is identical for every repository that passes check. A repository that already has check errors may get a differently ordered index. Record that as a trap.

### 4. The distribution conflict: the user's call

The Brain overview and the repository's `architecture.md` disagree. This can't be resolved by research.
- **Inference (assistant):** the CLI exists either way. An npm package or the app (for example an "install command" action) could ship it, so the docs design doesn't depend on this.

### Assumption 2a: verified

**Tested (assistant, git, a scratch repository):** two branches each added an ADR and regenerated an index in the `pi-docs` format.
- **Different numbers:** the second merge conflicted only in `decisions/README.md`. Regenerating it and continuing completed the merge with all three rows.
- **The same number:** both `ADR-0004-*.md` files landed, and only the index conflicted. Rebuilding would list ADR-0004 twice, which W5's duplicate check reports.

### W8 — Commit only what was reviewed (2026-12-09)

**Decision (user):** "yes", accepting the assistant's recommendation for V2.
- **When preparing a task's review,** Lokkit rebuilds the generated files.
- **When the user accepts,** Lokkit commits only if the worktree still matches what was reviewed. If anything changed, it prepares the review again.
- **This refines W1:** the rebuild no longer depends on the agent staying paused.

**Why (assistant reasoning, accepted):**
- The pause can't be guaranteed: the user can interrupt the agent, and Claude can make parallel tool calls (verification item 2).
- The match check protects every commit, not just the docs, in line with invariant 4.

**Rejected:** relying on the MCP call blocking, with longer timeouts.

**Beyond this interview:** the same check would strengthen ADR-0005's review loop in general. Changing ADR-0005 is the user's call in the repository.

### W9 — Distribution stands as approved (2026-12-09)

**Decision (user):** "yup", accepting the assistant's recommendation for V4.
- **The approved decision stands:** an npm package plus an unsigned app, as recorded in the Brain overview, the T3 interview and the repository's `docs/Overview.md:101`.
- **The repository's `architecture.md:59`** is treated as a drafting slip. The user would fix it there.
- **For the docs design:** `lokkit docs` ships in the npm package, and the app calls the same module.

## Revised final understanding (assistant, 2026-12-09, awaiting the user's approval)

This supersedes the earlier "Proposed final understanding" above, which is kept for history.

1. **Where it runs (W1, refined by W8):**
   - One docs module serves both the app's main process and the CLI.
   - Lokkit rebuilds the ADR index and pointer blocks when it prepares a task's review. When the user accepts, it commits only if the worktree still matches what was reviewed. Otherwise it shows the review again.
   - Lokkit rebuilds again after merges.
   - Check runs at review and on demand, and only warns.
   - Init is offered for projects without docs. It previews, never overwrites, and commits only its own files after confirmation (W7).
   - The MCP server writes no project files and has no docs tool.
2. **CLI in v1 (W2, W3, W9):**
   - `lokkit docs init`, `lokkit docs check` (with `--check`, non-zero on errors) and `lokkit docs update`. Docs-only.
   - Shipped in the npm package.
   - Agents run the read-only check, using the absolute path Lokkit puts in each mode's prompt.
   - No other commands. `doctor` is a later candidate.
3. **Compatibility with `pi-docs` (W4):**
   - The same format on disk: manifest schema, marker strings, and a byte-identical index and pointer block.
   - An existing `managedBy` is kept. A fresh init writes `"lokkit"`, and the README names Lokkit.
   - Renaming the markers, with a `migrate` step, waits until after the switchover.
   - The identical-output guarantee holds for repositories that pass check. A repository with missing or duplicate IDs may get a different row order, which goes on record as a trap.
4. **Parallel Builds (W5; 2a verified):**
   - A merge conflict only in generated files is resolved by rebuilding.
   - Duplicate ADR IDs are a check error and a merge warning. The user fixes them.
   - There's no automatic renumbering and no `new-adr`.
5. **ADR checks (W6):**
   - Errors are the `pi-docs` rules plus duplicate IDs.
   - A missing `readWhen` is a warning.
   - Nothing else is checked.
6. **No docs-write gates (W7):** the sandbox covers agents.

**Remaining uncertainty:** a live Claude Code test of the CLI under its sandbox. It's documented but not tested, and belongs with ADR-0003's prototype.

**Reported facts that no longer carry weight:**
- the MCP timeout defaults, because W8 removed the dependence;
- Codex's environment-policy default, because the absolute path removed it.

**Proposed validation:**
- **Golden tests:** byte-identical indexes and pointer blocks against `pi-docs` on `pi-extensions`' 56 ADRs and Lokkit's repository, and each tool's check passes on the other's output.
- **Sandbox tests in both agents:** a Discuss or Plan agent's `lokkit docs update` fails to write, and its read-only check runs. Codex already passed this with a test CLI.
- **Merge tests:**
  - different ADR numbers merge cleanly after the rebuild;
  - the same number triggers the error and the warning.
- **A review-match test:** a change to the worktree after the review is prepared causes the review to be shown again, not a commit.

**On approval:**
- Add these conclusions to Lokkit — engineering docs (Brain: projects/lokkit/engineering-docs.md), replacing its open questions with a summary and a link here.
- Mark this record finalized.
- No changes to the software spec or Lokkit's repository without a separate request.

## Disposition

- **Approved (2026-12-09):** the user replied "approved" to the revised final understanding above.
- **Integrated into:**
  - the Design section of Lokkit — engineering docs (Brain: projects/lokkit/engineering-docs.md), where the open questions were replaced by resolved ones;
  - a pointer in the [overview's v1 scope](Overview.md#v1-scope).
- **Not changed:** the software spec and Lokkit's repository. Two items are for the user there: the `architecture.md` distribution slip (W9), and possibly the review-match check for ADR-0005 (W8).
- **No open decisions remain** in this interview.
