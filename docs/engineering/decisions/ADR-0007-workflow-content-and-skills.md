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
  - **Not ported yet:** `PLAN_FRONTEND_PROMPT`, `PLAN_DESIGN_DIRECTION_PROMPT` and `PLAN_REFERENCE_PROMPT` (frontend rules and skills, M5). Caveman mode, a Pi preference, isn't ported.
  - **Changed for the app:** Plan prints the plan in the conversation, because Lokkit can't save plans until M3. Since 2026-12-10 the Plan prompt also says that a conversation begun in Discuss was switched by Lokkit (finding R1), and Codex · Discuss combines both prompts ([ADR-0012](ADR-0012-discuss-to-plan-by-resume-relaunch.md)).
  - **Saving through Lokkit's tools** (M3, 2026-12-10, commit d964f98):
    - Plan starts by calling `get_notes`, with `thread: "all"` for the whole project, and `list_plans` when the user refers to an earlier plan.
    - It runs `check_plan` and fixes every error, prints the plan, asks, and calls `save_plan` only after the user confirms.
    - Discuss and Plan record confirmed requirements, decisions and the like with `add_notes`.
    - The plan template's save line names `save_plan`.
    - The "can't save plans yet" text is gone.
    - The prompt test in `src/app/main/policy.test.ts` checks these tool names.
    - Live: [live-session checklist](../../checklists/live-sessions.md) §9.2 P1–P6 and X1.
  - Skills stay in M5.
- **Plan template:** port it unchanged: Sections 1–5, the task format (Given/When/Then, NFRs, Verification Gate, Checkpoint, Files, Findings), the `[LOAD-BEARING]` prefix, skill tags, docs tags and the Definition of Done. Only two things change: saving calls Lokkit's save tool after the user confirms, and progress lives in Lokkit's tracker.
- **Docs tags:** a docs tag without an area, such as a bare `[DOCS]`, is invalid. A decisions-area tag also needs an ADR action: new, update or supersede.
- **Frontend design rules:**
  - Plan stays read-only. It freezes a Frontend Component Spec for each component task, schedules design docs and tokens first, and follows the `impeccable` Direction playbook for redesigns.
  - Build implements specs literally and checks each specified viewport and state with screenshots, using `playwright-cli`, which the user installs separately.
  - When Build can't check, it ticks with `unverified: <reason>` and never claims a pass.
- **Skills:** all 23 `pi-extensions` skills ship with `THIRD_PARTY_NOTICES.md` (MIT and Apache-2.0).
  - Every Pi-specific section is rewritten for Lokkit.
  - `web-debug` uses `playwright-cli` only.
  - `worker-orchestration` uses each agent's own subagents.
  - `grill-with-docs` drops the Pi note tools (`discussion_notes`, `capture_note`).
- **Loading:** Claude loads the skills through `--plugin-dir`. Codex loads them from the user-level Codex skills location, unless the prototype finds a better route.

## To verify

Milestones are in the [roadmap](../../roadmap.md).

- How Codex can load Lokkit's skills without its app-server. No CLI flag or config key was found. A Lokkit-managed `CODEX_HOME` is an alternative, but it would need its own login. → M5, row 18
- The directory format `--plugin-dir` expects. → M5, row 19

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
- `src/app/main/policy.ts`

## Consequences

- Good: users keep the workflow and design rules they already use with `pi-extensions`.
- Good: Claude gets the skills without any change to the user's own settings.
- Bad/risk: installing skills in the user-level Codex location touches the user's Codex setup, and names may clash with `pi-extensions` skill links until the switchover.
- Bad/risk: design verification is guidance in a prompt, not enforced proof.
- Bad/risk: `playwright-cli` is a manual install.

## Read when

- changing a mode prompt or the plan template
- changing docs-tag or frontend design rules
- adding, removing or rewriting a bundled skill, or changing how agents load skills

## Supersedes

- None.
