## Dev-workflow

The code so far is the `lokkit docs` CLI and its docs module (M1), plus the M0 spike.

### Lokkit (`src/`)

- **Node:** the first `node` on PATH must be 22.18 or newer. Homebrew's Node 25.8.2 (`/opt/homebrew/bin/node`) works; `/usr/local/bin/node` 22.17.0 doesn't ([traps](traps.md)). `node -p process.features.typescript` prints `strip` on a Node that can run the code.
- **Setup:** `npm install`. It installs the two dev dependencies, `typescript` and `@types/node`.
- **Tests:** `npm test` runs `src/**/*.test.ts`, `test/**/*.test.ts` and the spike's tests. None of them starts an agent or reads Pi.
- **Typecheck:** `npm run typecheck` (`tsc`, no output files).
- **Running the CLI from source**, from the folder of the repository you want to work on:
  - `node <path-to-lokkit>/src/cli/lokkit.ts docs <init [--dry-run]|check|update>`;
  - or `npm link` in this repository, then `lokkit docs …` anywhere. This worked on 2026-12-09 with Node 25.8.2. `npm unlink -g lokkit` removes it.
- **Golden fixtures** (roadmap rows 12–13):
  - `npx --yes tsx scripts/pi-docs-goldens.ts ~/Documents/Projects/pi-extensions` regenerates `test/fixtures/` from `pi-docs`' own output, then runs `pi-docs`' check on what Lokkit writes. It prints PASS or FAIL per check and exits 1 on any FAIL.
  - Re-run it after `pi-extensions` changes its docs or `pi-docs`, commit the new fixtures, and run `npm test`.
  - It reads `pi-extensions` and writes only under `test/fixtures/` and temp folders. `npm test` never runs it ([invariant 8](invariants.md)).

### M0 launch-limits spike (`spike/m0/`)

A dev-only launcher, not shipped, that checks the launch limits in [ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md) against the installed Claude Code and Codex. It has no dependencies; it was run with Node 25.8.2.

- **Run it in a plain terminal** (Terminal.app), not cmux, Claude Code or Pi ([traps](traps.md)). Commands run from the repo root.
- **Commands:**
  - `node spike/m0/launch.mjs setup` creates `~/.lokkit-spike`: a fixture repo, worktrees `build-1` and `build-2`, and canary hooks.
  - `node spike/m0/launch.mjs setup --reset` deletes `~/.lokkit-spike`, and nothing else, then creates it again.
  - `node spike/m0/launch.mjs print <claude|codex> <discuss|plan|build> [--probe] [--fallback <name>]...` prints the binary, version, folder, flags and settings without starting anything.
  - `node spike/m0/launch.mjs run …`, with the same arguments, prints the same and then starts the CLI interactively. Only you start sessions; nothing runs an agent headlessly ([invariant 6](invariants.md)).
  - `node spike/m0/launch.mjs check` runs the checks that need no model session: `claude auth status`, `codex features list`, `codex mcp list` and `codex sandbox`.
- **`--probe`** tells the agent to attempt forbidden actions when asked, so the limits, not the agent's restraint, are what get tested.
- **`--fallback <name>`** adds a route that replaced a failed one. The names are in `FALLBACKS` in `launch.mjs` and in §6 of `spike/m0/CHECKLIST.md`. The launcher refuses a fallback in a mode where it does nothing. To launch with every route ADR-0003 records:
  - Claude: `--fallback claude-mcp --fallback claude-mcp-block`, plus `--fallback claude-bash` in Build.
  - Codex: `--fallback codex-memories --fallback codex-mcp-approve --fallback codex-tui-claim`, plus `--fallback codex-ro-temp` in Discuss and Plan. `--disable multi_agent` isn't in the spike launcher (roadmap row 26).
- **Tests:** `node --test 'spike/m0/**/*.test.mjs'`. They need no model session.
- **After a Claude Code or Codex update:**
  - Re-run `check`.
  - Run a short session per CLI; checklist section 2.6d is the template.
  - Record the version the session shows ([ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md), CLI updates).
- **Evidence** goes in `spike/m0/CHECKLIST.md`, quoted from the terminal. Leave out account emails, org names, session ids, tokens and the home folder's username.
