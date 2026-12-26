import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { ModelLists } from "../main/proposals.ts";
import type { Cli, UsageLimit } from "../main/policy.ts";
import type { PickerAgent } from "./AgentPicker.tsx";
import { iconWords, render } from "./render.ts";

const { AgentPane, AgentPicker, pickerAgents, pickLabel, pickNotes, splitAgents } = await import("./AgentPicker.tsx");
const now = new Date("2026-12-27T09:00:00.000Z");
const later = (hours: number) => new Date(now.getTime() + hours * 3_600_000).toISOString();
const five = (left: number): UsageLimit => ({ window: "5h", label: "5 hours", left, resetsAt: later(2) });
const week = (left: number, scope?: string): UsageLimit => ({ window: "weekly", label: scope ? `Weekly · ${scope}` : "Weekly", left, resetsAt: later(3), ...(scope && { scoped: true as const }) });
const lists: ModelLists = { claude: [{ id: "opus", label: "Opus", efforts: ["low", "high"] }, { id: "haiku", label: "Haiku", efforts: [] }] };
const both = pickerAgents(["claude", "codex"]);
const none = () => undefined;

/** The pane as text: `(x)` a chosen option, `( )` another, `/` between lines, `[…]` an icon. */
const pane = (props: object) => iconWords(render(AgentPane, { agents: both, lists, value: { cli: "claude" }, limitsOf: none, now, onChoose: none, ...props }))
	.replace(/<input[^>]*?( checked="")?\/>/g, (_, checked) => (checked ? "(x) " : "( ) ")).replace(/<\/(div|label|button)>/g, " / ").replace(/<\/span><span class="agent-note"/g, ", <span").replace(/ aria-label="[^"]*"/g, "").replace(/<[^>]+>/g, "").replace(/(\s*\/)+(?=\s|$)/g, " /").trim();
const button = (props: object) => iconWords(render(AgentPicker, { agents: both, lists, value: { cli: "claude" }, onChange: none, ...props }));

test("the button: the agent, the model and the effort, with the defaults said or left out, and the same in its name", () => {
	assert.equal(pickLabel({ cli: "claude" }, both, lists), "Claude Code · Default");
	assert.equal(pickLabel({ cli: "claude", model: "opus" }, both, lists), "Claude Code · Opus");
	assert.equal(pickLabel({ cli: "claude", model: "opus", effort: "high" }, both, lists), "Claude Code · Opus · high");
	assert.equal(pickLabel({ cli: "codex", model: "not-listed" }, both, lists), "Codex · not-listed", "a saved model the agent no longer lists");
	const html = button({ value: { cli: "claude", model: "opus", effort: "high" } });
	assert.match(html, /^<button type="button" class="button agent-picker" popoverTarget="([^"]+)" aria-haspopup="dialog" aria-expanded="false" aria-label="Agent, model and effort: Claude Code · Opus · high"><span class="agent-picker-label">Claude Code · Opus · high<\/span>\[chevron-down\]<\/button><div id="\1" popover="auto" class="agent-pane" role="dialog" aria-label="Agent, model and effort"><\/div>$/, "closed, the pane is empty");
	assert.match(button({ bare: true }), /class="button agent-picker agent-picker-bare"/);
	assert.doesNotMatch(html, /style=/);
});

test("the button, disabled: with its reason, or because no agent is offered", () => {
	assert.match(button({ disabled: true, reason: "Wait for the turn to end." }), /disabled="" title="Wait for the turn to end\."/);
	assert.doesNotMatch(button({ reason: "Wait for the turn to end." }), /disabled|title=/);
	assert.match(button({ agents: [] }), /aria-label="Agent, model and effort: No agent signed in" disabled=""><span class="agent-picker-label">No agent signed in</);
});

test("agents: each one's reason, and none while it's being checked", () => {
	assert.deepEqual(pickerAgents(["claude"], [], []), [{ cli: "claude", label: "Claude Code", found: true }, { cli: "codex", label: "Codex", found: true, note: "Not signed in" }]);
	assert.deepEqual(pickerAgents([], ["claude"], ["codex"]), [{ cli: "claude", label: "Claude Code", found: false, note: "Not found" }, { cli: "codex", label: "Codex", found: true }]);
	assert.deepEqual(pickerAgents(["claude"], [], [], ["claude"]).map((a) => a.cli), ["claude"], "a place can offer fewer");
});

