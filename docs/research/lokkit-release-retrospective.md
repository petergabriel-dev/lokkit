# What we learned from releasing Lokkit

I think this release was actually a really good stress test of Lokkit itself. We went through development, merging, testing, packaging, distribution, and publishing entirely inside Lokkit.

It exposed several opportunities to make Lokkit more autonomous and significantly reduce the amount of work you have to do yourself.

## 1. A more capable execution environment

**Priority: Critical**

The biggest limitation we encountered was that the agent's environment couldn't do everything your regular Terminal could.

Five tests failed because `/bin/ps` was blocked. You had to open Terminal, run the tests yourself, save the output as an RTF file, and send it back to me. All five subsequently passed.

Lokkit should support execution environments with different capabilities.

| Environment | Purpose |
|---|---|
| Standard | Everyday development and file operations |
| Native | Building, testing, packaging and running local development tools |
| Isolated | Testing potentially destructive changes in a disposable environment |

Rather than giving agents unrestricted access to everything, I would introduce a **Lokkit-managed command runner** that can execute authorized development commands outside the agent's restricted environment.

For example, an agent could request:

> `npm test` requires process inspection, which is unavailable in this session.
>
> **Run in native environment**

Lokkit would execute the command, capture the output, and return it to the agent automatically.

The agent itself would remain restricted, with existing protections around Lokkit's data preserved.

This would also help with other documented limitations involving Electron, Chromium, Swift builds, Homebrew, and nested sandboxes.

## 2. Smarter, smaller test runs

**Priority: Critical**

We ran **2,039 tests** for a change that primarily introduced a DMG installer.

The full suite took approximately 200 seconds in your Terminal. We also ran it multiple times during the release process.

Meanwhile, the eight packaging-specific tests completed in a fraction of a second.

That's a considerable difference.

I wouldn't necessarily delete tests. I would change **when and why they run.**

### Suggested testing levels

| Level | What runs | When |
|---|---|---|
| Quick | Relevant unit tests | During implementation |
| Targeted | Tests covering changed files and dependencies | After each task |
| Integration | Tests covering affected features | At Build completion |
| Full | Entire regression suite | Before significant merges or releases |
| Release | Installation, packaging and distribution checks | Before publishing |

For our DMG change, Lokkit could have identified the following directly relevant checks:

- Packaging tests
- Type checking
- Version consistency
- DMG creation and mounting
- Application signature verification
- ZIP integrity
- CLI installation
- Applications shortcut verification

We wouldn't need to repeatedly test conversation ordering, agent sessions, merge conflicts, and dozens of unrelated features during implementation.

The full regression suite would still run at the appropriate checkpoint.

**The goal is to reduce unnecessary testing, not reduce confidence.**

## 3. Intelligent test failure diagnosis

**Priority: High**

We encountered three fundamentally different types of problems:

| Problem | Actual or likely classification |
|---|---|
| Five process-related test failures | Environment limitation |
| Missing third merge notification | Potential intermittent timing issue |
| GitHub upload timeout | Infrastructure failure |

Currently, the agent has to investigate these manually.

Lokkit could classify failures automatically using categories such as:

- **Code regression** — a change appears to have broken something.
- **Environment blocked** — a required capability is unavailable.
- **Intermittent** — a test produced inconsistent results.
- **Infrastructure** — network, service or dependency failure.
- **Pre-existing** — the same failure occurs on the unchanged base commit.
- **Unverified** — a check could not be completed.

In our case, the merge notification test failed once and passed three consecutive isolated reruns.

Lokkit should remember that history without silently treating the original failure as resolved.

An example result could look like:

```text
Verification

✓ 2,038 passed
⚠ 1 potentially intermittent
✗ 0 confirmed regressions

Merge notification delivery
Failed once · Passed 3 isolated retries

Investigate    View output
```

This would make Build reviews considerably more useful.

## 4. Built-in terminal and command management

**Priority: High**

Lokkit needs better visibility into long-running commands.

During this release, some commands ran for several minutes without producing visible output. The GitHub uploads were particularly difficult to monitor.

I'd introduce a **command panel** associated with each conversation or Build.

```text
Commands

✓ npm ci                 4s
✓ npm run typecheck      6s
✓ npm run package       32s
✓ Verify DMG            10s
⟳ Upload ZIP          2m 14s

  144 MB / 144 MB
  Waiting for GitHub confirmation
```

Features could include:

- Live output
- Execution duration
- Progress indicators where available
- Stop and retry
- Expandable logs
- Environment information
- Failure summaries
- Running commands in the background
- Returning results to the agent automatically
- Persisting command history across sessions

You shouldn't have to bring an external Terminal's output back into Lokkit manually.

## 5. First-class GitHub releases

**Priority: High**

This is probably the most obvious new feature exposed by this experience.

We performed nearly every release operation through individual shell commands.

Lokkit already understands projects, branches, commits, Builds and merges. **Releases are a natural continuation of that workflow.**

Imagine saying:

> Let's release v0.1.2.

Lokkit could present a release card:

```text
Lokkit v0.1.2

Branch       main
Commit       040bdf2
Previous     v0.1.1

✓ Changes committed
✓ Changes pushed
✓ Version consistent
✓ Tests completed
✓ Application packaged

Release assets

✓ Lokkit.dmg             138 MB
✓ Lokkit.zip             144 MB
✓ lokkit-0.1.2.tgz         8 KB

Release notes                         Edit

[Save draft]                [Publish]
```

It could handle:

