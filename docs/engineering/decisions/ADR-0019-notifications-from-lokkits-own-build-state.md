---
id: ADR-0019
title: Notifications come from Lokkit's own Build state, never from the agents' output
status: Active
date: 2026-12-12
readWhen: adding or changing a notification or its switch in Settings, the Dock bounce or badge, or a seam that fires a Build event
---

# ADR-0019: Notifications come from Lokkit's own Build state, never from the agents' output

## Decision

This settles open decision (c) in [architecture](../architecture.md), roadmap row 20, and row 65, with the M6 decisions of 2026-12-12 (roadmap, M6 section). Built in the M6 plan, tasks 4 and 5.

- **Five events, each from Lokkit's own write or exit point** (`src/app/main/notify.ts`):
  - *needs you:* `Builds.needsUser` stored the agent's `needs_user`;
  - *ready to review:* `Builds.taskDone` ticked the last task, or `Builds.changesDone` left nothing open (the tracker reads `ready`);
  - *plan change:* `Builds.proposePlanChange` stored a proposal;
  - *revision:* `Store.savePlan` saved a revision for a waiting plan change;
  - *stopped:* a Build session's process exited on its own while its session was still current (`Sessions` `buildStopped`), not by close, Stop, a restart, a window closing or quit, and the Build now reads "paused".
  - Each hook runs after the store write and catches its own errors, so a notification never changes, delays or fails a Build. `main.ts` posts it on the next turn of the event loop (`setImmediate`), and only for a project open in a window.
- **Only while no Lokkit window is focused** (`BrowserWindow.getFocusedWindow()` is null). A focused window already shows the state.
- **Nothing replays at start.** Events come only from those seams, never from reading saved state.
- **The text is Lokkit's own** ([invariant 10](../invariants.md)): title "Lokkit", body `<project folder name>: “<plan title>” <words>`. The plan title is cut to 80 characters, and both names go through `plain()`. The words are fixed: "needs you", "is ready to review", "stopped", "proposes a plan change; its planner may ask you something", "has a revision waiting for your approval". No agent reason text.
- **A click only brings a window forward:** that project's window, or the first window. It approves, opens or sends nothing.
- **Three signals:** a macOS `Notification` banner (when `Notification.isSupported()`), an informational Dock bounce, and a badge with the count of events since a Lokkit window was last focused. Focusing any Lokkit window clears the badge.
  - The bounce needs no permission and is the signal that always works.
  - The badge is best effort: Electron 45.6.2's docs say `app.setBadgeCount` on macOS needs notification permission. This corrects the roadmap's line "a Dock bounce and badge that need no permission".
- **No terminal bells, notification escape sequences or CLI flags.** Agent output stays terminal data only. Discuss and Plan sessions never notify.
- **Row 65:** the Build's plan-change line now says the planner may be asking a question: "Plan change proposed: <reason>. Waiting for the planner's revision; the planner may be asking you a question in its session." (`planChangeLine` in `src/app/renderer/labels.ts`). No new state or signal.


**Amended for M7 (2026-12-14; [ADR-0021](ADR-0021-agent-sdk-and-codex-app-server-in-lokkits-chat-view.md)):** "Agent output stays terminal data only" now reads: agent output stays chat events, rendered as text. There are still no bells, escape sequences or flags for notifications. A Build session that ends on its own is still the *stopped* event; under the drivers that's the agent's process or its app-server ending.

**Amended for M9b (2026-12-16; [ADR-0029](ADR-0029-home-shows-lokkit-written-rows-for-planners-and-builds.md)):** "Discuss and Plan sessions never notify" now reads: Discuss, Code, Home and Build sessions never notify from their status, and a Plan session notifies twice, from its own status in Lokkit, never from its output. *asks:* its status turned to `waiting`; *replied:* a turn ended (`working` or `waiting` to `idle`), not the launch's first `idle`. `Sessions` reports it through `SessionEvents.planner`, catching its own errors, and `api.ts` sends the existing `notify` event with `plannerBody` (`src/app/main/notify.ts`): `<project folder name>: a planner is asking you something` or `<project folder name>: a planner replied`. No question, reply or thread title. The focus rule, the badge, the click and the project-open check are unchanged. Tests: `sessions.test.ts` "M9b T3: a Plan session reports asks on waiting and replied when a turn ends; never at launch, twice for one wait, or after it closed", "M9b T3: Discuss, Code, Home and Build sessions never report; a Discuss session switched to Plan does from then on" and "M9b T3: a throw in the report reaches neither the driver nor the session"; `notify.test.ts` "M9b T3: a planner's two bodies are the folder name and Lokkit's words only, control characters stripped"; `api.test.ts` "M9b T3: a planner's question and turn end reach Electron as notify events in Lokkit's words; a Discuss session's don't".

