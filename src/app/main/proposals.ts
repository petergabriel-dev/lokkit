// Proposal cards (M8c, ADR-0026): an agent suggests the next step (an agent, model or mode) as a
// card written in OpenUI Lang, and only the user's click acts. This file is the cards' whole
// vocabulary and every check on them. It imports no Node built-ins, because the renderer bundles it
// too (task 8), and only types from policy.ts. Cards are agent-written: untrusted (invariant 10).
import { createLibrary, createParser, defineComponent, type ElementNode } from "@openuidev/lang-core";
import { z } from "zod/v4";
import type { Cli, Mode, ModelOption } from "./policy.ts";

/** What a click on a card may ask for: each maps to a window request the server checks in full. */
export type ProposalAction =
	| { kind: "switch-agent"; cli: Cli; model?: string; effort?: string }
	| { kind: "set-model"; model: string; effort?: string }
	// M9a: Home hands its discussion to a Plan conversation. The click always names the agent; the card may not.
	| { kind: "plan-handoff"; cli?: Cli; model?: string; effort?: string }
	// M10c (ADR-0032): a conversation offers to commit its own edits. Its click is offer:commit, never this action.
	| { kind: "commit-offer"; files: string[]; message: string };

export type ProposalKind = ProposalAction["kind"];

/** Each agent's last reported model list, as the server saves it (models.json). */
export type ModelLists = Partial<Record<Cli, readonly ModelOption[]>>;

/** The calling session, as the server knows it: never from the agent's arguments. */
export interface ProposalContext {
	cli: Cli;
	mode: Mode;
	/** This session's own model list, once its agent has reported one. */
	models?: readonly ModelOption[];
	/** Both agents' saved lists. */
	saved: ModelLists;
	/** M9a, Home only: the project's planner default, which a PlanHandoff with no agent of its own falls back to. */
	plannerDefault?: { cli: Cli; model?: string; effort?: string };
}

/** Section 1 of the M8c plan. Over a cap is refused, never cut: a cut card is a different card. */
export const PROPOSAL_LIMITS = { ui: 4096, actions: 3, reason: 200, options: 16 * 1024 } as const;
/** M10c: a CommitOffer's files and message (the store checks each path again; offers.ts against the claim). */
export const OFFER_LIMITS = { files: 100, path: 4096, message: 2000 } as const;

const MODEL_ID = /^[\w.:-]{1,128}$/;
const EFFORT = /^[\w-]{1,32}$/;
const CLIS: readonly Cli[] = ["claude", "codex"];
const AGENT: Readonly<Record<Cli, string>> = { claude: "Claude Code", codex: "Codex" };

/** The actions each mode may propose. A Build proposes nothing (it keeps the agent and mode it was approved with). */
const MODE = { home: "Home", plan: "Plan", build: "Build" };
export const ALLOWED: Readonly<Record<Mode, readonly ProposalKind[]>> = {
	plan: ["switch-agent", "set-model"],
	build: [],
	// M9a: Home hands off to Plan, and may change its own agent or model; only Home hands off.
	// M10c: only a conversation offers to commit its own edits.
	home: ["plan-handoff", "switch-agent", "set-model", "commit-offer"],
};

// ── The library: one set of names and prop schemas for the server's parser and the renderer ──

const cli = z.enum(CLIS as [Cli, Cli]).describe('"claude" (Claude Code) or "codex" (Codex).');
const model = z.string().describe("A model id from the list propose gave, exactly.");
const effort = z.string().describe("An effort level that model offers, from the same list.");

/** Each component's name, its OpenUI Lang signature (prop order is argument order) and the action kind it asks for. */
export const COMPONENTS = {
	SwitchAgent: { kind: "switch-agent", description: "Continue this conversation with the other agent, in a fresh session that starts from its record.", props: z.object({ cli, model: model.optional(), effort: effort.optional() }) },
	SetModel: { kind: "set-model", description: "Change this conversation's model and effort, from its next turn.", props: z.object({ model, effort: effort.optional() }) },
	CommitOffer: { kind: "commit-offer", description: "Offer to commit the files you changed in this conversation, with a one-line commit message. Alone on its card. It commits nothing: Lokkit commits only when the user clicks Commit, and keeps only files that changed while you held the checkout.", props: z.object({ files: z.array(z.string()).describe(`1 to ${OFFER_LIMITS.files} paths relative to the project's top folder, exactly as git shows them.`), message: z.string().describe(`The commit message: 1 to ${OFFER_LIMITS.message} characters, its first line a short summary.`) }) },
	PlanHandoff: { kind: "plan-handoff", description: "Hand this discussion to a new Plan conversation, which plans from its record. The user picks the agent, model and effort on the card; leave them out to offer the planner default.", props: z.object({ cli: cli.optional(), model: model.optional(), effort: effort.optional() }) },
} as const satisfies Record<string, { kind: ProposalKind; description: string; props: z.ZodObject }>;

