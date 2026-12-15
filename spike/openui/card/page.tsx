// M8c task 8 visual check: Lokkit's real Transcript and ProposalCard, its tokens and app.css, under
// Lokkit's CSP, fed fake chat events (a live card, a disabled one, a record, a refusal, and one that
// can't be drawn). Not imported by src/.
import "../../../src/app/renderer/jitless.ts";
import "../../../src/app/renderer/tokens.css";
import "../../../src/app/renderer/app.css";
import "./spike.css";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { ChatEvent } from "../../../src/app/main/policy.ts";
import { Transcript } from "../../../src/app/renderer/Chat.tsx";
import { chatFrom, settleProposals } from "../../../src/app/renderer/chat.ts";

const report = ((window as unknown as { __report: { violations: string[]; actions: unknown[]; errors: string[] } }).__report = { violations: [], actions: [], errors: [] });
document.addEventListener("securitypolicyviolation", (e) => report.violations.push(`${e.violatedDirective} ${e.blockedURI}`));
window.addEventListener("error", (e) => report.errors.push(String(e.message)));

const lists = { claude: [{ id: "claude-opus-5-5", label: "Opus 5.5", efforts: ["low", "high"] }], codex: [{ id: "gpt-6-codex", label: "GPT-6 Codex", efforts: ["medium", "high"] }] };
const ui = 'root = ProposalCard("This refactor is big enough to deserve a plan before any code changes. Codex at high effort can plan it.", [a, b])\na = NewThread("codex", "plan", "gpt-6-codex", "high")\nb = SwitchToPlan()';
const events = (id: string): ChatEvent[] => [
	{ type: "user", id: `${id}-u`, text: "Which agent should take the importer refactor?" },
	{ type: "text", id: `${id}-a`, text: "It touches four modules; a plan first would help." },
	{ type: "proposal", id, ui, summary: "Suggestion: New Plan conversation with Codex on GPT-6 Codex · high · Switch to Plan." },
];
const cards = { cli: "claude" as const, lists, onAction: (_id: string, action: unknown) => void report.actions.push(action), onDismiss: () => {} };
const section = (title: string, node: ReactNode) => <section className="spike-section"><h2>{title}</h2>{node}</section>;

createRoot(document.getElementById("root")!).render(
	<div className="spike">
		{section("Live, idle", <Transcript rows={chatFrom(events("p1")).rows} mode="discuss" status="idle" onAnswer={() => {}} cards={cards} />)}
		{section("Live, agent working", <Transcript rows={chatFrom(events("p2")).rows} mode="discuss" status="working" onAnswer={() => {}} cards={cards} />)}
		{section("Refused click", <Transcript rows={chatFrom(events("p3")).rows} mode="discuss" status="idle" onAnswer={() => {}} cards={{ ...cards, errors: { p3: "Lokkit has no model list for Codex yet. Start a Codex session once to list its models." } }} />)}
		{section("Record", <Transcript rows={settleProposals(chatFrom(events("p4"))).rows} mode="plan" status="idle" onAnswer={() => {}} cards={cards} />)}
		{section("Can't be drawn", <Transcript rows={chatFrom([{ type: "proposal", id: "p5", ui: "not a card((", summary: "Suggestion: Switch to Plan. Ready to plan." }]).rows} mode="discuss" status="idle" onAnswer={() => {}} cards={cards} />)}
	</div>,
);