**Amended by ADR-0030 for M9c (2026-12-17; [ADR-0030](ADR-0030-home-regathers-open-work-and-lokkit-asks-home-whats-next-on-return.md)):** the Build and planner events that notify while no Lokkit window is focused also mark their project as changed while the user was away. When a window is focused, the Notifier gives that window's project its time away once, and main sends it as `menu:command { type: "returned", awayMs }`; other changed projects wait for their own window. Each blur marks the time, and closing a project's last window forgets its return. The banner, badge and focus rule are unchanged. Tests: `notify.test.ts` "M9c T3: blur, an event, focus: the time away comes back once, for that project's window", "M9c T3: no event, no return; an event while focused, no return", "M9c T3: two projects: each return waits for its own window's focus; another window's focus doesn't take it" and "M9c T3: a quick switch between two Lokkit windows is a few milliseconds away; forget drops a closed window's return"; live, §20 N2, N3 and N9.

**Amended for Settings (2026-12-28; [ADR-0043](ADR-0043-settings-is-one-page-reached-by-the-projects-key.md)):** the user can turn events off in Settings → Notifications, for every project. The `notify` event now carries its `kind`, and `SWITCH_OF` in `notify.ts` gives each kind its switch:

| Switch | Kinds |
|---|---|
| An agent needs you | `needsUser`, `stopped`, `planChange`, `revision`, `orderStopped`, `orderWaits`, and a planner's `asks` |
| A Build is ready to review | `ready` |
| A plan is ready | a planner's `replied` |
| A merge you ordered is done | `orderMerged` |

All four start on. With one off, its events show no banner, bounce or badge; main decides (`Notifier.post`'s `quiet`). The switches change nothing else: the events still happen, the tab still says Needs you or Finished, and the project still counts as changed for "What now?" (ADR-0030). The words, the focus rule and the click are as before. A new kind doesn't compile until it has a switch. Tests: `notify.test.ts` "every kind has a switch: what needs the user, a ready Build, a planner's reply, and an ordered merge" and "a switch that is off: no banner, bounce or badge for its events, and the project's return still counts them; the others post as before".

## To verify

- The banner, bounce and badge under the bundle id `dev.lokkit.app` ([ADR-0020](ADR-0020-local-distribution-fuses-and-start-up-path.md)), with the window in the background: M6 merge gate step 6 and the [live-session checklist](../../checklists/live-sessions.md) §13.5. The unbundled binary is refused (probe 2b).
- That a closed, stopped, switched or quit Build session posts no "stopped": unit-tested in `sessions.test.ts`, which needs a run outside the Build sandbox.

## Why

- Lokkit already knows each of these moments: it writes them. Reading them from the agents' terminals would mean trusting agent output (bells, escape sequences) to drive the UI ([invariant 10](../invariants.md)), and would differ between Claude Code and Codex.
- A notification while the window is in front is noise; the window already shows the state.
- Replaying at start would announce things the user already saw.
- Fixed words keep agent text out of the system's notification centre.

## Affects

Docs:

- `docs/engineering/architecture.md`
- `docs/design/components/SessionPanel.md` (row 65's text)
- `docs/roadmap.md` (row 20, row 65, the badge line)
- `docs/checklists/live-sessions.md` (§13.5)

Code (built in M6; tests beside each file):

- `src/app/main/notify.ts`: the text and the `Notifier`
- `src/app/main/builds.ts`, `src/app/main/store.ts`, `src/app/main/sessions.ts`: the event seams
- `src/app/main/main.ts`: the Electron calls, the click and the badge reset on focus
- `src/app/renderer/labels.ts`: row 65's plan-change line

## Consequences

- Good: the user can leave a Build running and hear about it only when it needs them or is done.
- Good: no agent text reaches the notification centre.
- Bad/risk: the banner and the badge depend on notification permission, which macOS asks for once; if it's refused, only the bounce is left.
- Bad/risk: an event that fires while a window is focused is never shown later, by design.

## Read when

- adding or changing a notification or its words
- adding a Build state the user should hear about
- changing what counts as a session stopping on its own

## Supersedes

- (none)