export type ActionComponent = keyof typeof COMPONENTS;
export const ROOT = "ProposalCard";
const BY_KIND = Object.fromEntries(Object.entries(COMPONENTS).map(([name, c]) => [c.kind, name])) as Record<ProposalKind, ActionComponent>;

/**
 * The library with these renderers: the server passes placeholders (it only parses), the renderer
 * its React components. Both get the same schemas, so what the server accepted is what the page draws.
 */
export function proposalLibrary<C>(render: Record<typeof ROOT | ActionComponent, C>) {
	const actions = Object.fromEntries(Object.entries(COMPONENTS).map(([name, c]) => [name, defineComponent({ name, description: c.description, props: c.props, component: render[name as ActionComponent] })]));
	const refs = Object.values(actions).map((a) => a.ref) as [z.ZodType, z.ZodType, ...z.ZodType[]];
	const card = defineComponent({
		name: ROOT,
		description: "One suggestion for the user's next step. Nothing happens unless the user clicks one of its actions.",
		props: z.object({
			reason: z.string().describe(`Why, in one line of at most ${PROPOSAL_LIMITS.reason} characters.`),
			actions: z.array(z.union(refs)).describe(`1 to ${PROPOSAL_LIMITS.actions} actions.`),
		}),
		component: render[ROOT],
	});
	return createLibrary({ components: [card, ...Object.values(actions)], root: ROOT });
}

let server: { library: ReturnType<typeof proposalLibrary<null>>; parser: ReturnType<typeof createParser> } | undefined;
function serverLibrary() {
	if (!server) {
		const library = proposalLibrary<null>({ ProposalCard: null, SwitchAgent: null, SetModel: null, PlanHandoff: null, CommitOffer: null });
		server = { library, parser: createParser(library.toJSONSchema(), library.root) };
	}
	return server;
}

// ── What propose without arguments returns ──

/** The calling session's agent, mode, allowed actions, both model lists and the card syntax, at most 16 KiB. */
export function proposalOptions(ctx: ProposalContext): string {
	const allowed = ALLOWED[ctx.mode].map((kind) => BY_KIND[kind]);
	const rules = [
		`This conversation is ${AGENT[ctx.cli]} in ${ctx.mode === "build" ? "a Build" : MODE[ctx.mode]}. Use only these actions: ${allowed.join(", ") || "none"}.`,
		`The root statement is root = ProposalCard(reason, [actions]), with 1 to ${PROPOSAL_LIMITS.actions} actions and a reason of at most ${PROPOSAL_LIMITS.reason} characters on one line.`,
		"A model and effort must come from the lists below, for the agent the action names; SetModel uses this conversation's own list. An effort needs a model.",
		`SwitchAgent names the other agent, ${AGENT[ctx.cli === "claude" ? "codex" : "claude"]}.`,
		...(ctx.mode === "home" ? [
			"At most one PlanHandoff per card, only once you and the user agree on the work. A model needs its agent (cli). The user can change all three on the card before clicking Plan.",
			"After a turn that changed files, show one card with one CommitOffer listing exactly the files you changed and a one-line message; it commits nothing. A CommitOffer goes alone on its card.",
		] : []),
		"Pass the whole program as propose's ui argument. The card changes nothing: never say a switch or a new conversation has happened.",
	];
	const syntax = serverLibrary().library.prompt({ preamble: "A Lokkit proposal card, written in OpenUI Lang.", additionalRules: rules });
	const view = (labels: boolean, max: number) => {
		const list = (models: readonly ModelOption[] | undefined) => {
			if (!models) return "not listed yet";
			const shown = models.slice(0, max).map((m) => ({ id: m.id, ...(labels ? { label: m.label } : {}), efforts: m.efforts }));
			return models.length > max ? { models: shown, notShown: models.length - max } : shown;
		};
		return JSON.stringify({
			agent: ctx.cli, mode: ctx.mode, actions: allowed,
			...(ctx.mode === "home" ? { plannerDefault: ctx.plannerDefault ?? "none: Home's own agent and its default model" } : {}),
			models: { thisConversation: list(ctx.models), claude: list(ctx.saved.claude), codex: list(ctx.saved.codex) },
		}, null, 1);
	};
	// ponytail: a list too long for 16 KiB loses its labels, then its tail (said in notShown). Lists are a few dozen models today.
	for (const [labels, max] of [[true, 64], [false, 64], [false, 16], [false, 4]] as const) {
		const text = `${view(labels, max)}\n\n${syntax}`;
		if (new TextEncoder().encode(text).length <= PROPOSAL_LIMITS.options) return text;
	}
	return `${view(false, 0)}\n\n${syntax}`;
}

