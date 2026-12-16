// The user's Build actions: approve, resume, review, request changes, merge, discard, a plan change's
// delivery, approval and dismissal, saving the setup command and the MCP allowlist, and setting up the engineering docs. `main.ts` calls them from its IPC handlers, always for the sender window's own
// project. No Electron here, so tests drive every path with a fake confirmation.
//
// Invariants 1 and 10: starting, merging and discarding a Build, switching it to a revised plan, and
// saving the setup command or the MCP allowlist each happen only after `confirm` resolves true, and so does docs setup,
// which is invariant 4's second exception: the one commit Lokkit makes on the user's branch outside a merge. `main.ts` answers it from a
// native dialog whose text is built in policy.ts from this process's own data. Nothing else in the app
// calls Builds.start, merge, discard or switchPlan, or Store.setSetupCommand or setMcpAllowlist (a test checks). Every
// answer is a result: nothing throws.
import { applyInit, planInit, type InitPlan } from "../../docs/docs.ts";
import { SPOKE_FILES } from "../../docs/format.ts";
import type { Builds } from "./builds.ts";
import type { Git } from "./git.ts";
import {
	approveConfirmation, discardConfirmation, docsInitConfirmation, isMcpAllowlist, MAX_MCP_ALLOWLIST, mcpConfirmation, mcpServerViews, mergeConfirmation, revisionConfirmation, setupConfirmation,
	type Cli, type McpAllowlistResult, type McpServerView,
	type ActionResult, type ApproveResult, type ChangesResult, type Confirmation, type DeliverResult, type DocsInitResult, type DiscardResult, type DismissResult, type MergeResult, type ReviewResult,
	type RevisionResult, type SessionResult, type SetupCommandResult,
} from "./policy.ts";
import type { BuildTarget, Sessions } from "./sessions.ts";
import { MAX_SETUP_COMMAND, StoreError, type BuildRecord, type Store } from "./store.ts";

export interface ActionsOptions {
	store: Store;
	builds: Pick<Builds, "preflight" | "start" | "review" | "requestChanges" | "mergePreflight" | "merge" | "discard"
		| "revisionPreflight" | "switchPlan" | "dismissPlanChange" | "planChangeDelivered">;
	sessions: Pick<Sessions, "startBuild" | "resumeBuild" | "requestChanges" | "endBuild" | "openPlanner" | "userMcpServers" | "checkoutBusy" | "holdCheckout">;
	/** Docs setup's reads, and its one commit. */
	git: Pick<Git, "repoState" | "untracked" | "commitPaths">;
	/** Asks the user in a native dialog on the owner's window. True only for the confirm button. */
	confirm(owner: number, confirmation: Confirmation): Promise<boolean>;
}

const CANCELED = { ok: false, error: "Canceled.", canceled: true } as const;
// M8b: a live Code session may be changing the checkout, so nothing else writes it meanwhile (ADR-0025).
const CODE_LIVE_MERGE = "A Code conversation is running in this project and may be changing its files. Close it, then merge.";
const CODE_LIVE_DOCS = "A Code conversation is running in this project and may be changing its files. Close it, then set up the docs.";
// M9a: Home edits the checkout too, during its turns (ADR-0025 as amended).
const HOME_BUSY_MERGE = "Home is working in this project and may be changing its files. Wait for it to finish, then merge.";
const HOME_BUSY_DOCS = "Home is working in this project and may be changing its files. Wait for it to finish, then set up the docs.";
/** What a message to Home or Code gets while Lokkit holds the checkout. */
export const MERGE_HOLD = "Lokkit is merging into this checkout. Send again in a moment.";
export const DOCS_HOLD = "Lokkit is setting up the docs in this checkout. Send again in a moment.";
const busyMerge = (busy: "code" | "home" | undefined) => busy && { ok: false as const, error: busy === "code" ? CODE_LIVE_MERGE : HOME_BUSY_MERGE };
const busyDocs = (busy: "code" | "home" | undefined) => busy && { ok: false as const, error: busy === "code" ? CODE_LIVE_DOCS : HOME_BUSY_DOCS };
const CHANGED = "The project changed while the confirmation was open, so nothing was started. Approve the plan again.";
const DOCS_CHANGED = "The project's files changed while the confirmation was open, so Lokkit wrote nothing. Set up the docs again.";
const REVISION_CHANGED = "The revision or the Build changed while the confirmation was open, so nothing was switched. Read the revision again.";
const MCP_CHANGED = "Your MCP servers or this project's list changed while the confirmation was open, so nothing was saved. Open MCP Servers again.";

