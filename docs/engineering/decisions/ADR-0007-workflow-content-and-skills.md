---
id: ADR-0007
title: Lokkit ships the ported workflow prompts, plan template, frontend design rules and all 23 skills
status: Active
date: 2026-12-09
readWhen: changing a mode prompt, the plan template, docs-tag or frontend design rules, or the bundled skills and how agents load them
---

# ADR-0007: Lokkit ships the ported workflow prompts, plan template, frontend design rules and all 23 skills

## Decision

- **Prompts:** port the `pi-extensions` Discuss, Plan and Build prompts, with Pi tool names replaced by Lokkit's MCP tools ([ADR-0006](ADR-0006-plans-tracker-and-mcp-plan-tools.md)) and each agent's own tools. Docs instructions in the prompts follow [ADR-0009](ADR-0009-engineering-docs-module-and-cli.md).
  - **Ported in M2** (2026-12-09, commit 18a314f): `src/app/prompts/discuss.md`, `plan.md` and `plan-template.md`, from `pi-extensions` 5a5789d. The sources are `DISCUSS_PROMPT` and `PLAN_BASE_PROMPT` in `agent/extensions/workflow-modes/index.ts`, `QUESTION_TOOL_PROMPT` in `caveman.ts`, and `plan-template.md`.
  - **Removed in the port:** the Pi tools and paths (`ccc_search`, `discussion_notes`, `recall_memory`, `/mode`, the template's `impeccable` path), the rules for running without a sandbox, and the `impeccable` critique line. A test in `src/app/main/policy.test.ts` checks that no Pi tool, skill or path remains.
  - **Ported in M5 plan A** (2026-12-12), from the same commit's `workflow-modes/index.ts`:
    - `PLAN_FRONTEND_PROMPT`, `PLAN_DESIGN_DIRECTION_PROMPT` and `PLAN_REFERENCE_PROMPT` into `plan.md`, with paths given as "the `impeccable` skill and its `references/direction.md`". The reference rule always appears, phrased "when `docs/design/reference/` exists".
    - `BUILD_FRONTEND_VERIFICATION_PROMPT`, `BUILD_DESIGN_AWARE_PROMPT` and `BUILD_REFERENCE_PROMPT` into `build.md`, in place of its one-line frontend rule. A wrong or missing spec becomes `propose_plan_change`, the prototype pick `needs_user`, and the Pi browser lines are dropped.
    - `discuss.md` again says to critique shared designs with the `impeccable` skill, and `plan-template.md`'s Skill Tags section tags tasks with Lokkit's skill names.
    - The prompt test in `src/app/main/policy.test.ts` no longer bans `impeccable` and `SKILL.md`, still bans every Pi tool, path and the word Pi, and checks that each skill a prompt names exists in `src/app/plugin/skills/`.
  - Caveman mode, a Pi preference, isn't ported.
  - **Changed for the app:** Plan prints the plan in the conversation, because Lokkit can't save plans until M3. Since 2026-12-10 the Plan prompt also says that a conversation begun in Discuss was switched by Lokkit (finding R1), and Codex · Discuss combines both prompts ([ADR-0012](ADR-0012-discuss-to-plan-by-resume-relaunch.md)).
  - **Saving through Lokkit's tools** (M3, 2026-12-10, commit d964f98):
    - Plan starts by calling `get_notes`, with `thread: "all"` for the whole project, and `list_plans` when the user refers to an earlier plan.
    - It runs `check_plan` and fixes every error, prints the plan, asks, and calls `save_plan` only after the user confirms.
    - Discuss and Plan record confirmed requirements, decisions and the like with `add_notes`.
    - The plan template's save line names `save_plan`.
    - The "can't save plans yet" text is gone.
    - The prompt test in `src/app/main/policy.test.ts` checks these tool names.
    - Live: [live-session checklist](../../checklists/live-sessions.md) §9.2 P1–P6 and X1.
- **Plan template:** port it unchanged: Sections 1–5, the task format (Given/When/Then, NFRs, Verification Gate, Checkpoint, Files, Findings), the `[LOAD-BEARING]` prefix, skill tags, docs tags and the Definition of Done. Only two things change: saving calls Lokkit's save tool after the user confirms, and progress lives in Lokkit's tracker.
- **Docs tags:** a docs tag without an area, such as a bare `[DOCS]`, is invalid. A decisions-area tag also needs an ADR action: new, update or supersede.
- **Frontend design rules:**
  - Plan stays read-only. It freezes a Frontend Component Spec for each component task, schedules design docs and tokens first, and follows the `impeccable` Direction playbook for redesigns.
  - Build implements specs literally and checks each specified viewport and state with screenshots, using `playwright-cli`, which the user installs separately.
  - When Build can't check, it ticks with `unverified: <reason>` and never claims a pass.
  - **Until the Build limits change, every frontend check happens at the user's review** (user, 2026-12-12). Under today's Build limits neither CLI can serve a page or start a browser ([live-session checklist](../../checklists/live-sessions.md) §12.1b (b)), and the user chose not to loosen them. So `build.md` says Lokkit's Build sandbox blocks local servers and browsers today: a frontend task ticks with a summary that starts `unverified: <reason>`, and the visual check is the user's, at the spec's viewports.
- **Skills:** all 23 `pi-extensions` skills ship in `src/app/plugin/skills/`, copied from `pi-extensions` 5a5789d with `THIRD_PARTY_NOTICES.md` (MIT and Apache-2.0; M5 plan A, 2026-12-12).
  - Every Pi-specific section is rewritten for Lokkit: "Pi workflow" sections became "Lokkit workflow", "ask for a Plan update" became `propose_plan_change`, and a stop in Build became `needs_user`. The notices keep their provenance and add a "Modified by Lokkit" line per skill.
  - `web-debug` and `playwright-cli` use `playwright-cli` only, never install it or a browser, and say a Build ticks `unverified: <reason>` while its sandbox blocks browsers.
  - `worker-orchestration` uses each CLI's own subagent tool, or works through slices in order when there's none.
  - `grill-with-docs` drops the Pi note tools (`discussion_notes`, `capture_note`). Its notes go to Lokkit's `add_notes` when that tool is there, otherwise to the chat. In Discuss and Plan it proposes `CONTEXT.md` or ADR changes as docs-tagged plan tasks; in Build it writes them as the plan says. It prefers the project's `docs/engineering/` when that exists.
  - **No `allowed-tools`** in any of Lokkit's SKILL.md files: a skill with it makes a read-only session ask before each use, and it can't bring back tools the launch leaves out (§12.1b (c)).
  - `src/app/main/skills.test.ts` checks the 23 folders, their front matter, the missing `allowed-tools`, that relative links resolve, that the plugin folder holds only `.claude-plugin/plugin.json` and `skills/`, and that no Pi text is left outside the notices.
- **Loading** (M5 plan A, 2026-12-12; rows 18 and 19). Nothing is installed in the user's Claude or Codex setup.
  - **Claude Code:** every launch carries `--plugin-dir <src/app/plugin>`, whose `plugin.json` names the plugin `lokkit`, so the skills are `lokkit:<name>` and can't clash with the user's own. `Skill` is in Discuss and Plan's `--tools` list (`CLAUDE_READ_ONLY_TOOLS`), with Edit, Write and NotebookEdit still left out.
  - **Codex:** no flag or config key points Codex at another skills folder (§12.1 X18a). Instead, each mode's prompt ends with an index of the 23 skills, each with its description and the absolute path of its SKILL.md, and tells the agent to read that file before using one. Both Codex launches can read those files (§12.1b A1, A2).
  - **Both prompts** say to use Lokkit's skills rather than same-named skills from elsewhere, and to tag plan tasks with bare skill names. Claude's names each SKILL.md's path as a fallback when its Skill tool isn't there.
    - **Exception since M11b** (2026-12-21, [ADR-0034](ADR-0034-skills-and-lokkit-objects-in-a-message.md)): a skill the user picks from the Composer's `/` list is sent as that exact copy, whatever its source. The rule above still steers the agent when it chooses a skill itself.
  - `readSkills` in `src/app/main/policy.ts` reads the skills' front matter once at app start. A missing or invalid SKILL.md refuses every launch with a message that names the file.
  - Run from source until M6, so `main.ts` finds the plugin folder at `../../src/app/plugin` from `out/main/`. M6's packaging must ship it unpacked.

**Amended 2026-12-31 (decided with the user): a rule for when a test is written.**

- **Skill:** Lokkit ships a 24th skill, `writing-tests`, adapted from tests-diet (`https://github.com/arthurfiorette/tests-diet`, MIT, commit `b9c0226`) and not from `pi-extensions`. Its notice is in `THIRD_PARTY_NOTICES.md`. Where this ADR says 23, it means the `pi-extensions` skills.
- **Prompts:** `build.md` has a Build read the skill before it adds, changes or deletes a test. `plan-template.md` asks for the costly, silent behaviors and the one test that guards each, never a coverage percentage, and accepts "None", with the reason, as a complete tests step.
- **Verification:** non-trivial logic is still verified before `task_done`. An existing test or check that runs it counts, and so does a check run once and not kept. When it gets no new test, the task's summary says why in one line.
- **Why:** agents wrote tests that only repeated the code, because the template asked for coverage and nothing said when not to write a test. The change applies in every project Lokkit is used on.

## To verify

Milestones are in the [roadmap](../../roadmap.md).

- How Codex can load Lokkit's skills without its app-server. → M5, row 18. **Settled:** no launch-flag route exists (§12.1 X18a), and Codex reads a SKILL.md by absolute path in Discuss and Build (§12.1b A1, A2), so Lokkit indexes its skills in the prompt and installs nothing. **Verified live** in the final app: a Codex · Discuss session lists the 23 skills from the index and reads one by its path (§12.4, §12.7).
- The directory format `--plugin-dir` expects. → M5, row 19. **Verified:** a folder holding `.claude-plugin/plugin.json` and `skills/<name>/SKILL.md`, its skills named `<plugin>:<skill>`, usable only with `Skill` in `--tools` (§12.1 P19a–P19d). **Verified live** in the final app: `/skills` lists the `lokkit:*` skills and `Skill(lokkit:…)` loads one with no prompt in Discuss (§12.4, §12.7).
- Whether Claude's `Skill` tool is usable in a Build under `dontAsk`. Still unprobed after M5: the drive checked `Skill` in Discuss only (§12.4). The Build prompt gives each SKILL.md's path as a fallback.

## Why

- The discuss → plan → build workflow is the core the user wants to keep (`docs/Overview.md`, Purpose). Its prompts, template and rules are proven in `pi-extensions`:
  - `~/Documents/Projects/pi-extensions/docs/engineering/decisions/ADR-0049-plan-owned-frontend-specs-and-design-mode-removal.md`: Plan owns frontend specs, and Build implements and verifies them;
  - `.../ADR-0050-bundled-design-skills-and-harness-export.md`: 23 bundled Markdown skills with pinned provenance and licences;
  - `.../ADR-0053-redesign-precedence-and-creative-design-direction.md`: redesign precedence and the Direction playbook.
- Shipping all 23 skills with the design rules was approved for v1 (`docs/Overview.md`, v1 scope).

## Affects

Docs:

- `docs/engineering/architecture.md`
- `docs/engineering/invariants.md`
- `docs/Overview.md`

Code:

- `src/app/prompts/discuss.md`
- `src/app/prompts/plan.md`
- `src/app/prompts/plan-template.md`
- `src/app/prompts/build.md`
- `src/app/plugin/` (the plugin and its skills)
- `src/app/main/policy.ts` (`readSkills`, `skillsSection`, `launchPrompt`, `CLAUDE_READ_ONLY_TOOLS`)
- `src/app/main/sessions.ts`
- `src/app/main/main.ts`
- `src/app/main/skills.test.ts`

## Consequences

- Good: users keep the workflow and design rules they already use with `pi-extensions`.
- Good: both CLIs get the skills without any change to the user's own settings.
- Bad/risk: the user's `~/.claude/skills` and `~/.codex/skills` hold `pi-extensions` skills with the same 23 names. Claude's copies are namespaced `lokkit:`; Codex's are told apart only by the prompt's instruction ([traps](../traps.md)).
- Bad/risk: Codex reads a skill only if the agent follows the index; nothing loads it for it.
- Bad/risk: until the Build limits change, no frontend task is checked in a browser during its Build.
- Bad/risk: design verification is guidance in a prompt, not enforced proof.
- Bad/risk: `playwright-cli` is a manual install.

## Read when

- changing a mode prompt or the plan template
- changing docs-tag or frontend design rules
- adding, removing or rewriting a bundled skill, or changing how agents load skills

## Supersedes

- None.