// ── Checking a card ──

/**
 * Whether a card the server already checked still parses into one ProposalCard with no errors: the
 * renderer's test before it draws one, so a card that can't be drawn shows its summary instead.
 */
export function proposalParses(ui: string): boolean {
	if (typeof ui !== "string" || new TextEncoder().encode(ui).length > PROPOSAL_LIMITS.ui) return false;
	const { root, meta } = serverLibrary().parser.parse(ui);
	return root?.typeName === ROOT && !meta.incomplete && meta.unresolved.length === 0 && meta.errors.every((e) => e.severity === "warning");
}

export type ParsedProposal = { ok: true; reason: string; actions: ProposalAction[]; summary: string } | { ok: false; error: string };

const fail = (error: string): ParsedProposal => ({ ok: false, error });
const str = (value: unknown): value is string => typeof value === "string";

/**
 * Parses a card with OpenUI's parser and checks it against the calling session: one ProposalCard,
 * 1 to 3 actions this mode allows, each naming models and efforts from the right list. Returns the
 * checked actions and a one-line summary made from Lokkit's own labels, or an error for the agent.
 */
export function parseProposal(ui: unknown, ctx: ProposalContext): ParsedProposal {
	if (ctx.mode === "build") return fail("propose isn't available in a Build session.");
	if (!str(ui) || ui.trim() === "") return fail("ui must be the card's OpenUI Lang program, as a string.");
	if (new TextEncoder().encode(ui).length > PROPOSAL_LIMITS.ui) return fail(`The card is over ${PROPOSAL_LIMITS.ui} bytes. Write a shorter one.`);
	const result = serverLibrary().parser.parse(ui);
	const errors = result.meta.errors.filter((e) => e.severity !== "warning");
	if (errors.length) return fail(`The card doesn't parse: ${errors.slice(0, 3).map((e) => `${e.component}${e.path ? ` ${e.path}` : ""}: ${e.message}`).join("; ")}. Call propose without arguments for the syntax.`);
	if (result.meta.incomplete) return fail("The card is incomplete: a string, call or list isn't closed.");
	if (result.meta.unresolved.length) return fail(`The card names statements it never defines: ${result.meta.unresolved.slice(0, 5).join(", ")}.`);
	if (result.meta.orphaned.length) return fail(`The card defines statements it never uses: ${result.meta.orphaned.slice(0, 5).join(", ")}. Every statement must be part of the card.`);
	// OpenUI doesn't flag a root of another component (probe O5d), so Lokkit checks it.
	const root = result.root;
	if (!root || root.typeName !== ROOT) return fail(`The root statement must be root = ${ROOT}(reason, [actions]).`);
	if (root.hasDynamicProps) return fail("A card must use plain values, not variables or functions.");
	const reason = cardReason(root.props.reason);
	if (!reason.ok) return fail(reason.error);
	const nodes = root.props.actions;
	if (!Array.isArray(nodes) || nodes.length < 1 || nodes.length > PROPOSAL_LIMITS.actions) return fail(`A card has 1 to ${PROPOSAL_LIMITS.actions} actions.`);
	const actions: ProposalAction[] = [];
	for (const node of nodes) {
		const checked = cardAction(node, ctx);
		if (typeof checked === "string") return fail(checked);
		actions.push(checked);
	}
	if (actions.filter((a) => a.kind === "plan-handoff").length > 1) return fail("A card has at most one PlanHandoff.");
	const offer = actions.find((a) => a.kind === "commit-offer");
	if (offer && actions.length > 1) return fail("A CommitOffer goes alone on its card.");
	if (offer) return { ok: true, reason: reason.text, actions, summary: offerSummary(offer.files.length, offer.message) };
	const lists = { ...ctx.saved, ...(ctx.models ? { [ctx.cli]: ctx.models } : {}) };
	const labels = actions.map((a) => (a.kind === "plan-handoff" ? handoffSummary(handoffChoice(a, ctx), ctx.saved) : actionLabel(a, ctx.cli, lists)));
	return { ok: true, reason: reason.text, actions, summary: `Suggestion: ${labels.join(" · ")}. ${reason.text}` };
}