export class BuildActions {
	readonly #o: ActionsOptions;

	constructor(options: ActionsOptions) {
		this.#o = options;
	}

	/**
	 * Approve: the confirmation shows what Lokkit read just before it, and the Build starts only if
	 * that still holds afterwards. An agent's request_build, or a branch switch in a terminal, while
	 * the dialog is open can't change what the user agreed to.
	 */
	approve(owner: number, project: string, { planId, cli, model, effort }: { planId: string; cli?: Cli; model?: string; effort?: string }): Promise<ApproveResult> {
		return answer<ApproveResult>(async () => {
			const { builds, sessions, confirm } = this.#o;
			// M9b: the user's agent, when chosen, is the one both reads and the start use, so a request_build
			// made while the dialog is open can't change it; without one, a changed request is refused below.
			const choice = { ...(cli !== undefined ? { cli } : {}), ...(model !== undefined ? { model } : {}), ...(effort !== undefined ? { effort } : {}) };
			const shown = await builds.preflight(project, planId, choice);
			if (!shown.ok) return shown;
			if (!await confirm(owner, approveConfirmation(shown.preflight))) return CANCELED;
			const now = await builds.preflight(project, planId, choice);
			if (!now.ok) return now;
			const [a, b] = [shown.preflight, now.preflight];
			if (a.cli !== b.cli || a.baseBranch !== b.baseBranch || a.baseSha !== b.baseSha || a.setupCommand !== b.setupCommand || a.plan.title !== b.plan.title || a.plan.taskCount !== b.plan.taskCount
				// The model the dialog named, by id and label, with its effort (M8b): a new list can't swap it.
				|| a.model?.id !== b.model?.id || a.model?.label !== b.model?.label || a.effort !== b.effort) {
				return { ok: false, error: CHANGED };
			}
			// The id the confirmation's worktree path was made from.
			const started = await builds.start(project, planId, a.build, choice);
			if (!started.ok) return started;
			const session = await sessions.startBuild(owner, project, this.#target(project, started.build.id).target, "start");
			return { ok: true, build: started.build.id, session };
		});
	}

	/** Opens a paused Build's session again. No confirmation: the user approved this Build, and it gets nothing more. */
	resume(owner: number, project: string, { buildId }: { buildId: string }): Promise<SessionResult> {
		return answer<SessionResult>(() => {
			const { build, target } = this.#target(project, buildId);
			return this.#o.sessions.resumeBuild(owner, project, target, build.pendingChange ? "changes" : "resume");
		});
	}

	review(project: string, buildId: string): Promise<ReviewResult> {
		return answer<ReviewResult>(() => this.#o.builds.review(project, buildId));
	}

	/** Stores the user's note, then ends the Build's running session and relaunches it to make the changes. */
	requestChanges(owner: number, project: string, { buildId, note }: { buildId: string; note: string }): Promise<ChangesResult> {
		return answer<ChangesResult>(async () => {
			const marked = await this.#o.builds.requestChanges(project, buildId, note);
			if (!marked.ok) return marked;
			return { ok: true, session: await this.#o.sessions.requestChanges(owner, project, this.#target(project, buildId).target) };
		});
	}

	/** Merge: of the commit the review showed, after the confirmation, with the Build's session ended first. */
	merge(owner: number, project: string, { buildId, head }: { buildId: string; head: string }): Promise<MergeResult> {
		return answer<MergeResult>(async () => {
			const { builds, sessions, confirm } = this.#o;
			const before = busyMerge(sessions.checkoutBusy(project));
			if (before) return before;
			const shown = await builds.mergePreflight(project, buildId, head);
			if (!shown.ok) return shown;
			if (!await confirm(owner, mergeConfirmation(shown.preflight))) return CANCELED;
			// Checked again: a Code session may have started, or Home a turn, while the dialog was open.
			const after = busyMerge(sessions.checkoutBusy(project));
			if (after) return after;
			// No await since the check: from here Home and Code wait until the merge ends (M9a).
			const release = sessions.holdCheckout(project, MERGE_HOLD);
			try {
				// One writer per worktree (invariant 5): the agent is gone before Lokkit merges and removes it.
				await sessions.endBuild(this.#build(project, buildId).thread);
				// Checked again inside: the Build must still be the one reviewed, and still mergeable.
				const merged = await builds.merge(project, buildId, head);
				if (!merged.ok) return merged;
				return { ok: true, kind: merged.kind, commit: merged.commit, warnings: merged.warnings };
			} finally {
				release();
			}
		});
	}

	discard(owner: number, project: string, buildId: string): Promise<DiscardResult> {
		return answer<DiscardResult>(async () => {
			const { store, builds, sessions, confirm } = this.#o;
			const build = this.#build(project, buildId);
			if (build.status !== "active") return { ok: false, error: `Build ${build.id} is ${build.status}, so there's nothing to discard.` };
			const title = store.snapshot(project).plans.find((plan) => plan.id === build.plan)?.title ?? build.plan;
			if (!await confirm(owner, discardConfirmation(title, build.ticks.length + build.followUps.length))) return CANCELED;
			await sessions.endBuild(build.thread);
			const discarded = await builds.discard(project, buildId);
			return discarded.ok ? { ok: true } : discarded;
		});
	}

	// ── A plan change (ADR-0018) ──

	/**
	 * Opens the planner thread that wrote the Build's plan with the fixed planChange message. No
	 * confirmation: it only starts the planner on a proposal that exists, and nothing in the Build
	 * changes (ADR-0002's amendment). Once per proposal; again only after a failed delivery, on the
	 * user's retry. A failure is recorded on the change.
	 */
	deliverPlanChange(owner: number, project: string, { buildId }: { buildId: string }): Promise<DeliverResult> {
		return answer<DeliverResult>(async () => {
			const { store, builds, sessions } = this.#o;
			const build = this.#build(project, buildId);
			const change = build.planChange;
			if (build.status !== "active" || !change) return { ok: false, error: `Build ${build.id} has no plan change waiting.` };
			if (change.deliveredAt !== undefined && change.error === undefined) return { ok: false, error: "The planner already has this proposal." };
			const state = store.snapshot(project);
			const plan = state.plans.find((p) => p.id === build.plan);
			const thread = state.threads.find((t) => t.id === plan?.thread);
			const marked = builds.planChangeDelivered(project, build.id);
			if (!marked.ok) return marked;
			const session = thread
				? await sessions.openPlanner(owner, project, thread)
				: { ok: false as const, error: "Lokkit has no saved thread for the planner that wrote this plan." };
			if (!session.ok) builds.planChangeDelivered(project, build.id, oneLine(session.error));
			return { ok: true, session };
		});
	}

	/**
	 * Approve revision: the confirmation shows what the preflight read just before it, and the switch
	 * happens only if the preflight reads the same afterwards. The Build's session ends, the Build
	 * switches to the revision, and its session resumes on it.
	 */
	approveRevision(owner: number, project: string, { buildId, planId }: { buildId: string; planId: string }): Promise<RevisionResult> {
		return answer<RevisionResult>(async () => {
			const { builds, sessions, confirm } = this.#o;
			const shown = builds.revisionPreflight(project, buildId, planId);
			if (!shown.ok) return shown;
			if (!await confirm(owner, revisionConfirmation(shown.preflight))) return CANCELED;
			const now = builds.revisionPreflight(project, buildId, planId);
			if (!now.ok) return now;
			if (JSON.stringify(now.preflight) !== JSON.stringify(shown.preflight)) return { ok: false, error: REVISION_CHANGED };
			// One writer per worktree (invariant 5): the agent is gone before its plan changes under it.
			await sessions.endBuild(this.#build(project, buildId).thread);
			// Checked again inside, in the Build's queue, against what the user saw.
			const switched = await builds.switchPlan(project, buildId, planId, shown.preflight);
			if (!switched.ok) return switched;
			return { ok: true, session: await sessions.resumeBuild(owner, project, this.#target(project, buildId).target, "resume") };
		});
	}

	/**
	 * Dismiss proposal: no confirmation, since nothing in the Build changes. The agent was told to
	 * wait for the user's decision, so its session ends and resumes with the dismissed kick, as
	 * approval resumes it (MF6, roadmap row 61).
	 */
	dismissPlanChange(owner: number, project: string, { buildId }: { buildId: string }): Promise<DismissResult> {
		return answer<DismissResult>(async () => {
			const { builds, sessions } = this.#o;
			const dismissed = await builds.dismissPlanChange(project, buildId);
			if (!dismissed.ok) return dismissed;
			// One writer per worktree (invariant 5): the waiting agent is gone before the new one starts.
			await sessions.endBuild(this.#build(project, buildId).thread);
			return { ok: true, session: await sessions.resumeBuild(owner, project, this.#target(project, buildId).target, "dismissed") };
		});
	}

	/**
	 * Docs setup (ADR-0009): the confirmation lists what the init plan read just before it, and
	 * nothing is written unless the plan reads the same afterwards. Never overwrites a file. Commits
	 * only the files it created and the pointer-block files that had no uncommitted changes, with no
	 * hooks and no signing; a pointer-block file with the user's changes is written and left for them.
	 */
	initDocs(owner: number, project: string): Promise<DocsInitResult> {
		return answer<DocsInitResult>(async () => {
			const { git, sessions, confirm } = this.#o;
			const before = busyDocs(sessions.checkoutBusy(project));
			if (before) return before;
			const shown = await planInit(project);
			if (!shown.create.length && !shown.pointerBlocks.length) return { ok: false, error: "This project's engineering docs are already set up." };
			// Whether Lokkit can commit, and the pointer-block files with the user's own uncommitted changes, which stay theirs to commit.
			const read = async (plan: InitPlan) => {
				const repo = await git.repoState(project);
				const dirty = repo.ok ? [...repo.changes, ...(await Promise.all(SPOKE_FILES.map((file) => git.untracked(project, file)))).flat()] : [];
				return { commits: repo.ok && repo.branch !== null && repo.identity, left: plan.pointerBlocks.filter((file) => dirty.includes(file)) };
			};
			const { commits, left } = await read(shown);
			if (!await confirm(owner, docsInitConfirmation(shown, left, commits))) return CANCELED;
			const after = busyDocs(sessions.checkoutBusy(project));
			if (after) return after;
			// No await since the check: from here Home and Code wait until the setup ends (M9a).
			const release = sessions.holdCheckout(project, DOCS_HOLD);
			try {
				const now = await planInit(project);
				const again = await read(now);
				if (!samePlan(shown, now) || again.commits !== commits || JSON.stringify(again.left) !== JSON.stringify(left)) return { ok: false, error: DOCS_CHANGED };
				const result = await applyInit(project, now);
				const base = { created: result.created, pointerBlocks: result.pointerBlocks, skipped: result.skipped, left: result.pointerBlocks.filter((file) => left.includes(file)) };
				if (!commits) {
					return { ok: true, ...base, commit: null, message: "Lokkit wrote the docs and committed nothing: the project isn't on a branch of a git repository Lokkit can commit to." };
				}
				const paths = [...result.created, ...result.pointerBlocks.filter((file) => !left.includes(file))];
				const commit = await git.commitPaths(project, paths, "Set up engineering docs\n\nLokkit-Docs: init\n");
				return { ok: true, ...base, commit, ...(commit === null ? { message: "Nothing Lokkit wrote needed a commit." } : {}) };
			} finally {
				release();
			}
		});
	}

	/** Saves the project's setup command, or removes it when `command` is empty. It runs outside any sandbox, so the user confirms the exact text. */
	setSetupCommand(owner: number, project: string, command: string): Promise<SetupCommandResult> {
		return answer<SetupCommandResult>(async () => {
			const { store, confirm } = this.#o;
			const clean = command.trim();
			// The store's rule, checked before the dialog: its text must be the one line that would be saved.
			if (clean.length > MAX_SETUP_COMMAND || /[\u0000-\u001F\u007F]/.test(clean) || !clean.isWellFormed()) {
				return { ok: false, error: `A setup command is one line of at most ${MAX_SETUP_COMMAND} characters.` };
			}
			const current = store.snapshot(project).setupCommand;
			if ((current ?? "") === clean) return { ok: true, ...(current !== undefined ? { setupCommand: current } : {}) };
			if (!await confirm(owner, setupConfirmation(clean))) return CANCELED;
			const saved = store.setSetupCommand(project, clean);
			return { ok: true, ...(saved !== undefined ? { setupCommand: saved } : {}) };
		});
	}

	/**
	 * Saves the project's MCP allowlist (row 43): the user-level servers its sessions may run outside
	 * the sandbox, in every mode. Read, confirm, read again: the user's servers and the project's list
	 * are read before the dialog and again after it, and nothing is saved if either changed.
	 */
	setMcpAllowlist(owner: number, project: string, names: readonly string[]): Promise<McpAllowlistResult> {
		return answer<McpAllowlistResult>(async () => {
			const { store, sessions, confirm } = this.#o;
			if (!isMcpAllowlist(names)) return { ok: false, error: `Pick at most ${MAX_MCP_ALLOWLIST} different MCP servers by name.` };
			const wanted = [...names].sort();
			const read = async () => {
				const { claude, codex } = await sessions.userMcpServers();
				return { views: mcpServerViews(claude, codex), current: store.snapshot(project).mcpAllowlist ?? [] };
			};
			const before = await read();
			const added = wanted.filter((name) => !before.current.includes(name));
			const removed = before.current.filter((name) => !wanted.includes(name));
			if (added.length === 0 && removed.length === 0) return { ok: true, mcpAllowlist: before.current };
			const shown: McpServerView[] = [];
			for (const name of added) {
				const view = before.views.find((v) => v.name === name);
				if (!view) return { ok: false, error: `There's no MCP server named ${name} in your Claude Code or Codex user settings.` };
				shown.push(view);
			}
			if (!await confirm(owner, mcpConfirmation(shown, removed))) return CANCELED;
			const after = await read();
			const same = JSON.stringify(after.current) === JSON.stringify(before.current)
				&& JSON.stringify(added.map((name) => after.views.find((v) => v.name === name))) === JSON.stringify(shown);
			if (!same) return { ok: false, error: MCP_CHANGED };
			return { ok: true, mcpAllowlist: store.setMcpAllowlist(project, wanted) };
		});
	}

	/** A Build of this project, from the store. Another project's id isn't here. */
	#build(project: string, buildId: string): BuildRecord {
		const build = this.#o.store.snapshot(project).builds.find((b) => b.id === buildId);
		if (!build) throw new StoreError(`There's no Build ${JSON.stringify(buildId)} in this project.`);
		return build;
	}

	/** What a session needs to run an active Build: all of it from the store's records. */
	#target(project: string, buildId: string): { build: BuildRecord; target: BuildTarget } {
		const state = this.#o.store.snapshot(project);
		const build = this.#build(project, buildId);
		if (build.status !== "active") throw new StoreError(`Build ${build.id} is ${build.status}, so it has no session to open.`);
		const thread = state.threads.find((t) => t.id === build.thread);
		return {
			build,
			target: {
				id: build.id, thread: build.thread, cli: build.cli, worktree: build.worktree,
				otherWorktrees: state.builds.filter((b) => b.status === "active" && b.id !== build.id).map((b) => b.worktree),
				createdAt: thread?.createdAt ?? build.createdAt,
				...(thread?.claudeSessionId ? { claudeSessionId: thread.claudeSessionId } : {}),
				...(thread?.codexThreadId ? { codexThreadId: thread.codexThreadId } : {}),
				// Chosen at approval (M8b): every launch of the Build's session uses them.
				...(build.model !== undefined ? { model: build.model } : {}), ...(build.effort !== undefined ? { effort: build.effort } : {}),
			},
		};
	}
}

/** The same files to create, with the same content, the same skipped, and the same pointer blocks. */
function samePlan(a: InitPlan, b: InitPlan): boolean {
	const key = (plan: InitPlan) => JSON.stringify([plan.create.map((file) => [file.path, file.content]), plan.skip, plan.pointerBlocks]);
	return key(a) === key(b);
}

/** A session's refusal as the one line a plan change records. */
function oneLine(text: string): string {
	return text.replace(/[\u0000-\u001F\u007F]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 200).toWellFormed().trim() || "Lokkit couldn't open the planner.";
}

/** Turns anything thrown into a refusal, so an action always answers. */
async function answer<R extends ActionResult<object> | SessionResult>(work: () => Promise<R> | R): Promise<R> {
	try {
		return await work();
	} catch (error) {
		const text = error instanceof Error ? error.message : String(error);
		return { ok: false, error: error instanceof StoreError ? text : `Lokkit couldn't do that: ${text}` } as R;
	}
}
