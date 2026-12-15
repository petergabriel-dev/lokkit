// O3/O7 page: Lokkit's CSP (copied from index.html), one card drawn by OpenUI's <Renderer>.
import "./jitless.ts";
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { createLibrary, defineComponent, Renderer, useTriggerAction } from "@openuidev/react-lang";
import { z } from "zod/v4";

const report = ((window as any).__report = { violations: [] as string[], actions: [] as unknown[], errors: [] as string[] });
document.addEventListener("securitypolicyviolation", (e) => report.violations.push(`${e.violatedDirective} ${e.blockedURI}`));
window.addEventListener("error", (e) => report.errors.push(String(e.message)));

const SwitchAgent = defineComponent({
	name: "SwitchAgent", description: "Switch to the other agent.",
	props: z.object({ cli: z.enum(["claude", "codex"]) }),
	component: ({ props }) => {
		const trigger = useTriggerAction();
		return h("button", { type: "button", className: "button", onClick: () => void trigger(`Switch to ${props.cli}`, undefined, { type: "lokkit:switch-agent", params: { cli: props.cli } }) }, `Switch to ${props.cli}`);
	},
});
const ProposalCard = defineComponent({
	name: "ProposalCard", description: "A suggestion.",
	props: z.object({ reason: z.string(), actions: z.array(SwitchAgent.ref) }),
	component: ({ props, renderNode }) => h("div", { className: "card", role: "group" }, h("p", null, props.reason), renderNode(props.actions)),
});
const library = createLibrary({ components: [ProposalCard, SwitchAgent], root: "ProposalCard" });
const response = `root = ProposalCard("Codex fits this refactor <b>bold</b>", [a])\na = SwitchAgent("codex")`;
createRoot(document.getElementById("root")!).render(
	h(Renderer, { response, library, isStreaming: false, onAction: (event) => report.actions.push({ type: event.type, params: event.params, message: event.humanFriendlyMessage }) }),
);