function cardReason(value: unknown): { ok: true; text: string } | { ok: false; error: string } {
	if (!str(value)) return { ok: false, error: "The reason must be a string." };
	if (/[\r\n]/.test(value)) return { ok: false, error: "The reason must be one line." };
	// chatText's cleaning (policy.ts), without Buffer so the renderer can bundle this file; a tab becomes a space.
	const text = value.replace(/\t/g, " ").replace(/[\u0000-\u001F\u007F-\u009F]/g, "").toWellFormed().trim();
	if (text.length < 1 || text.length > PROPOSAL_LIMITS.reason) return { ok: false, error: `The reason must be 1 to ${PROPOSAL_LIMITS.reason} characters.` };
	return { ok: true, text };
}

const isElement = (node: unknown): node is ElementNode => typeof node === "object" && node !== null && (node as ElementNode).type === "element";

/** One action node checked against the session, or the reason it's refused. */
function cardAction(node: unknown, ctx: ProposalContext): ProposalAction | string {
	if (!isElement(node) || !(node.typeName in COMPONENTS)) return "Each action must be one of the action components.";
	if (node.hasDynamicProps) return `${node.typeName} must use plain values, not variables or functions.`;
	const name = node.typeName as ActionComponent;
	const kind = COMPONENTS[name].kind;
	if (!ALLOWED[ctx.mode].includes(kind)) return `${name} isn't available in ${MODE[ctx.mode]}. Use only: ${ALLOWED[ctx.mode].map((k) => BY_KIND[k]).join(", ")}.`;
	const p = node.props;
	const action = proposalAction({ kind, ...Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined && v !== null)) });
	if (!action) return `${name}'s values aren't valid.`;
	const other: Cli = ctx.cli === "claude" ? "codex" : "claude";
	switch (action.kind) {
		case "switch-agent":
			if (action.cli !== other) return `SwitchAgent must name the other agent, "${other}".`;
			return modelCheck(name, action, ctx.saved[action.cli], action.cli) ?? action;
		case "set-model":
			if (!ctx.models) return "This conversation hasn't listed its models yet.";
			return modelCheck(name, action, ctx.models, ctx.cli) ?? action;
		case "plan-handoff":
			if (action.cli === undefined) return action.model === undefined && action.effort === undefined ? action : "PlanHandoff: a model needs its agent (cli).";
			return modelCheck(name, action, ctx.saved[action.cli], action.cli) ?? action;
		case "commit-offer":
			return action;
	}
}

/** Lokkit's one-line summary of a commit offer: its file count and its message's first line, cut at 120. */
export function offerSummary(files: number, message: string): string {
	const line = message.split("\n", 1)[0]!.replace(/[\u0000-\u001F\u007F-\u009F]/g, " ").trim();
	const cut = line.length > 120 ? `${line.slice(0, 119)}…` : line;
	return `Commit offer: ${files} ${files === 1 ? "file" : "files"}. ${cut}`.trim();
}

/** L25: the same for files offered again, whose open offer Lokkit updated. */
export function againSummary(files: number): string {
	return `Commit offered again: ${files} ${files === 1 ? "file" : "files"}, in the offer already shown.`;
}

/**
 * The agent, model and effort a PlanHandoff offers before the user changes anything: its own, else
 * the project's planner default, else Home's own agent on its default model.
 */
export function handoffChoice(action: { cli?: Cli; model?: string; effort?: string }, ctx: { cli: Cli; plannerDefault?: { cli: Cli; model?: string; effort?: string } }): { cli: Cli; model?: string; effort?: string } {
	if (action.cli !== undefined) return { cli: action.cli, ...(action.model !== undefined ? { model: action.model } : {}), ...(action.effort !== undefined ? { effort: action.effort } : {}) };
	return ctx.plannerDefault ? { ...ctx.plannerDefault } : { cli: ctx.cli };
}

