// M8c task 1: offline probes of OpenUI's parser and renderer (O4–O6). Throwaway: nothing in src/
// imports this. Run from the repository root: node spike/openui/probe.ts
// Prints one line per probe: O<n> PASS|FAIL <detail>.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { z } from "zod/v4";

const line = (id: string, ok: boolean, detail: string) => console.log(`${id} ${ok ? "PASS" : "FAIL"} ${detail}`);

// O4 first, before React-side code is imported: lang-core alone in plain Node.
const core = await import("@openuidev/lang-core");
const { defineComponent, createLibrary, createParser } = core;
const noop = () => null;
const SwitchAgent = defineComponent({ name: "SwitchAgent", description: "Switch this conversation to the other agent.", props: z.object({ cli: z.enum(["claude", "codex"]), model: z.string().optional(), effort: z.string().optional() }), component: noop });
const SetModel = defineComponent({ name: "SetModel", description: "Change this conversation's model.", props: z.object({ model: z.string(), effort: z.string().optional() }), component: noop });
const ProposalCard = defineComponent({ name: "ProposalCard", description: "A suggestion the user may act on.", props: z.object({ reason: z.string(), actions: z.array(z.union([SwitchAgent.ref, SetModel.ref])) }), component: noop });
const library = createLibrary({ components: [ProposalCard, SwitchAgent, SetModel], root: "ProposalCard" });
const parser = createParser(library.toJSONSchema(), library.root);

const good = `root = ProposalCard("Codex is better at this refactor", [a])\na = SwitchAgent("codex")`;
const r = parser.parse(good);
const ok4a = r.root?.typeName === "ProposalCard" && r.meta.errors.length === 0 && !r.meta.incomplete;
line("O4a", ok4a, `good card: root=${r.root?.typeName} errors=${r.meta.errors.length} incomplete=${r.meta.incomplete} react-loaded=${"react" in globalThis}`);
console.log("    root props:", JSON.stringify(r.root?.props).slice(0, 300));

const hostile = [
	"root = " + "ProposalCard(\"x\", [".repeat(200),
	`root = ProposalCard("unterminated`,
	"x".repeat(4096),
	`root = ProposalCard("r", [a])\na = SwitchAgent("codex", "m", "e", "extra", "more")`,
	"root = " + "[".repeat(2000) + "]".repeat(2000),
];
let worst = 0;
let threw = "";
for (const input of hostile) {
	const t = performance.now();
	try { parser.parse(input.slice(0, 4096)); } catch (e) { threw += ` threw(${(e as Error).message.slice(0, 60)})`; }
	worst = Math.max(worst, performance.now() - t);
}
line("O4b", !threw && worst < 50, `hostile inputs: worst ${worst.toFixed(1)} ms${threw}`);

// O5: unknown component and unknown/extra props are reported.
const unknown = parser.parse(`root = ProposalCard("r", [a])\na = DeleteRepo("now")`);
const codes5a = unknown.meta.errors.map((e) => e.code);
line("O5a", codes5a.includes("unknown-component") || unknown.meta.unresolved.length > 0, `unknown component -> errors ${JSON.stringify(codes5a)} unresolved ${JSON.stringify(unknown.meta.unresolved)}`);
const extra = parser.parse(`root = ProposalCard("r", [a])\na = SwitchAgent("codex", "m", "e", "extra")`);
const codes5b = extra.meta.errors.map((e) => e.code);
line("O5b", codes5b.length > 0, `extra positional arg -> errors ${JSON.stringify(codes5b)}`);
const badEnum = parser.parse(`root = ProposalCard("r", [a])\na = SwitchAgent("gemini")`);
line("O5c", badEnum.meta.errors.length > 0, `enum violation -> errors ${JSON.stringify(badEnum.meta.errors.map((e) => e.code))}`);
const wrongRoot = parser.parse(`root = SwitchAgent("codex")`);
line("O5d", wrongRoot.root?.typeName !== "ProposalCard" || wrongRoot.meta.errors.length > 0, `non-ProposalCard root -> root=${wrongRoot.root?.typeName} errors ${JSON.stringify(wrongRoot.meta.errors.map((e) => e.code))}`);

// O6: static render through react-lang's Renderer, with Lokkit-style components (no style props).
const react = await import("@openuidev/react-lang");
const RCard = react.defineComponent({ name: "ProposalCard", description: "card", props: ProposalCard.props, component: ({ props, renderNode }: any) => createElement("div", { className: "card" }, createElement("p", null, props.reason), renderNode(props.actions)) });
const RSwitch = react.defineComponent({ name: "SwitchAgent", description: "switch", props: SwitchAgent.props, component: ({ props }: any) => createElement("button", { type: "button" }, `Switch to ${props.cli}`) });
const RSet = react.defineComponent({ name: "SetModel", description: "set", props: SetModel.props, component: ({ props }: any) => createElement("button", { type: "button" }, `Use ${props.model}`) });
const rlib = react.createLibrary({ components: [RCard, RSwitch, RSet], root: "ProposalCard" });
const html = renderToStaticMarkup(createElement(react.Renderer, { response: good, library: rlib, isStreaming: false }));
line("O6a", html.includes("Codex is better") && html.includes("<button"), `static render ok: ${html.slice(0, 240)}`);
line("O6b", !/style=/.test(html), `default Renderer adds style attribute: ${/style=/.test(html)}`);
const slotted = renderToStaticMarkup(createElement(react.Renderer.Root, { response: good, library: rlib, isStreaming: false }, createElement(react.Renderer.Content)));
line("O6c", !/style=/.test(slotted) && slotted.includes("<button"), `Renderer.Root + Content: style attr ${/style=/.test(slotted)}: ${slotted.slice(0, 240)}`);
const hostileHtml = renderToStaticMarkup(createElement(react.Renderer, { response: `root = ProposalCard("<img src=x onerror=alert(1)>", [a])\na = SwitchAgent("codex")`, library: rlib, isStreaming: false }));
line("O6d", !hostileHtml.includes("<img"), `reason with HTML is escaped: ${hostileHtml.slice(0, 160)}`);
