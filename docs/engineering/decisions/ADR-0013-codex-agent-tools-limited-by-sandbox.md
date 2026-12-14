---
id: ADR-0013
title: Codex's agent-spawning tools stay on in Discuss and Plan, and its sandbox limits the agents they start
status: Superseded
date: 2026-12-10
readWhen: changing Codex's launch flags or permissions profile; designing Build for Codex or anything about sub-agents; upgrading Codex
---

# ADR-0013: Codex's agent-spawning tools stay on in Discuss and Plan, and its sandbox limits the agents they start

> **Superseded on 2026-12-14 by [ADR-0022](ADR-0022-full-access-except-lokkits-app-data-folder.md).** With full access there is no `lokkit_ro` profile; a spawned agent runs under the same data-folder rule as its parent. The text below is kept as the record of the earlier design.

## Decision

- Lokkit doesn't try to remove Codex's `collaboration` tools (`spawn_agent` and five others). In Discuss and Plan, the `lokkit_ro` permissions profile limits a spawned agent as it limits its parent: no project writes, and temp folders writable.
- Lokkit keeps passing `--disable multi_agent`, which turns off only the deprecated v1 feature.
- This replaces only [ADR-0003](ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md)'s claim that `--disable multi_agent` removes the agent-spawning tools. The rest of ADR-0003 stands.
- **Build:** whether an agent spawned by a Build agent counts as a second writer in its worktree ([invariant 5](../invariants.md)) is decided in M4, before Codex runs Build in Lokkit. Claude's subagents raise the same question.
- After each Codex update, the live-session checklist re-checks a spawned agent's writes (§4.6, LTP3).

## Why

- Row 26 failed on Codex 0.175.0. The `collaboration` group and all six agent tools were offered, and Codex's log shows them sent to the model with `multi_agent_version: v2` (LXD8). `multi_agent_v2` already reads false under Lokkit's flags, so no tested flag removes them.
- With Lokkit's exact Codex · Discuss launch and a neutral prompt, a spawned sub-agent's project write was denied (`Operation not permitted`) and its temp writes worked (LTP3). So [invariant 2](../invariants.md) holds with the tools on.
- ADR-0003 asks for a superseding ADR when a check fails. On 2026-12-10 the user chose to write it now, superseding only the `multi_agent` item.
- The sandbox is already the limit ADR-0003 relies on for everything else an agent runs.
- Evidence: [live-session checklist](../../checklists/live-sessions.md), PF3, LXD8, §4.6 and §7 row 26.

## Affects

Docs:

- `docs/engineering/decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md`
- `docs/engineering/traps.md`
- `docs/checklists/live-sessions.md`
- `docs/roadmap.md`

Code:

- `src/app/main/policy.ts`

## Consequences

- Good: for spawned agents too, invariant 2 rests on the operating system's sandbox rather than on a missing tool.
- Bad/risk: a Discuss or Plan agent can start sub-agents. They use the user's Codex usage, and can read whatever the user can read.
- Bad/risk: Codex's limits now depend on spawned agents inheriting `lokkit_ro`. An update could change that; the §4.6 re-run checks it.
- Bad/risk: in Build, a spawned agent may write in the same worktree as its parent (M4).

## Read when

- changing Codex's launch flags or permissions profile
- designing Build for Codex, or anything about sub-agents
- upgrading Codex

## Supersedes

- [ADR-0003](ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md), in part: only its `--disable multi_agent` item and its row 26 question. ADR-0003 stays Active.
