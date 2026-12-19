import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { ModelOption } from "./policy.ts";
import { actionLabel, ALLOWED, handoffChoice, handoffSummary, parseProposal, PROPOSAL_LIMITS, proposalAction, proposalOptions, type ProposalContext } from "./proposals.ts";

const opus: ModelOption = { id: "claude-opus", label: "Opus", efforts: ["low", "high"] };
const sonnet: ModelOption = { id: "claude-sonnet", label: "Sonnet", efforts: [] };
const gpt: ModelOption = { id: "gpt-codex", label: "GPT Codex", efforts: ["medium", "xhigh"] };
const saved = { claude: [opus, sonnet], codex: [gpt] };
const ctx = (over: Partial<ProposalContext> = {}): ProposalContext => ({ cli: "claude", mode: "plan", models: saved.claude, saved, ...over });
const card = (...actions: string[]) => `root = ProposalCard("Codex fits this refactor", [${actions.join(", ")}])`;

function ok(ui: string, c = ctx()) {
	const result = parseProposal(ui, c);
	assert.ok(result.ok, result.ok ? "" : result.error);
	return result;
}
function refused(ui: unknown, pattern: RegExp, c = ctx()) {
	const result = parseProposal(ui, c);
	assert.equal(result.ok, false, `accepted: ${String(ui)}`);
	if (!result.ok) assert.match(result.error, pattern);
}

test("M8c T3: a valid card gives its checked actions and a summary made from Lokkit's labels", () => {
	const result = ok(`root = ProposalCard("Codex fits this refactor", [a, b])\na = SwitchAgent("codex", "gpt-codex", "xhigh")\nb = SetModel("claude-opus")`);
	assert.deepEqual(result.actions, [{ kind: "switch-agent", cli: "codex", model: "gpt-codex", effort: "xhigh" }, { kind: "set-model", model: "claude-opus" }]);
	assert.equal(result.reason, "Codex fits this refactor");
	assert.equal(result.summary, "Suggestion: Switch to Codex on GPT Codex · xhigh · Use Opus. Codex fits this refactor");
	// Inline actions parse the same way.
	assert.deepEqual(ok(card(`SetModel("claude-opus", "high")`)).actions, [{ kind: "set-model", model: "claude-opus", effort: "high" }]);
});

test("M8c T3: the three caps are refused, never cut: 4,096 bytes, 3 actions, a 200-character reason", () => {
	const long = `root = ProposalCard("${"é".repeat(2100)}", [SetModel("claude-opus")])`;
	assert.ok(new TextEncoder().encode(long).length > PROPOSAL_LIMITS.ui);
	refused(long, /over 4096 bytes/);
	refused(card(`SetModel("claude-opus")`, `SwitchAgent("codex")`, "SetModel(\"claude-opus\")", "SwitchAgent(\"codex\")"), /1 to 3 actions/);
	refused(`root = ProposalCard("r", [])`, /1 to 3 actions/);
	refused(`root = ProposalCard("${"x".repeat(201)}", [SetModel("claude-opus")])`, /1 to 200 characters/);
	ok(`root = ProposalCard("${"x".repeat(200)}", [SetModel("claude-opus")])`);
	refused(`root = ProposalCard("   ", [SetModel("claude-opus")])`, /1 to 200 characters/);
	refused(`root = ProposalCard("two\\nlines", [SetModel("claude-opus")])`, /one line/);
	assert.equal(ok(`root = ProposalCard("a\tb\u0007c", [SetModel("claude-opus")])`).reason, "a bc");
});