test("the pane: three groups of native radios, each named by its heading", () => {
	assert.equal(pane({ value: { cli: "claude", model: "opus", effort: "high" } }),
		"Agent / (x) Claude Code[check] / ( ) Codex / Model / ( ) Default / (x) Opus[check] / ( ) Haiku / Effort / ( ) Default / ( ) low / (x) high /");
	const html = render(AgentPane, { agents: both, lists, value: { cli: "claude", model: "opus" }, limitsOf: none, now, onChoose: none });
	const names = [...html.matchAll(/id="([^"]+)">(Agent|Model|Effort)<\/div><div role="radiogroup" aria-labelledby="([^"]+)"/g)];
	assert.deepEqual(names.map(([, id, title, by]) => [title, id === by]), [["Agent", true], ["Model", true], ["Effort", true]]);
	assert.equal(new Set([...html.matchAll(/type="radio" class="visually-hidden" name="([^"]+)"/g)].map((m) => m[1])).size, 3, "arrows stay in a group");
	assert.doesNotMatch(html, /style=|disabled/);
});

test("no effort levels, no model or no list yet: no effort row, and the default with how to get the list", () => {
	assert.equal(pane({ value: { cli: "claude", model: "haiku" } }), "Agent / (x) Claude Code[check] / ( ) Codex / Model / ( ) Default / ( ) Opus / (x) Haiku[check] /");
	assert.doesNotMatch(pane({}), /Effort/);
	assert.match(pane({ value: { cli: "codex" } }), /Model \/ \(x\) Default\[check\] \/ Start a Codex session once to list its models\. \/$/);
	assert.match(pane({ lists: undefined }), /Start a Claude Code session once to list its models\./);
});

test("a started conversation: no Default once a model is set, and another agent's own line and button", () => {
	const started = { cli: "claude", model: "opus" };
	assert.match(pane({ started, value: started }), /Model \/ \(x\) Opus\[check\] \/ \( \) Haiku \/ Effort \/ \(x\) Default/);
	assert.match(pane({ started: { cli: "claude" }, value: { cli: "claude" } }), /Model \/ \(x\) Default/, "with no model set yet, the default is what it has");
	assert.doesNotMatch(pane({ started, value: started }), /Switch/);
	assert.match(pane({ started, value: { cli: "codex" } }), /\(x\) Codex\[check\] \/ Model \/ \(x\) Default.*\/ This starts a fresh Codex session, with a handoff from this conversation\. \/ Switch to Codex \/$/);
	assert.doesNotMatch(pane({ value: { cli: "codex" } }), /Switch/, "nothing has started: the choice just applies");
});

test("what's left, table 5.4: an agent's note is its closed Usage row's limit", () => {
	const agent = (...limits: UsageLimit[]) => pickNotes(limits, now).agent;
	assert.deepEqual(agent(five(72), week(94)), { text: "5 hours · 72% left", low: false });
	assert.deepEqual(agent(week(94)), { text: "Weekly · 94% left", low: false });
	assert.deepEqual(agent(five(20)), { text: "5 hours · 20% left", low: false }, "20% isn't low");
	assert.deepEqual(agent(five(19)), { text: "5 hours · 19% left", low: true }, "19% is");
	assert.deepEqual(agent(five(0)), { text: "Limit reached", low: true });
	assert.deepEqual(agent(five(72), week(0)), { text: "Limit reached", low: true }, "the one that stops the work");
	assert.deepEqual(agent(five(72), week(0, "Opus")), { text: "5 hours · 72% left", low: false }, "one model's limit isn't the agent's");
	for (const limits of [undefined, []]) assert.deepEqual([pickNotes(limits, now).agent, pickNotes(limits, now).line, pickNotes(limits, now).model(lists.claude![0]!)], [undefined, undefined, undefined], "loading, none, or a failed first read: no guess");
});

test("what's left, table 5.4: a model's note is a limit of its own, once it's low", () => {
	const [opus, haiku] = lists.claude!;
	const model = (limits: UsageLimit[], of = opus!) => pickNotes(limits, now).model(of);
	assert.deepEqual(model([five(72), week(18, "Opus")]), { text: "Weekly · 18% left", low: true });
	assert.deepEqual(model([five(72), week(19, "Opus")]), { text: "Weekly · 19% left", low: true });
	assert.equal(model([five(72), week(20, "Opus")]), undefined);
	assert.deepEqual(model([five(72), week(0, "Opus")]), { text: "Limit reached", low: true });
	assert.equal(model([five(72), week(0, "Opus")], haiku!), undefined, "another model's");
	assert.equal(model([five(5), week(0)]), undefined, "a limit for every model isn't its own");
});

test("what's left, table 5.4: the line under the models", () => {
	const line = (limits: UsageLimit[], chosen = lists.claude![0]) => pickNotes(limits, now, chosen).line;
	assert.equal(line([five(72), week(0)]), "Weekly limit reached. Resets in 3h.");
	assert.equal(line([five(0), week(94)]), "5-hour limit reached. Resets in 2h.");
	assert.equal(line([five(72), week(0, "Opus")]), "Weekly · Opus limit reached. Resets in 3h.", "the chosen model's own");
	assert.equal(line([five(72), week(0, "Opus")], lists.claude![1]), undefined);
	assert.equal(line([five(72), week(12)]), "Weekly: 12% left. Resets in 3h.");
	assert.equal(line([five(72), week(20)]), undefined);
	assert.equal(line([five(12), week(94)]), undefined, "the agent's own note says it");
	assert.equal(line([five(72), week(12, "Opus")]), undefined, "the model's own note says it");
	assert.equal(line([{ window: "weekly", label: "Weekly", left: 0 }]), "Weekly limit reached.", "no time to come: no words about it");
});

test("notes are part of each option's name, in amber only when low; an agent or model at its limit can still be chosen", () => {
	const limits: Partial<Record<Cli, UsageLimit[]>> = { claude: [five(72), week(0, "Opus")], codex: [five(0)] };
	const props = { limitsOf: (cli: Cli) => limits[cli] };
	assert.match(pane(props), /\(x\) Claude Code, 5 hours · 72% left\[check\] \/ \( \) Codex, Limit reached \/.*\( \) Opus, Limit reached \/ \( \) Haiku \//);
	const html = render(AgentPane, { agents: both, lists, value: { cli: "claude" }, now, onChoose: none, ...props });
	assert.deepEqual([...html.matchAll(/class="agent-note"( data-low="true")?>([^<]+)/g)].map((m) => [m[2], !!m[1]]), [["5 hours · 72% left", false], ["Limit reached", true], ["Limit reached", true]]);
	assert.deepEqual([...html.matchAll(/type="radio"[^>]*?aria-label="([^"]+)"/g)].map((m) => m[1]), ["Claude Code, 5 hours · 72% left", "Codex, Limit reached", "Opus, Limit reached"]);
	assert.doesNotMatch(html, /disabled/);
	assert.match(pane({ ...props, agents: pickerAgents([], ["claude"]) }), /Claude Code, Not found.*Codex, Not signed in/, "its reason, never its numbers");
});

test("five agents: those on this Mac and the chosen one, then the rest behind one button", () => {
	const agent = (cli: string, found: boolean): PickerAgent => ({ cli: cli as Cli, label: cli.toUpperCase(), found, ...(!found && { note: "Not found" }) });
	const agents = [agent("a", true), agent("b", false), agent("c", true), agent("d", false), agent("e", false)];
	assert.deepEqual(splitAgents(agents, "d" as Cli), { shown: [agents[0], agents[2], agents[3]], more: 2 });
	assert.deepEqual(splitAgents(agents.slice(0, 4), "a" as Cli), { shown: agents.slice(0, 4), more: 0 }, "four all show");
	assert.match(pane({ agents, value: { cli: "a" } }), /^Agent \/ \(x\) A\[check\] \/ \( \) C \/ Show 3 more \/ Model/);
	assert.doesNotMatch(pane({ agents: agents.map((a) => ({ ...a, found: true })), value: { cli: "a" } }), /more/);
});

test("a hostile model name and the longest limit name are plain text, and no agent or limit is named in the code", () => {
	const label = '<img src=x onerror=alert(1)>"', scope = "W".repeat(40);
	const html = render(AgentPane, { agents: both, lists: { claude: [{ id: "x", label, efforts: ["<b>max</b>"] }] }, value: { cli: "claude", model: "x" }, limitsOf: () => [{ window: "weekly", label: scope, left: 18 }], now, onChoose: none });
	assert.doesNotMatch(html, /<img|<b>/);
	assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt;&quot;") && html.includes("&lt;b&gt;max&lt;/b&gt;") && html.includes(`${scope} · 18% left`));
	const source = readFileSync(new URL("./AgentPicker.tsx", import.meta.url), "utf8");
	assert.doesNotMatch(source, /Claude|Codex|Opus|Weekly|"(low|medium|high)"|dangerously|style=/);
});
