# Structured Plan Template

When the user confirms the approach and asks you to produce the final plan, follow this structure exactly. Write it once, as the `text` of Lokkit's `save_plan` tool: Lokkit shows it to the user in the conversation, so don't print it there or write it to a file.

---

## Section 1 — Non-Functional Requirements

List the quality constraints that apply across all tasks for this feature. Cover:

- **Performance:** Response time targets, throughput expectations
- **Security:** Auth requirements, data validation, sensitive data handling
- **Reliability:** Error handling expectations, retry behavior, uptime requirements
- **Scalability:** Load assumptions, concurrency constraints
- **Usability:** Accessibility standards, loading state expectations

Be specific and measurable — replace vague terms like "fast" or "secure" with quantifiable targets.

---

## Section 2 — Success Metrics

How success will be measured after implementation:

- **Functional:** Feature works end-to-end without errors
- **Performance:** NFR benchmarks met under expected load
- **Quality:** The behaviors that would be costly and silent if broken, each with the one test that guards it. Never a coverage percentage
- **Business:** User-facing outcomes tied to the feature

---

## Section 3 — Risks and Assumptions

Surface unknowns before coding begins. Group under **Assumptions** and **Risks** subheadings. For each, include the mitigation or validation approach.

---

## Section 3.5 — Context Package

Files, schemas, and existing code that must be loaded into context before starting each task cluster:

- **Database tasks:** Relevant migration files, current schema, query files
- **Backend tasks:** Existing service interfaces, handler signatures, middleware
- **Frontend tasks:** Existing component tree, API client types, relevant hooks
- **All tasks:** Any third-party API contracts, relevant config files

Do not begin a task without confirming this context is present.

---

## Section 4 — Tasks

Unchecked top-level task checkboxes become Lokkit's task tracker when the plan is saved. Build progress lives in Lokkit's tracker; do not edit plan checkboxes to record progress. Keep tasks atomic, implementation-ready, ordered by implementation sequence:

0. Design inputs whenever design docs or tokens change, in order: snapshot of out-of-repo files, optional prototype and the user's pick, then design docs and tokens (`docs/design/`, manifest `tokenFiles`); implementation inputs, never end-of-plan write-back
1. Database migrations
2. Backend service and handler
3. Frontend components and API integration
4. Tests, only those that pass the bar in the `writing-tests` skill. Name the mistake each one catches. "None", with the reason, is a complete answer

### Task Format

```
- [ ] Task description (Use Skill: [skill])
  - **Given** [precondition] **When** [action] **Then** [expected outcome]
  - **NFRs:** [task-specific constraints, or "See Section 1"]
  - **Verification Gate:** [what must be manually confirmed before proceeding to the next task]
  - **Checkpoint:** Commit before starting the next task — do not batch commits across tasks
  - **Files:** [target files/globs — advisory hint for Build slicing; omit if unknown]
  - **Findings:** [rework tasks only: the approved review finding ids this task fixes, e.g. F1, F3]
```

The Files hint is advisory input for Build slicing, never ownership. A **Findings** line links a rework task to the approved review findings it fixes; a finding can be resolved only by a commit ticked on a task that cites it.

Prefix a task title with `[LOAD-BEARING]` (before any docs tags) when a mistake would break a must-not-break invariant, a security or data-safety boundary, or behavior later tasks build on. Build restates its invariants before editing, runs the full suite, and verifies each invariant before commit.

### Redesign target
When the user confirms a redesign, record once for this plan:

- Inputs: file paths and/or described changes
- Screens in scope:
- Snapshot: `docs/design/reference/<slug>/` for out-of-repo files
- Chosen direction: (or "pending prototype pick")

Plan only; do not write files.

### Frontend Component Spec
Include this contract in every frontend component task. No code skeletons.

- File path:
- Base component: reuse <X> | restyle <X> | replace <X> | new
- Design delta (redesign): before → after per visual property, or unchanged (reason)
- Props/types:
- Variants:
- States: default, hover, focus-visible, active, disabled, loading, empty, error
- Tokens (by name):
- Layout per breakpoint:
- Motion: token, trigger, `prefers-reduced-motion`
- Accessibility: role, keyboard, aria
- Verification viewports: 375, 768, 1280 px by default (override when needed)

### Skill Tags

Tag tasks with Lokkit's skills, listed under "Lokkit's skills" at the end of this prompt, by their bare name, such as `impeccable`. Before writing tasks, read the relevant ones. Tag each task with the applicable skill name if one exists. Omit the tag if no relevant skill is found.

### Docs Task Tags

When implementation changes project truth (behavior, architecture, setup, conventions, invariants, known traps, or high-impact decisions), the plan must include a docs task. Tag docs tasks with the area they affect:

| Tag | Use when |
|---|---|
| `[DOCS:architecture]` | System shape, component boundaries, data flow changed |
| `[DOCS:dev-workflow]` | Setup, env, commands, build/test/deploy steps changed |
| `[DOCS:conventions]` | Naming, style, patterns, coding rules changed |
| `[DOCS:invariants]` | Must-not-break rules added or changed |
| `[DOCS:traps]` | New gotchas, pitfalls, or known issues discovered |
| `[DOCS:decisions]` | High-impact decision recorded as ADR; also tag `[ADR:new]`, `[ADR:update]` or `[ADR:supersede]` |
| `[DOCS:design]` | Design-system tokens, specs, or preview changed |

Schedule `[DOCS:design]` tasks in step 0, in the order above; they are implementation inputs. Other docs tags are write-back after implementation.

A decisions docs task must also include one of:

- `[ADR:new]` — new architectural decision
- `[ADR:update]` — revise an existing ADR
- `[ADR:supersede]` — supersede a previous ADR

Example docs tasks:

```
- [ ] [DOCS:architecture][DOCS:traps] Update engineering docs for auth flow
  - **Given** auth behavior is verified **When** docs are updated **Then** architecture and traps reflect current auth flow
  - **NFRs:** Concise, evidence-backed, human-readable
  - **Verification Gate:** `docs/engineering/architecture.md` and `traps.md` mention only verified behavior
  - **Checkpoint:** Commit before next task

- [ ] [DOCS:decisions][ADR:new] Record session-cookie auth decision
  - **Given** auth model decided **When** ADR is written **Then** `docs/engineering/decisions/` has ADR file with metadata
  - **NFRs:** Concise rationale, exact docs/code refs in Affects; the decisions index is left to Lokkit's commit
  - **Verification Gate:** ADR file created; `docs_check` reports 0 errors
  - **Checkpoint:** Commit before next task
```

Omit docs tags only when no project truth changes. A docs tag must name its area, such as `[DOCS:traps]`; one without an area is invalid.

---

## Section 5 — Definition of Done

A checklist that must be fully checked before the feature is considered complete:

- [ ] All tasks above are implemented and committed
- [ ] Each task was verified and committed before the next began — no batch commits
- [ ] Verification gate passed for every task before proceeding
- [ ] No [LOAD-BEARING] task was skipped or deferred
- [ ] Every [LOAD-BEARING] task restated its invariants before editing and verified each before commit
- [ ] Acceptance criteria pass for every task
- [ ] All docs and ADR tasks from Section 4 are implemented
- [ ] NFR benchmarks verified (manually or via test)
- [ ] No critical or high-severity bugs open
- [ ] Peer code review completed
- [ ] CI/CD pipeline passing (build, lint, tests)

---

Do not append extra commentary after the plan. The plan is complete when Section 5 is finished.
