// The user's Build actions: approve, resume, review, request changes, merge, discard, a plan change's
// delivery, approval and dismissal, saving the setup command and the MCP allowlist, and setting up the engineering docs. `main.ts` calls them from its IPC handlers, always for the sender window's own
// project. No Electron here, so tests drive every path with a fake confirmation.
//
// Invariants 1 and 10: starting, merging and discarding a Build, switching it to a revised plan, and
// saving the setup command, the test command or the MCP allowlist each happen only after `confirm` resolves true, and so does docs setup,
// which is invariant 4's second exception: the one commit Lokkit makes on the user's branch outside a merge. `main.ts` answers it from a
// native dialog whose text is built in policy.ts from this process's own data. Nothing else in the app
// calls Builds.start, merge, discard or switchPlan, or Store.setSetupCommand, setTestCommand or setMcpAllowlist (a test checks). Every
// answer is a result: nothing throws.
//
// ADR-0042: the one other way to start or merge a Build is the user's order. `approveOrdered` and `mergeOrdered` run
// only for an open order the user's own message gave (orders.ts), with no dialog: the order is the user's yes. Each
// checks the order is still open just before `builds.start` or `builds.merge`, which re-run every check of their own.
import { applyInit, planInit, type InitPlan } from "../../docs/docs.ts";
import { SPOKE_FILES } from "../../docs/format.ts";
import type { Builds } from "./builds.ts";
import type { Git } from "./git.ts";
import { mergedNotice, startedNotice, type Orders } from "./orders.ts";
import {
	approveConfirmation, discardConfirmation, docsInitConfirmation, isMcpAllowlist, MAX_MCP_ALLOWLIST, mcpConfirmation, mcpServerViews, mergeConfirmation, revisionConfirmation, setupConfirmation, testConfirmation, type ConnectionScope,
	type Cli, type McpAllowlistResult, type McpServerView,
	type ActionResult, type ApproveResult, type ChangesResult, type Confirmation, type DeliverResult, type DocsInitResult, type DiscardResult, type DismissResult, type MergeResult, type ReviewResult,
	type RevisionResult, type SessionResult, type SetupCommandResult, type TestCommandResult,
} from "./policy.ts";
import type { BuildTarget, Sessions } from "./sessions.ts";
import { commandError, lastRecorded, StoreError, type BuildRecord, type OrderRecord, type Store } from "./store.ts";

export interface ActionsOptions {
	store: Store;
	builds: Pick<Builds, "preflight" | "start" | "review" | "requestChanges" | "mergePreflight" | "runTests" | "merge" | "discard"
		| "revisionPreflight" | "switchPlan" | "dismissPlanChange" | "planChangeDelivered">;
	sessions: Pick<Sessions, "startBuild" | "resumeBuild" | "requestChanges" | "endBuild" | "openPlanner" | "userMcpServers" | "waitForCheckout" | "postNotice" | "postAgentNote" | "postFailedTests">;
	/** ADR-0042: what's in flight, and stopping an order with its notice. */
	orders: Pick<Orders, "fly" | "landed" | "acted" | "stop" | "testing" | "tested">;
	/** Docs setup's reads, and its one commit. */
	git: Pick<Git, "repoState" | "untracked" | "commitPaths">;
	/** Asks the user in a native dialog on the owner's window. True only for the confirm button. */
	confirm(owner: number, confirmation: Confirmation): Promise<boolean>;
}

const CANCELED = { ok: false, error: "Canceled.", canceled: true } as const;
const CHANGED = "The project changed while the confirmation was open, so nothing was started. Approve the plan again.";
const DOCS_CHANGED = "The project's files changed while the confirmation was open, so Lokkit wrote nothing. Set up the docs again.";
const REVISION_CHANGED = "The revision or the Build changed while the confirmation was open, so nothing was switched. Read the revision again.";
const NO_ORDER = "There's no open order from the user for that. Ask the user, and take their order with take_order first.";
const IN_FLIGHT = "Lokkit is already acting on that order.";
const TESTING = "Lokkit is running the tests in this Build. Wait until they finish, or cancel the order, then resume it.";
const MCP_CHANGED = "Your MCP servers or this project's list changed while the confirmation was open, so nothing was saved. Try again.";

export class BuildActions {
	readonly #o: ActionsOptions;
	/** Builds whose worktree the test command has: no session opens there (invariant 5). */
	readonly #testing = new Set<string>();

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

