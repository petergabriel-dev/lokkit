---
id: ADR-0002
title: Users sign in to their own agents; Lokkit never handles logins or drives agents headlessly
status: Superseded
date: 2026-12-09
readWhen: launching an agent; touching agent auth or credentials; considering headless runs, the Agent SDK or the Codex app-server
---

# ADR-0002: Users sign in to their own agents; Lokkit never handles logins or drives agents headlessly

> **Superseded on 2026-12-14 by [ADR-0021](ADR-0021-agent-sdk-and-codex-app-server-in-lokkits-chat-view.md).** Lokkit now drives Claude Code through the Agent SDK and Codex through its app-server, and shows them in its own chat view, taking T3 Code's position on sign-in. Users still sign in to their own agents through each CLI's own login, and Lokkit still never handles credentials. The text below is kept as the record of the earlier design.

## Decision

- Every Lokkit user, including its author, runs their own installed Claude Code and Codex inside Lokkit and signs in with their own account or subscription.
- Lokkit never offers, handles or stores an agent login.
- Lokkit launches the CLIs interactively, and the person types into them. It never drives an agent headlessly, for example with `claude -p`.
  - *Amended (M4a, user, 2026-12-10):* when the user clicks Approve, Resume or Request changes on a Build, Lokkit starts the CLI interactively with one fixed first message as its startup argument, so the Build starts without typing ([ADR-0016](ADR-0016-builds-run-straight-through-review-at-merge.md)). This isn't headless driving: the session is the same interactive terminal, the user sees the message and can type at any time, and Lokkit sends nothing after launch. The message is fixed Lokkit text, never agent-written or free text.
- Lokkit doesn't use the Claude Agent SDK. Anthropic's approval for subscription use in a third-party app is not sought.
- Codex runs as its own CLI in a terminal panel. There is no Codex app-server integration in v1.

**Amended for M4b (user, 2026-12-11; [ADR-0018](ADR-0018-plan-changes-mid-build-through-a-planner-revision.md)):**

- When a Build proposes a plan change, Lokkit starts or resumes the planner's thread with one fixed first message, without a click of the user's. The user chose this ("Fully automatic") after the assistant pointed out that it departs from this record's reading of the agents' policies, which allowed a fixed first message only after a click.
- The session is still the same interactive terminal, the message is fixed Lokkit text, and Lokkit sends nothing after launch. The Build doesn't continue until the user approves the planner's revision.
- This launch is added to the legal review due before Lokkit is distributed (Consequences).
- *Verified (2026-12-11 and 2026-12-12):* the planner's turn started with nothing typed, on start and on resume, in both CLIs ([live-session checklist](../../checklists/live-sessions.md) §11.1 L2, L3), and in the app for a closed planner and an open one (§11.2 PC2, PC5).

## Why

- Anthropic's legal and compliance page says its restriction on third-party apps "does not prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription" (`docs/research/claude-and-codex-sign-in-and-skills-for-apps.md`, Claude: sign-in and Anthropic's policy).
- The same page says products built on Claude "should use API key authentication", and that third parties may not offer Claude.ai login or route requests through a user's plan credentials. The Agent SDK route would need Anthropic's approval, which the user declined.
- The policy doesn't clearly cover headless `claude -p` driven by another app, so Lokkit doesn't do it.
- This is the assistant's reading of the policy, not legal advice (`docs/interview-own-t3-code.md`, Working decisions).
- Rejected (`docs/interview-own-t3-code.md`, Working decisions):
  - the Agent SDK with an approval request to Anthropic: the user declined the approval route;
  - API keys only: per-use cost;
  - keeping Lokkit private: it doesn't settle the user's own use;
  - Codex chat through its app-server in v1: two interaction styles, about twice the integration work, and OpenAI's terms on apps using a ChatGPT login weren't checked.

## Affects

Docs:

- `docs/engineering/architecture.md`
- `docs/engineering/invariants.md`
- `docs/Overview.md`

Code:

- None yet.

## Consequences

- Good: no agent credentials pass through Lokkit.
- Good: Lokkit works with whatever plan each user already has.
- Bad/risk: Lokkit can't script or automate agent turns. Every turn is typed by a person in the terminal.
  - *M4a (2026-12-10):* the one exception is a Build launch's fixed first message, which follows a click of the user's.
  - *M4b (2026-12-11):* a second exception is the planner's fixed first message when a Build proposes a plan change, which follows no click ([ADR-0018](ADR-0018-plan-changes-mid-build-through-a-planner-revision.md)).
- Bad/risk: the policy reading hasn't been reviewed by a lawyer. Re-check Anthropic's and OpenAI's terms, and get legal review, before distributing Lokkit to others.
  - *M4b (2026-12-11):* the review must also cover the planner launch without a click.
- Bad/risk: `CLAUDE_CONFIG_DIR` keys Claude's login to that directory, so a separate test setup needs its own login.

## Read when

- launching an agent or changing how it starts
- touching anything near agent auth or credentials
- considering headless runs, the Agent SDK or the Codex app-server

## Supersedes

- None.
