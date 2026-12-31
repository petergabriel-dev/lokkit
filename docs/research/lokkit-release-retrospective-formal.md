# Lokkit release retrospective: v0.1.0 and v0.1.1

2026-12-31 · Product research, not an approved roadmap

**Recommendation: make execution and verification the next priority.** We could build, package and publish Lokkit from inside Lokkit, but a developer still had to repeat tests in Terminal, export the results as RTF and bring them back into the conversation. The agent also spent minutes polling uploads without knowing whether GitHub had received the files.

## What happened

- [v0.1.0](https://github.com/petergabriel-dev/lokkit/releases/tag/v0.1.0) introduced the Apple silicon ZIP and CLI tarball. The draft was prepared before the version bump reached GitHub. We had to verify the target commit separately before publishing.
- [v0.1.1](https://github.com/petergabriel-dev/lokkit/releases/tag/v0.1.1) added a drag-to-Applications DMG, keeping the ZIP as a fallback. Packaging changed; app runtime code did not. The release tag points to `040bdf2`.
- **Test results depended on where we ran them.** Five process-tracking and cleanup tests failed in the agent session, where macOS denied access to `/bin/ps`. All five passed in Terminal. That run took about 200 seconds and passed 2,038 of 2,039 tests. All eight packaging tests passed.
- **One different test failed in Terminal.** Three merges completed, but the test in [api.test.ts](../../src/app/main/api.test.ts#L3394) saw only two merge notices. It passed three isolated reruns. A timing issue is plausible, but we did not establish whether the test read too early or a notice was lost.
- **GitHub returned HTTP 408 during upload.** The DMG later appeared despite the failed command. Retrying the ZIP alone with `GODEBUG=http2client=0` succeeded. We don't know whether the protocol change made the difference.
- **Publication and verification were separate decisions.** All three remote sizes and SHA-256 digests matched the local files. We downloaded the DMG, verified it, mounted it, checked its layout assets and Applications link, and verified the copied app's signature and version. That did not establish how Finder rendered it, how Gatekeeper handled a browser download, or whether an upgrade preserved user data. The user explicitly authorized publication with those checks outstanding.

## Opportunities for Lokkit

### 1. Offer a native command runner without giving the agent unrestricted access

Keep agents restricted by default. When a task needs capabilities the session lacks, let the user authorize a specific command in a Lokkit-managed native runner. Show the command, working directory, project revision and reason for access. Capture output, exit status and cancellation in the conversation.

A project script can run arbitrary code. Approval for one invocation should not grant permanent access to every script named `npm test`. Preserve Lokkit's data protections. For destructive tests, prefer a disposable environment with test data rather than the user's Mac.

### 2. Choose tests by the change and the checkpoint

| Checkpoint | Suggested coverage |
| --- | --- |
| While editing | Fast tests for the code being changed |
| Task completion | Affected modules and their dependencies |
| Build review | Integration checks for affected workflows |
| Merge or release | Full regression suite in a compatible environment |
| Distribution | Artifact integrity, installation, upgrades and first launch |

For the DMG change, the fast feedback loop was packaging tests, type checking, building the installer and mounting it. Repeating the entire conversation, session and merge suite on every iteration would add little feedback about the installer.

Audit slow tests, duplicate coverage and brittle timing assertions before deleting anything. Keep end-to-end coverage for outcomes that smaller tests cannot prove. Show what ran, what was omitted and why. Fall back to broader coverage when the affected scope is unclear.

### 3. Diagnose failures and keep the original result

Distinguish confirmed regressions, missing capabilities, infrastructure failures, suspected intermittent failures, pre-existing failures and checks never run. Compare against the unchanged base revision before labeling a failure pre-existing.

For the missing merge notice, record **one full-suite failure and three isolated passes**, not simply “passed.” Investigate when the third notice becomes visible relative to merge completion. A retry is evidence, not a fix.

### 4. Give commands a visible history

Show each command's environment, duration, status, exit code and expandable output alongside the conversation or Build. Allow cancellation and retries. Preserve logs across restarts with sensitive values redacted. Let the agent read the result directly instead of asking the user to export a Terminal transcript.

### 5. Make GitHub releases a first-class workflow

Show the version, previous release, exact pushed commit, release notes, verification results and expected downloads together. Check version consistency across manifests, app metadata and filenames. Detect an unpushed version bump before attaching artifacts to a draft.

Keep draft creation and publication distinct. Before publishing, compare GitHub's file sizes and digests with the local artifacts, flag missing checks and require explicit user authorization. After publishing, verify the tag and download links.

### 6. Let background jobs recover from interrupted uploads

Track each artifact independently. After a timeout, check remote state before retrying. Keep matching files, retry missing ones with bounded backoff, and stop for review on a digest mismatch. Never silently overwrite a different asset.

Distinguish “file sent” from “server confirmed.” Persist enough state to recover after a restart and notify the conversation on completion or when intervention is needed, rather than keeping the agent polling.

### 7. Test the desktop app without replacing the running copy

Use a separate installation and disposable profile with representative projects, conversations and test credentials. Check Finder layout in light and dark mode, drag-to-install, first launch after a browser download, and upgrade from the previous version. A clean macOS VM could cover cases that require a fresh machine.

Until these checks are automated, present the [manual checklist](../checklists/live-sessions.md) and record the results individually. Never quit the user's running Lokkit or replace their installation as an incidental verification step.

### 8. Check capabilities before starting work

Probe the capabilities a workflow actually requires: tool versions, GitHub access, process inspection, disk image utilities, nested sandbox support and any necessary desktop permissions. Distinguish unavailable, denied and not yet tested. Explain which checks are affected and offer the least privileged way to run them.

### 9. Turn recurring steps into reusable project workflows

Make project-specific checks discoverable: quick tests, full verification, packaging, installer checks and release preparation. Each workflow should describe prerequisites, expected outputs and approval boundaries. Start with the existing [development and release instructions](../engineering/dev-workflow.md#releasing). A workflow describes how to perform work; it does not grant permission to perform it.

### 10. Report delivery and verification separately

A Build can be merged, pushed, packaged and published while verification remains partial. Keep those facts visible together. For v0.1.1 the accurate summary was **published; all three artifacts verified; one intermittent failure under investigation; manual installation checks outstanding**. Preserve any decision to proceed without a check instead of turning it into a pass.

## Suggested priorities

| Priority | Investment | What improves |
| --- | --- | --- |
| P0 | Capability checks and authorized native execution | Fewer blocked commands and manual Terminal handoffs |
| P0 | Targeted tests and failure diagnosis | Faster feedback without hiding coverage gaps |
| P1 | Persistent command history and background jobs | Less polling and safer recovery after timeouts |
| P1 | GitHub release tooling | Clear relationship between source, downloads and published tags |
| P2 | Isolated desktop testing and reusable workflows | Repeatable installation and upgrade checks without risking live data |

Measure progress by tracking time to the first relevant test result, manual handoffs per release, repeat failures caused by missing capabilities, and how often interrupted jobs recover without user intervention.