- Semantic version suggestions
- Version bumps
- Changelog generation
- Release notes
- Build commands
- Artifact discovery
- Checksum generation and verification
- GitHub draft creation
- Publishing
- Previous release comparisons
- Prereleases

Publishing should remain an explicit user decision.

## 6. Reliable background jobs and retry handling

**Priority: High**

Our GitHub uploads were a particularly good example of why this matters.

We encountered:

- HTTP 408 upload timeouts.
- Uploads that appeared to have stalled.
- A DMG that appeared missing but eventually showed up on GitHub.
- Repeated checks of remote state.
- A manual retry of the ZIP using HTTP/1.1.

The agent spent a substantial amount of time waiting for these operations.

Lokkit could have a persistent background job system with:

- Automatic retries for transient failures.
- Exponential backoff.
- Remote-state reconciliation before retrying.
- Checksum comparison.
- Independent handling of each artifact.
- Recovery after restarting Lokkit.
- Notifications when an operation completes or needs attention.

Importantly, the agent shouldn't have to sit there polling a command.

Lokkit should own the operation and wake the conversation when something meaningful changes, much like it already does with Builds.

## 7. Native application testing

**Priority: High**

We successfully verified the DMG programmatically, but we couldn't fully verify the actual user experience.

The outstanding checks included:

- Finder window appearance.
- Light and dark mode.
- Dragging the application into Applications.
- First-launch behavior.
- Gatekeeper warnings.
- Upgrading from the previous version.
- Preservation of projects, conversations and credentials.

This is especially important because Lokkit is developing **itself**.

You don't want an agent to quit the running instance of Lokkit, replace it, or accidentally damage your existing data.

A future feature could be a **test environment for desktop applications**, with:

- Separate application instances.
- Disposable application data.
- Test installations.
- Screenshot capture.
- Native UI interaction with authorized permissions.
- Previous-version upgrade testing.
- Automatic cleanup.

For checks that genuinely require a clean Mac environment, a disposable macOS VM could be a longer-term option.

## 8. Environment preflight checks

**Priority: High — relatively small change**

Before starting work, Lokkit should know what its environment can and cannot do.

For example:

```text
Environment readiness

✓ Node.js 25.8.2
✓ Git
✓ GitHub authentication
✓ Apple command line tools
✓ Electron
✓ Disk image utilities

✗ Process inspection
✗ Nested sandbox execution
? Finder automation
? Screen recording

Some checks require native execution.
```

This could prevent the agent from spending minutes running tests that were never going to succeed in its current environment.

It should also distinguish between:

- A missing dependency.
- A missing permission.
- A sandbox restriction.
- An unsupported operating system.
- An unavailable external service.

This would be valuable for every project, not just Lokkit.

## 9. Persistent lessons and project-specific workflows

**Priority: Medium**

We learned a number of things during this release that future agents shouldn't have to rediscover.

For example:

- Process-related tests need an environment with access to `ps`.
- GitHub uploads may need individual retries.
- A remote asset can exist even after a local upload command reports failure.
- The DMG requires specific verification steps.
- A merge notification test may be intermittent.
- Packaging and publishing are separate operations.

Some of this is already captured by Lokkit's notes and engineering documentation.

I'd extend that into reusable, project-specific workflows.

```text
Project workflows

  Run development server
  Run quick checks
  Run full verification
  Package application
  Verify installer
  Prepare release
  Publish release
```

Each workflow could specify its commands, required capabilities, expected outputs, verification rules and approval requirements.

Agents could discover and reuse them instead of reconstructing the entire process from scratch.

## 10. Better distinction between Built, Verified and Released

**Priority: Medium**

Throughout this process, we had several different definitions of "done."

- The implementation was complete.
- The Build was merged.
- The changes were pushed.
- The artifacts were created.
- The tests ran.
- The artifacts were uploaded.
- Some verification remained outstanding.
- The release was published.

Lokkit could represent these as distinct states.

```text
Implementation     ✓ Complete
Build              ✓ Merged
Repository         ✓ Pushed
Packaging          ✓ Complete
Verification       ⚠ Partial
Distribution       ✓ Published
```

This would make it much easier to understand the actual state of a feature without searching through conversations.

It would also preserve an honest record of which checks were waived at release time.

---

# What I would prioritize

If I were deciding what to improve in Lokkit next, I would group these into four main initiatives.

| Priority | Initiative | Impact |
|---|---|---|
| **P0** | Execution environments and permissions | Removes fundamental limitations on what agents can accomplish |
| **P0** | Intelligent testing and verification | Reduces wasted time, unnecessary tests and misleading failures |
| **P1** | Background commands and job management | Makes long-running operations reliable and observable |
| **P1** | GitHub release management | Completes the development-to-distribution lifecycle |
| **P2** | Native application testing | Enables deeper autonomous verification |
| **P2** | Reusable project workflows | Makes future work progressively easier |

I'd also have a dedicated test-suite audit to identify redundant tests, excessively expensive integration tests, brittle assertions and checks that could be consolidated. **2,039 tests isn't necessarily excessive, but running all of them repeatedly for every small change certainly is.**

## My biggest takeaway

The biggest issue wasn't the intelligence of the agent. It was the capabilities and feedback provided by the environment it was operating in.

We already had an agent capable of understanding the failures, building the application, inspecting the installer, interacting with GitHub and diagnosing the problems.

What it lacked was a reliable way to execute, observe, verify and recover from those operations.

**I would make Lokkit's next major focus its execution and verification layer.** That would improve nearly every existing feature—Discuss, Plan, Build, testing, merging and eventually releasing—rather than just adding another feature on top of the current limitations.