/** "Plan with <agent> · <model> · <effort>", from Lokkit's labels, leaving out a part not chosen. */
export function handoffSummary(choice: { cli: Cli; model?: string; effort?: string }, lists: ModelLists): string {
	const model = choice.model === undefined ? undefined : lists[choice.cli]?.find((m) => m.id === choice.model)?.label ?? choice.model;
	return ["Plan with " + AGENT[choice.cli], ...(model !== undefined ? [model] : []), ...(model !== undefined && choice.effort !== undefined ? [choice.effort] : [])].join(" · ");
}

/** A model, if named, is in the list; an effort is one that model offers; an effort needs a model. */
function modelCheck(name: string, action: { model?: string; effort?: string }, list: readonly ModelOption[] | undefined, agent: Cli): string | undefined {
	if (action.model === undefined) return action.effort === undefined ? undefined : `${name}: an effort needs a model.`;
	if (!list) return `${name}: Lokkit has no model list for ${AGENT[agent]} yet; leave the model out.`;
	const found = list.find((m) => m.id === action.model);
	if (!found) return `${name}: "${action.model}" isn't in ${AGENT[agent]}'s model list.`;
	if (action.effort !== undefined && !found.efforts.includes(action.effort)) return `${name}: ${found.label} doesn't offer effort "${action.effort}".`;
	return undefined;
}

// ── Actions from the page ──

const KEYS: Readonly<Record<ProposalKind, { required: readonly string[]; optional: readonly string[] }>> = {
	"switch-agent": { required: ["cli"], optional: ["model", "effort"] },
	"set-model": { required: ["model"], optional: ["effort"] },
	"plan-handoff": { required: [], optional: ["cli", "model", "effort"] },
	"commit-offer": { required: ["files", "message"], optional: [] },
};

/**
 * One action as a plain object with exact keys and checked values, or null. The renderer runs every
 * click's action through this before it sends anything; the server checks the request again.
 */
export function proposalAction(value: unknown): ProposalAction | null {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
	const v = value as Record<string, unknown>;
	const keys = KEYS[v.kind as ProposalKind];
	if (!keys || !Object.hasOwn(KEYS, v.kind as string)) return null;
	for (const key of Object.keys(v)) if (key !== "kind" && !keys.required.includes(key) && !keys.optional.includes(key)) return null;
	for (const key of keys.required) if (!(key in v)) return null;
	if ("cli" in v && !CLIS.includes(v.cli as Cli)) return null;
	if ("model" in v && !(str(v.model) && MODEL_ID.test(v.model))) return null;
	if ("effort" in v && !(str(v.effort) && EFFORT.test(v.effort))) return null;
	if ("effort" in v && !("model" in v)) return null;
	// A PlanHandoff's model belongs to the agent it names.
	if (v.kind === "plan-handoff" && "model" in v && !("cli" in v)) return null;
	// M10c: the shapes and limits only; the store and offers.ts check each path.
	if (v.kind === "commit-offer") {
		const files = v.files;
		if (!Array.isArray(files) || files.length < 1 || files.length > OFFER_LIMITS.files || !files.every((f) => str(f) && f.length >= 1 && new TextEncoder().encode(f).length <= OFFER_LIMITS.path)) return null;
		if (!str(v.message) || v.message.trim() === "" || v.message.length > OFFER_LIMITS.message) return null;
		return { kind: "commit-offer", files: [...files] as string[], message: v.message };
	}
	return { ...v } as ProposalAction;
}

/** Lokkit's text for an action's button: a model's label comes from Lokkit's lists, never from the card. */
export function actionLabel(action: ProposalAction, cli: Cli, lists: ModelLists): string {
	const named = (agent: Cli, a: { model?: string; effort?: string }) =>
		`${lists[agent]?.find((m) => m.id === a.model)?.label ?? a.model}${a.effort !== undefined ? ` · ${a.effort}` : ""}`;
	const on = (agent: Cli, a: { model?: string; effort?: string }) => (a.model === undefined ? "" : ` on ${named(agent, a)}`);
	switch (action.kind) {
		case "switch-agent":
			return `Switch to ${AGENT[action.cli]}${on(action.cli, action)}`;
		case "set-model":
			return `Use ${named(cli, action)}`;
		case "plan-handoff":
			// The agent, model and effort are the card's selects; the button is the one verb.
			return "Plan";
		case "commit-offer":
			return "Commit";
	}
}
