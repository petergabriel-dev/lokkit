## Invariants

These rules describe outcomes, not mechanisms. How each one is met is recorded in the [decision records](decisions/README.md), and a mechanism can change without changing a rule here. Changing a rule itself needs the user's approval and an ADR.

1. **No agent can approve a Build, merge it, or loosen its own limits.** Agents change Lokkit's state only through its MCP tools: saving a plan, clearing or restoring their own session's drafts, adding notes, requesting a Build, signalling a task or follow-up changes done, and flagging that they need the user. A done signal makes Lokkit commit and tick that task on the Build branch only. Only a user action in Lokkit's UI grants or merges a Build; no flag, environment variable, MCP argument or test path can.
   - Why: the user's approval and the user's merge are the only gates on project writes and on what reaches the base branch. An agent that could approve, merge or loosen itself would bypass both. Approved by the user on 2026-12-10. ([ADR-0004](decisions/ADR-0004-builds-run-in-their-own-worktree.md), [ADR-0006](decisions/ADR-0006-plans-tracker-and-mcp-plan-tools.md), [ADR-0016](decisions/ADR-0016-builds-run-straight-through-review-at-merge.md)))
2. **Discuss and Plan agents can't write to the project.** Temp folders stay writable.
   - Why: Discuss and Plan are for thinking before anything changes. Writes wait for an approved Build. ([ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md))
3. **Build agents can't write outside their own worktree, except temp folders.**
   - Why: the worktree keeps unreviewed work out of the main checkout until the user merges. Temp folders hold scratch files that never reach the project; the user approved that exception on 2026-12-09. ([ADR-0003](decisions/ADR-0003-limits-set-at-launch-by-cli-flags-and-sandbox.md), [ADR-0004](decisions/ADR-0004-builds-run-in-their-own-worktree.md))
4. **Only Lokkit commits, and nothing reaches the base branch until the user has reviewed the Build branch and merged it.** Lokkit commits each task on its Build branch when the agent signals it done; agents never commit.
   - Why: everything on the base branch is a change the user has reviewed and merged. Lokkit merges only if the Build branch is still at the commit the review showed. Approved by the user on 2026-12-10. ([ADR-0016](decisions/ADR-0016-builds-run-straight-through-review-at-merge.md)))
5. **One writer per worktree.** A worktree's writer is one agent session; agents that session starts act as part of it.
   - Why: two sessions writing to the same files would overwrite each other's work. Parallel Builds each get their own worktree, and a session gives the agents it starts separate files. Approved by the user on 2026-12-10. ([ADR-0004](decisions/ADR-0004-builds-run-in-their-own-worktree.md), [ADR-0016](decisions/ADR-0016-builds-run-straight-through-review-at-merge.md)))
6. **Lokkit never handles agent logins, never modifies agent binaries, and never drives agents headlessly.**
   - Why: each user signing in to the unmodified CLI is the use Anthropic's policy permits, and it keeps credentials out of Lokkit. ([ADR-0001](decisions/ADR-0001-electron-app-running-unmodified-agent-clis.md), [ADR-0002](decisions/ADR-0002-users-sign-in-to-their-own-agents.md))
7. **No TCP or UDP listener while remote access is deferred, and a same-user local channel never carries approval.**
   - Why: no remote process can reach Lokkit or trigger an approval. ([ADR-0008](decisions/ADR-0008-no-network-listener.md))
8. **No dependency on Pi.**
   - Why: Lokkit must work for people who don't use Pi. ([ADR-0001](decisions/ADR-0001-electron-app-running-unmodified-agent-clis.md))
9. **A saved plan's body never changes.**
   - Why: the plan the user approved is the plan that gets built. A change means saving a new plan. ([ADR-0006](decisions/ADR-0006-plans-tracker-and-mcp-plan-tools.md))
10. **Agent-written content (plans, diffs, terminal output) is untrusted in the UI.** The renderer is sandboxed without Node access, no raw HTML is rendered, and approve, merge and discard are confirmed in the main process.
    - Why: agents write that content. If it could act in the UI, an agent could approve or merge its own Build and break rule 1. Stop only pauses a Build, so it needs no confirmation; discard deletes work. Approved by the user on 2026-12-09 in discussion, and "discard" in place of "stop" on 2026-12-10 ([ADR-0016](decisions/ADR-0016-builds-run-straight-through-review-at-merge.md)).