	/**
	 * Opens a paused Build's session again. No confirmation: the user approved this Build, and it gets nothing more.
	 * M10b: a `message` is the user's Reply, sent in place of the fixed first message.
	 */
	resume(owner: number, project: string, { buildId, message }: { buildId: string; message?: string }): Promise<SessionResult> {
		return answer<SessionResult>(() => {
			const { build, target } = this.#target(project, buildId);
			if (this.#testing.has(buildId)) return { ok: false, error: TESTING };
			const kick = build.pendingChange ? "changes" : "resume";
			return message === undefined ? this.#o.sessions.resumeBuild(owner, project, target, kick) : this.#o.sessions.resumeBuild(owner, project, target, kick, message);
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
			const shown = await builds.mergePreflight(project, buildId, head);
			if (!shown.ok) return shown;
			if (!await confirm(owner, mergeConfirmation(shown.preflight))) return CANCELED;
			// M10a: wait for the claim. The hold comes back already taken, so no conversation claims in between;
			// nothing back means the user canceled the wait or closed the window.
			const release = await sessions.waitForCheckout(project, { build: buildId }, owner);
			if (!release) return CANCELED;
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

	// ── Orders (ADR-0042): the conversation's approve_build and merge_build ──

	/**
	 * approve_build: starts the plan's Build on the user's order, with no dialog. Answers once the preflight
	 * passes; the Build starts behind the answer, with the conversation's own window as its owner. A preflight
	 * or start refusal stops the order with Lokkit's own reason.
	 */
	approveOrdered(owner: number, project: string, sessionId: string, planId: string): Promise<OrderedResult> {
		return answer<OrderedResult>(async () => {
			const { store, builds, orders } = this.#o;
			const state = store.snapshot(project);
			const plan = state.plans.find((p) => p.id === planId);
			// The order for this plan, or for the planner whose current draft it is.
			const order = plan && (state.orders ?? []).find((o) => o.conversation === sessionId && o.state === "open" && o.build && o.buildId === undefined
				&& (o.plan === plan.id || (o.plan === undefined && o.planner === plan.thread && plan.status === "draft")));
			if (!plan || !order) return { ok: false, error: NO_ORDER };
			if (!orders.fly(order.id)) return { ok: false, error: IN_FLIGHT };
			let handed = false;
			try {
				// D4: the planner's request if it made one, else the planner's agent on its default model.
				const request = plan.buildRequest;
				const choice = request ? { cli: request.cli, ...(request.model !== undefined ? { model: request.model } : {}), ...(request.effort !== undefined ? { effort: request.effort } : {}) } : {};
				const shown = await builds.preflight(project, planId, choice);
				if (!shown.ok) return this.#stopped(project, order, shown.error);
				handed = true;
				orders.acted(order.id);
				void this.#startOrdered(owner, project, order, planId, shown.preflight.build, choice).finally(() => orders.landed(order.id));
				return { ok: true, text: "Lokkit is starting it." };
			} finally {
				if (!handed) orders.landed(order.id);
			}
		});
	}

	async #startOrdered(owner: number, project: string, order: OrderRecord, planId: string, buildId: string, choice: { cli?: Cli; model?: string; effort?: string }): Promise<void> {
		const { store, builds, sessions, orders } = this.#o;
		try {
			// The open-order gate: a Cancel order or a newer order while the preflight ran starts nothing.
			if (!this.#stillOpen(project, order.id)) return;
			const started = await builds.start(project, planId, buildId, choice);
			if (!started.ok) {
				orders.stop(project, order.id, reasonLine(started.error));
				return;
			}
			sessions.postNotice(order.conversation, startedNotice(store.snapshot(project).plans.find((p) => p.id === planId)?.title ?? planId));
			// A session that can't launch leaves the Build paused, and a paused Build keeps its order (Resume tries again).
			await sessions.startBuild(owner, project, this.#target(project, started.build.id).target, "start");
			// createBuild already named the Build on the order in its own write; this writes only if it didn't.
			store.orderBuilt(project, order.id, planId, started.build.id);
		} catch (error) {
			orders.stop(project, order.id, reasonLine(error instanceof Error ? error.message : String(error)));
		}
	}

	/**
	 * merge_build: merges the plan's Build at `checked` on the user's order, with no dialog. An order that holds
	 * the Build's commit merges only that commit; one given ahead needs passed tests and no unverified task. With a
	 * test command, Lokkit runs those tests itself, behind the answer, and `tests` says nothing.
	 * Answers once the preflight passes; the merge waits for the checkout behind the answer, as a Merge does.
	 */
	mergeOrdered(owner: number, project: string, sessionId: string, planId: string, { checked, tests, note }: { checked: string; tests: "passed" | "none"; note: string }): Promise<OrderedResult> {
		return answer<OrderedResult>(async () => {
			const { store, builds, orders } = this.#o;
			const state = store.snapshot(project);
			const build = state.builds.find((b) => b.plan === planId && b.status === "active");
			const order = build && (state.orders ?? []).find((o) => o.conversation === sessionId && o.state === "open" && o.merge && o.buildId === build.id);
			if (!build || !order) return { ok: false, error: NO_ORDER };
			if (!orders.fly(order.id)) return { ok: false, error: IN_FLIGHT };
			const command = order.head === undefined ? state.testCommand : undefined;
			let handed = false;
			try {
				if (order.head !== undefined && checked !== order.head) {
					return { ok: false, error: `The user's order is to merge the Build at ${order.head}, so Lokkit merges only that commit.` };
				}
				if (order.head === undefined) {
					// D2 and D3: an order given ahead merges only code whose tests passed and whose every task was checked.
					if (command === undefined && tests !== "passed") return this.#stopped(project, order, "The tests didn't pass or couldn't run");
					if ([...build.ticks, ...build.followUps].some((c) => c.unverified)) return this.#stopped(project, order, "A task was committed unverified");
				}
				// A wrong commit, or a Build not finished yet, only refuses the call: the order stays open.
				const tracker = store.tracker(project, build.id);
				if (!tracker.ready) return { ok: false, error: "The Build isn't finished yet, so there's nothing to merge." };
				if (checked !== lastRecorded(tracker.build)) return { ok: false, error: "That isn't the Build's last commit. Read it again with get_work." };
				// What the user must settle (a conflict, uncommitted files, the wrong branch) stops the order.
				const shown = await builds.mergePreflight(project, build.id, checked);
				if (!shown.ok) return this.#stopped(project, order, shown.error);
				handed = true;
				orders.acted(order.id);
				void this.#mergeOrdered(owner, project, order, build, checked, note, command).finally(() => orders.landed(order.id));
				return { ok: true, text: command === undefined ? "Lokkit is merging it." : "Lokkit is running the tests, then merging it." };
			} finally {
				if (!handed) orders.landed(order.id);
			}
		});
	}

	async #mergeOrdered(owner: number, project: string, order: OrderRecord, build: BuildRecord, checked: string, note: string, command: string | undefined): Promise<void> {
		const { store, builds, sessions, orders } = this.#o;
		// Before the wait, so the checkout stays free while the tests run.
		if (command !== undefined && !await this.#testsPass(project, order, build, checked, command)) return;
		// Nothing back: the user canceled the wait (api.ts cancels the order), the user's own Merge of this Build is
		// already waiting (it goes on), or the window closed (the order stays open). Each merges nothing here.
		const release = await sessions.waitForCheckout(project, { build: build.id }, owner);
		if (!release) return;
		try {
			// The open-order gate: a Cancel order, a newer commit or a Discard while waiting merges nothing.
			if (!this.#stillOpen(project, order.id)) return;
			// One writer per worktree (invariant 5): the agent is gone before Lokkit merges and removes it.
			await sessions.endBuild(build.thread);
			const merged = await builds.merge(project, build.id, checked);
			if (!merged.ok) {
				orders.stop(project, order.id, reasonLine(merged.error));
				return;
			}
			const title = store.snapshot(project).plans.find((p) => p.id === build.plan)?.title ?? build.plan;
			sessions.postNotice(order.conversation, mergedNotice(title, merged.commit, order.said));
			if (note.trim()) sessions.postAgentNote(order.conversation, note);
		} catch (error) {
			orders.stop(project, order.id, reasonLine(error instanceof Error ? error.message : String(error)));
		} finally {
			release();
		}
	}

	/**
	 * Runs the test command on the commit the conversation checked. True only for exit code 0 on an order that is still
	 * open and a Build still at that commit; anything else ends here, and stops an order that is still open. Lokkit
	 * quitting leaves it open: the conversation is asked again once it's opened.
	 */
	async #testsPass(project: string, order: OrderRecord, build: BuildRecord, checked: string, command: string): Promise<boolean> {
		const { store, builds, sessions, orders } = this.#o;
		this.#testing.add(build.id);
		try {
			const signal = orders.testing(project, order.id, build.id, checked);
			// One writer per worktree (invariant 5): the agent is gone before Lokkit's command runs there.
			await sessions.endBuild(build.thread);
			const run = await builds.runTests(project, build.id, checked, command, signal);
			if (run.how === "quit" || !this.#stillOpen(project, order.id)) return false;
			if (run.how === "failed") {
				if (run.tail) sessions.postFailedTests(order.conversation, command, run.tail);
				orders.stop(project, order.id, reasonLine(run.reason));
				return false;
			}
			if (lastRecorded(store.tracker(project, build.id).build) !== checked) {
				orders.stop(project, order.id, "The Build changed while Lokkit ran the tests");
				return false;
			}
			if (run.how === "stopped") {
				orders.stop(project, order.id, "The tests were stopped before they finished");
				return false;
			}
			orders.tested(project, order.id);
			return true;
		} catch (error) {
			orders.stop(project, order.id, reasonLine(error instanceof Error ? error.message : String(error)));
			return false;
		} finally {
			this.#testing.delete(build.id);
		}
	}

	/** Whether the order is still open: read from the store just before the call it allows. */
	#stillOpen(project: string, orderId: string): boolean {
		return this.#o.store.snapshot(project).orders?.some((o) => o.id === orderId && o.state === "open") === true;
	}

	/** Stops the order with Lokkit's own reason, and refuses the call with the same words. */
	#stopped(project: string, order: OrderRecord, reason: string): OrderedResult {
		this.#o.orders.stop(project, order.id, reasonLine(reason));
		return { ok: false, error: `${/[.!?]$/.test(reason) ? reason : `${reason}.`} Lokkit stopped the order; tell the user.` };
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
			// M10a: wait for the claim, as a merge does; the plan is read again under the hold.
			const release = await sessions.waitForCheckout(project, { docs: true }, owner);
			if (!release) return CANCELED;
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
			const error = commandError("setupCommand", clean);
			if (error !== undefined) return { ok: false, error };
			const current = store.snapshot(project).setupCommand;
			if ((current ?? "") === clean) return { ok: true, ...(current !== undefined ? { setupCommand: current } : {}) };
			if (!await confirm(owner, setupConfirmation(clean))) return CANCELED;
			const saved = store.setSetupCommand(project, clean);
			return { ok: true, ...(saved !== undefined ? { setupCommand: saved } : {}) };
		});
	}

	/** Saves the project's test command, or removes it when `command` is empty. As the setup command: the user confirms the exact text. */
	setTestCommand(owner: number, project: string, command: string): Promise<TestCommandResult> {
		return answer<TestCommandResult>(async () => {
			const { store, confirm } = this.#o;
			const clean = command.trim();
			const error = commandError("testCommand", clean);
			if (error !== undefined) return { ok: false, error };
			const current = store.snapshot(project).testCommand;
			if ((current ?? "") === clean) return { ok: true, ...(current !== undefined ? { testCommand: current } : {}) };
			if (!await confirm(owner, testConfirmation(clean))) return CANCELED;
			const saved = store.setTestCommand(project, clean);
			return { ok: true, ...(saved !== undefined ? { testCommand: saved } : {}) };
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
			const current = () => store.snapshot(project).mcpAllowlist ?? [];
			const views = async () => {
				const { claude, codex } = await sessions.userMcpServers();
				return mcpServerViews(claude, codex);
			};
			// The list first, before any wait: setConnection built `names` from this same read.
			const before = { current: current(), views: await views() };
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
			const after = { views: await views(), current: current() };
			const same = JSON.stringify(after.current) === JSON.stringify(before.current)
				&& JSON.stringify(added.map((name) => after.views.find((v) => v.name === name))) === JSON.stringify(shown);
			if (!same) return { ok: false, error: MCP_CHANGED };
			return { ok: true, mcpAllowlist: store.setMcpAllowlist(project, wanted) };
		});
	}

	/** One server's switch in Settings: on in this project, or off. The others stay as they are. */
	setConnection(owner: number, project: string, { name, scope }: { name: string; scope: ConnectionScope }): Promise<McpAllowlistResult> {
		return answer<McpAllowlistResult>(() => {
			const others = (this.#o.store.snapshot(project).mcpAllowlist ?? []).filter((n) => n !== name);
			return this.setMcpAllowlist(owner, project, scope === "one" ? [...others, name] : others);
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

/** What approve_build and merge_build answer: Lokkit's words for the agent, or why nothing happened. */
export type OrderedResult = { ok: true; text: string } | { ok: false; error: string };

/** A refusal as one line of at most 200 characters: what a plan change or a stopped order records. */
function oneLine(text: string, fallback = "Lokkit couldn't open the planner."): string {
	return text.replace(/[\u0000-\u001F\u007F]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 200).toWellFormed().trim() || fallback;
}

const reasonLine = (text: string) => oneLine(text, "Lokkit couldn't do that");

/** Turns anything thrown into a refusal, so an action always answers. */
async function answer<R extends ActionResult<object> | SessionResult>(work: () => Promise<R> | R): Promise<R> {
	try {
		return await work();
	} catch (error) {
		const text = error instanceof Error ? error.message : String(error);
		return { ok: false, error: error instanceof StoreError ? text : `Lokkit couldn't do that: ${text}` } as R;
	}
}
