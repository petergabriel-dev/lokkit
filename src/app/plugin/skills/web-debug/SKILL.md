---
name: web-debug
description: Debug broken web pages, failed logins, blank screens, console errors, missing request headers, cookie or storage mismatches, and UI actions that do not produce expected requests.
---

# Web Debug

## Tooling

Every step uses `playwright-cli`, as described in the [playwright-cli skill](../playwright-cli/SKILL.md):

| Step | Command |
| --- | --- |
| Navigate | `playwright-cli open <url>` |
| Console | `playwright-cli console` |
| Network | `playwright-cli requests`, then `playwright-cli request <id>` |
| DOM and storage | `playwright-cli eval "<expression>" [ref]` or `playwright-cli snapshot` |
| Act | `playwright-cli fill <ref> "<text>"` / `playwright-cli click <ref>` |
| Screenshot and close | `playwright-cli screenshot --filename=<path>` / `playwright-cli close` |

Never install or update `playwright-cli` or its browsers yourself; the user installs them by hand. If the CLI or a browser is unavailable, stop and report the check as `unverified`.

## Lokkit modes

- **Discuss and Plan:** don't navigate or interact. Inspect only console, network or screenshot data that already exists, and say the live check happens in Build or at review.
- **Build:** Lokkit's Build sandbox blocks local servers and browsers today, so a live check usually can't run. Then tick the task with `task_done` whose summary starts `unverified: <reason>`, and leave the check for the user's review. Never claim a check that didn't run.

## Preconditions

1. Work from a reproducible symptom. Record URL, action, expected result, actual result, and timestamp.
2. Use an isolated, in-memory browser session for clean-state checks: `playwright-cli -s=<name> open <url>`, and close it when done. Never paste credentials, tokens, or full cookie values into notes.

## Core loop

1. Navigate with `playwright-cli open`.
2. Read `playwright-cli console` for JavaScript errors and page errors. Read `playwright-cli requests` when request behavior matters, then `playwright-cli request <id>` for one request.
3. Inspect DOM and storage with `playwright-cli eval`. Use one expression, function source, or IIFE. Prefer keys, types, and redacted values.
4. Reproduce one user action with `playwright-cli fill` or `playwright-cli click`, using a ref from `playwright-cli snapshot`.
5. Read console and requests again. Compare timestamps, URL, status, request headers, and visible state. Use `playwright-cli screenshot` when layout or rendering matters.
6. State first useful observation, likely boundary, and next narrow check. Do not claim root cause from one symptom.

## Symptom routing

| Symptom | First observation | Next check |
| --- | --- | --- |
| Login fails or loops | `console`, then `requests` | Inspect status, auth-related headers, and storage keys; redact secrets |
| Blank page or crash | `console` | `eval` for `document.readyState` and visible text; take screenshot |
| Click/fill has no effect | `eval` for target state | Take a fresh `snapshot` for the ref; read requests after action |
| Wrong data or stale session | `requests` | Inspect local/session storage keys and response status; compare a clean session |
| Slow or missing request | `requests` | Check console, then reproduce after `open` completes |

## Playbooks

### Login or session

1. `open` the login page.
2. Read console; inspect storage keys with `eval`.
3. Fill fields and click submit.
4. Read requests. Inspect only needed headers; redact values.
5. Compare status, redirect URL, visible error, and storage changes.

### Blank or crashed page

1. `open` the target URL.
2. Read console, including page errors.
3. Eval `document.readyState`, title, and visible text.
4. Take screenshot.
5. Find failing or relevant requests; separate failed requests from rendering symptoms.

### Request or UI mismatch

1. `open` the target URL.
2. Confirm target exists with `eval` or `snapshot`.
3. Use one `click` or `fill` action.
4. Read requests; read console if request is absent or rejected.
5. Repeat once only after changing one variable.

## Pitfalls

- A page that has loaded may still have async requests in flight; read requests again before concluding one is missing.
- Persistent profiles retain site state. Use a named in-memory session (`-s=<name>`) for clean state, and close the browser after live checks.

## When not to use

- Do not use for backend-only failures, API contract tests, or server logs when no browser symptom exists.
- Do not use for destructive or credential-sensitive actions without explicit authorization.
- In Discuss and Plan, inspect existing console/network/screenshot data only; never navigate or interact.