test("M8c T3: only one ProposalCard root, only Lokkit's components, no extra props, statements or variables", () => {
	refused(`root = SwitchAgent("codex")`, /root = ProposalCard/);
	refused(card("DeleteRepo(\"now\")"), /doesn't parse/);
	refused(card(`SwitchAgent("codex", "gpt-codex", "xhigh", "extra")`), /doesn't parse/);
	refused(card(`SwitchAgent("gemini")`), /doesn't parse/);
	refused(`${card("a")}\na = SetModel("claude-opus")\nb = SwitchAgent("codex")`, /never uses: b/);
	refused(card("a"), /never defines: a|doesn't parse|1 to 3/);
	refused(`root = ProposalCard("r", [SwitchAgent($who)])\n$who = "codex"`, /plain values|doesn't parse|never/);
	refused(`root = ProposalCard("unterminated`, /incomplete|doesn't parse|root/);
	refused("", /must be the card's OpenUI Lang/);
	refused(42, /must be the card's OpenUI Lang/);
});

test("M8c T3: each mode proposes only its own actions, and a Build none", () => {
	assert.deepEqual(ALLOWED.build, []);
	refused(card(`SetModel("claude-opus")`), /isn't available in Build|Build session/, ctx({ mode: "build" }));
	// Plan: the other agent and a model only.
	ok(card(`SwitchAgent("codex")`), ctx({ mode: "plan" }));
	ok(card(`SetModel("claude-sonnet")`), ctx({ mode: "plan" }));
});

test("M8c T3: SwitchAgent names the other agent; models and efforts come from the right list", () => {
	refused(card(`SwitchAgent("claude")`), /other agent, "codex"/);
	ok(card(`SwitchAgent("claude", "claude-opus", "low")`), ctx({ cli: "codex", models: saved.codex }));
	// The target agent's saved list, not this session's.
	refused(card(`SwitchAgent("codex", "claude-opus")`), /isn't in Codex's model list/);
	refused(card(`SwitchAgent("codex", "gpt-codex", "low")`), /doesn't offer effort "low"/);
	refused(card(`SwitchAgent("codex", "gpt-codex")`), /no model list for Codex/, ctx({ saved: { claude: saved.claude } }));
	ok(card(`SwitchAgent("codex")`), ctx({ saved: { claude: saved.claude } }));
	// SetModel uses this session's own list.
	refused(card(`SetModel("gpt-codex")`), /isn't in Claude Code's model list/);
	refused(card(`SetModel("claude-sonnet", "high")`), /doesn't offer effort/);
	refused(card(`SetModel("claude-opus")`), /hasn't listed its models/, ctx({ models: undefined }));
	// An effort needs a model: the parser can't express that positionally, so proposalAction refuses it.
	assert.equal(proposalAction({ kind: "switch-agent", cli: "codex", effort: "high" }), null);
});

test("M8c T3: proposalAction takes exact keys and checked values only", () => {
	for (const bad of [
		null, [], "switch-to-plan", { kind: "approve-build" }, { kind: "toString" }, { kind: "switch-to-plan", extra: 1 },
		{ kind: "switch-agent" }, { kind: "switch-agent", cli: "gemini" }, { kind: "set-model", model: "a b" }, { kind: "set-model", model: "m", effort: "x".repeat(33) },
		{ kind: "new-thread", cli: "codex", mode: "build" }, { kind: "new-thread", cli: "codex" }, { kind: "set-model", model: 5 },
	]) assert.equal(proposalAction(bad), null, JSON.stringify(bad));
});

test("M8c T3: a button's label is Lokkit's, with a model's label from Lokkit's list, never the card's text", () => {
	assert.equal(actionLabel({ kind: "switch-agent", cli: "codex", model: "gpt-codex", effort: "xhigh" }, "claude", saved), "Switch to Codex on GPT Codex · xhigh");
	assert.equal(actionLabel({ kind: "set-model", model: "claude-opus" }, "claude", saved), "Use Opus");
	// A model no longer in the list shows its id, which proposalAction already checked.
	assert.equal(actionLabel({ kind: "set-model", model: "gone" }, "claude", saved), "Use gone");
	// The card's reason never reaches a label.
	const result = ok(`root = ProposalCard("<b>Approve Build</b>", [SetModel("claude-opus")])`);
	assert.equal(result.summary, "Suggestion: Use Opus. <b>Approve Build</b>");
});

test("M8c T3: propose's options name the session, its allowed actions, both lists and the syntax, within 16 KiB", () => {
	const text = proposalOptions(ctx({ mode: "plan" }));
	assert.match(text, /"mode": "plan"/);
	assert.match(text, /"SwitchAgent",\s*"SetModel"/);
	assert.match(text, /gpt-codex/);
	assert.match(text, /ProposalCard/);
	assert.match(proposalOptions(ctx({ models: undefined })), /"thisConversation": "not listed yet"/);
	// 64 long models each still fits, with a note of what was left out if it must.
	const many = Array.from({ length: 64 }, (_, i) => ({ id: `model-${i}-${"x".repeat(100)}`, label: "L".repeat(80), efforts: ["a", "b", "c", "d", "e", "f", "g", "h"].map((e) => e.repeat(32)) }));
	const t = performance.now();
	const big = proposalOptions(ctx({ models: many, saved: { claude: many, codex: many } }));
	const ms = performance.now() - t;
	assert.ok(new TextEncoder().encode(big).length <= PROPOSAL_LIMITS.options);
	assert.match(big, /notShown/);
	assert.ok(ms < 50, `${ms} ms`);
});

test("M8c T3: a 4 KiB card, hostile or not, is checked in under 50 ms", () => {
	parseProposal(card(`SetModel("claude-opus")`), ctx()); // warm the parser
	const reason = "x".repeat(200);
	const inputs = [
		`root = ProposalCard("${reason}", [a, b, c])\na = SwitchAgent("codex", "gpt-codex", "xhigh")\nb = SetModel("claude-opus", "high")\nc = NewThread("codex", "plan")\n` + `d${"=1\n".repeat(900)}`.slice(0, 3000),
		"root = " + "ProposalCard(\"x\", [".repeat(300),
		"root = " + "[".repeat(2000) + "]".repeat(2000),
		`root = ProposalCard("x", [${'SetModel("claude-opus"), '.repeat(250)}])`,
	];
	for (const input of inputs) {
		const ui = input.slice(0, PROPOSAL_LIMITS.ui);
		const t = performance.now();
		const result = parseProposal(ui, ctx());
		const ms = performance.now() - t;
		assert.ok(ms < 50, `${ms} ms`);
		assert.equal(typeof result.ok, "boolean");
	}
});

test("M8c T3: proposals.ts imports no Node built-in and only types from policy.ts, so the renderer can bundle it", () => {
	const source = readFileSync(new URL("./proposals.ts", import.meta.url), "utf8");
	assert.doesNotMatch(source, /from "node:/);
	assert.match(source, /import type \{[^}]+\} from "\.\/policy\.ts"/);
	assert.doesNotMatch(source, /^import \{[^}]*\} from "\.\/policy\.ts"/m);
});

// --- M9a: PlanHandoff --------------------------------------------------------------------------------

const home = (over: Partial<ProposalContext> = {}) => ctx({ mode: "home", ...over });

test("M9a T7: only Home offers PlanHandoff, and Home offers only PlanHandoff, SwitchAgent, SetModel and (M10c) CommitOffer", () => {
	assert.deepEqual(ALLOWED.home, ["plan-handoff", "switch-agent", "set-model", "commit-offer"]);
	for (const action of ["PlanHandoff()", `PlanHandoff("codex", "gpt-codex", "xhigh")`, `SwitchAgent("codex")`, `SetModel("claude-opus", "high")`]) ok(card(action), home());
	for (const mode of ["plan"] as const) {
		assert.ok(!ALLOWED[mode].includes("plan-handoff"), mode);
		refused(card("PlanHandoff()"), /isn't available in/, ctx({ mode }));
	}
	refused(card("PlanHandoff()"), /Build session/, ctx({ mode: "build" }));
	// No card starts Home.
});

test("M9a T7: a PlanHandoff's model needs its agent and comes from that agent's saved list; an effort needs a model that offers it; one per card", () => {
	assert.deepEqual(ok(card(`PlanHandoff("codex", "gpt-codex", "xhigh")`), home()).actions, [{ kind: "plan-handoff", cli: "codex", model: "gpt-codex", effort: "xhigh" }]);
	assert.deepEqual(ok(card("PlanHandoff()"), home()).actions, [{ kind: "plan-handoff" }]);
	assert.deepEqual(ok(card(`PlanHandoff("claude")`), home()).actions, [{ kind: "plan-handoff", cli: "claude" }]);
	refused(card(`PlanHandoff("codex", "claude-opus")`), /"claude-opus" isn't in Codex's model list/, home());
	refused(card(`PlanHandoff("claude", "claude-sonnet", "low")`), /Sonnet doesn't offer effort "low"/, home());
	refused(card(`PlanHandoff("claude", null, "low")`), /an effort needs a model|values aren't valid/, home());
	refused(card(`PlanHandoff(null, "claude-opus")`), /needs its agent|values aren't valid/, home());
	refused(card(`PlanHandoff("codex", "gpt-codex")`), /no model list for Codex/, home({ saved: { claude: saved.claude } }));
	refused(card(`PlanHandoff("gemini")`), /doesn't parse/, home());
	refused(card("PlanHandoff()", `PlanHandoff("codex")`), /at most one PlanHandoff/, home());
	ok(card("PlanHandoff()", `SwitchAgent("codex")`, `SetModel("claude-opus")`), home());
});

test("M9a T7: the button reads Plan; the summary reads Plan with the offered agent, model and effort, from Lokkit's labels", () => {
	assert.equal(actionLabel({ kind: "plan-handoff", cli: "codex", model: "gpt-codex" }, "claude", saved), "Plan");
	assert.equal(ok(card(`PlanHandoff("codex", "gpt-codex", "xhigh")`), home()).summary, "Suggestion: Plan with Codex · GPT Codex · xhigh. Codex fits this refactor");
	// No values of its own: the planner default, else Home's own agent with its default model.
	assert.equal(ok(card("PlanHandoff()"), home()).summary, "Suggestion: Plan with Claude Code. Codex fits this refactor");
	assert.equal(ok(card("PlanHandoff()"), home({ plannerDefault: { cli: "codex", model: "gpt-codex" } })).summary, "Suggestion: Plan with Codex · GPT Codex. Codex fits this refactor");
	assert.equal(ok(card(`PlanHandoff("claude")`, `SwitchAgent("codex")`), home({ plannerDefault: { cli: "codex" } })).summary, "Suggestion: Plan with Claude Code · Switch to Codex. Codex fits this refactor");
	assert.deepEqual(handoffChoice({}, { cli: "codex" }), { cli: "codex" });
	assert.deepEqual(handoffChoice({ cli: "claude", model: "claude-opus" }, { cli: "codex", plannerDefault: { cli: "codex", model: "gpt-codex" } }), { cli: "claude", model: "claude-opus" });
	// A model id the lists don't hold shows as the id, never the card's text; an effort without a model is left out.
	assert.equal(handoffSummary({ cli: "codex", model: "gpt-9" }, saved), "Plan with Codex · gpt-9");
	assert.equal(handoffSummary({ cli: "codex", effort: "high" }, saved), "Plan with Codex");
});

test("M9a T7: proposalAction checks a PlanHandoff click: exact keys, a model only with its agent, an effort only with a model", () => {
	assert.deepEqual(proposalAction({ kind: "plan-handoff" }), { kind: "plan-handoff" });
	assert.deepEqual(proposalAction({ kind: "plan-handoff", cli: "codex", model: "gpt-codex", effort: "xhigh" }), { kind: "plan-handoff", cli: "codex", model: "gpt-codex", effort: "xhigh" });
	for (const bad of [
		{ kind: "plan-handoff", model: "gpt-codex" }, { kind: "plan-handoff", cli: "codex", effort: "low" }, { kind: "plan-handoff", cli: "gemini" },
		{ kind: "plan-handoff", cli: "codex", mode: "plan" }, { kind: "plan-handoff", cli: "codex", from: "x" }, { kind: "plan-handoff", cli: "codex", model: "a b" },
	]) assert.equal(proposalAction(bad), null, JSON.stringify(bad));
});

test("M9a T7: Home's options name its actions, the planner default and the one-PlanHandoff rule; other modes name no default", () => {
	const text = proposalOptions(home({ plannerDefault: { cli: "codex", model: "gpt-codex", effort: "xhigh" } }));
	const view = JSON.parse(text.slice(0, text.indexOf("\n\n")));
	assert.deepEqual([view.mode, view.actions, view.plannerDefault], ["home", ["PlanHandoff", "SwitchAgent", "SetModel", "CommitOffer"], { cli: "codex", model: "gpt-codex", effort: "xhigh" }]);
	assert.match(text, /At most one PlanHandoff per card/);
	assert.match(text, /PlanHandoff\(/);
	assert.match(JSON.parse(proposalOptions(home()).split("\n\n")[0]!).plannerDefault, /^none/);
	assert.ok(new TextEncoder().encode(text).length <= PROPOSAL_LIMITS.options);
	assert.equal(JSON.parse(proposalOptions(ctx()).split("\n\n")[0]!).plannerDefault, undefined);
});

test("M9a T7: a 4 KiB Home card with a PlanHandoff, hostile or not, is checked in under 50 ms", () => {
	parseProposal(card("PlanHandoff()"), home());
	const inputs = [
		`root = ProposalCard("${"x".repeat(200)}", [a, b, c])\na = PlanHandoff("codex", "gpt-codex", "xhigh")\nb = SetModel("claude-opus", "high")\nc = SwitchAgent("codex")\n` + `d${"=1\n".repeat(900)}`.slice(0, 3000),
		`root = ProposalCard("x", [${"PlanHandoff(), ".repeat(250)}])`,
		"root = " + "PlanHandoff(".repeat(600),
	];
	for (const input of inputs) {
		const ui = input.slice(0, PROPOSAL_LIMITS.ui);
		const t = performance.now();
		const result = parseProposal(ui, home());
		const ms = performance.now() - t;
		assert.ok(ms < 50, `${ms} ms`);
		assert.equal(typeof result.ok, "boolean");
	}
});

test("M10a T5: a conversation offers PlanHandoff, SwitchAgent and SetModel, a planner SwitchAgent and SetModel, a Build nothing; the three removed cards are refused", () => {
	// M10c T6: a conversation also offers CommitOffer.
	const expected = { home: ["PlanHandoff", "SwitchAgent", "SetModel", "CommitOffer"], plan: ["SwitchAgent", "SetModel"], build: [] };
	for (const mode of ["home", "plan", "build"] as const) {
		const context = ctx({ mode });
		assert.deepEqual(JSON.parse(proposalOptions(context).split("\n\n")[0]!).actions, expected[mode]);
		for (const action of ["SwitchToPlan()", "SwitchToCode()", 'NewThread("codex", "plan")']) {
			assert.equal(parseProposal(card(action), context).ok, false);
		}
	}
});

test("M10c T6: CommitOffer is a conversation's only, alone on its card, with 1 to 100 files and a message; its button reads Commit and Lokkit writes its summary", () => {
	const offer = `CommitOffer(["src/a.ts", "README.md"], "Fix the login check")`;
	const result = ok(card(offer), home());
	assert.deepEqual(result.actions, [{ kind: "commit-offer", files: ["src/a.ts", "README.md"], message: "Fix the login check" }]);
	assert.equal(result.summary, "Commit offer: 2 files. Fix the login check");
	assert.equal(ok(card(`CommitOffer(["a"], "One\\nand more")`), home()).summary, "Commit offer: 1 file. One");
	assert.equal(actionLabel(result.actions[0]!, "claude", saved), "Commit");
	refused(card(offer, `SwitchAgent("codex")`), /alone on its card/, home());
	refused(card(offer), /isn't available in/, ctx({ mode: "plan" }));
	refused(card(offer), /Build session/, ctx({ mode: "build" }));
	for (const bad of [`CommitOffer([], "m")`, `CommitOffer(["a"], "")`, `CommitOffer(["a"], "   ")`, `CommitOffer("a", "m")`, `CommitOffer(["a"])`,
		`CommitOffer([${Array.from({ length: 101 }, (_, i) => `"f${i}"`).join(", ")}], "m")`, `CommitOffer(["a"], "${"m".repeat(2001)}")`]) {
		assert.equal(parseProposal(card(bad), home()).ok, false, bad.slice(0, 60));
	}
	assert.match(proposalOptions(home()), /CommitOffer goes alone on its card/);
});
