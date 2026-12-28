import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { McpServersResult } from "../main/policy.ts";
import { render } from "./render.ts";

const { foundIn, Servers } = await import("./SettingsConnections.tsx");

const draw = (read: McpServersResult | undefined) => render(Servers, { read, onAgain: () => {}, onSwitch: async () => ({ ok: false, error: "" }) });
const SERVERS = [{ name: "playwright", clis: ["claude" as const], command: "npx @playwright/mcp@latest", scope: "off" as const, alsoOn: [] }, { name: "postgres", clis: ["codex" as const], command: "/bin/pg", scope: "one" as const, alsoOn: [] }];
/** One server's choices, the chosen one in brackets. */
const choices = (html: string, name: string) => {
	const group = html.slice(html.indexOf(`role="radiogroup" aria-label="${name}"`), html.indexOf("</div>", html.indexOf(`role="radiogroup" aria-label="${name}"`)));
	return [...group.matchAll(/aria-checked="(true|false)"[^>]*>([^<]+)</g)].map((m) => (m[1] === "true" ? `[${m[2]}]` : m[2]));
};

test("L33: the words above the servers name conversations, planners and Builds, and the sandbox they run outside of", () => {
	const html = draw({ ok: true, servers: SERVERS });
	assert.ok(html.includes("They run in conversations, planners and Builds, outside the agent&#x27;s sandbox, with your permissions."));
	assert.ok(html.includes("Changes apply to conversations, planners and Builds you start next."));
});

test("a server's row: its name, where Lokkit found it, its command whole in the title, and its switch", () => {
	const html = draw({ ok: true, servers: SERVERS });
	assert.match(html, /<li class="settings-row"><div class="settings-row-name"><p title="playwright" translate="no">playwright<\/p><p class="settings-row-line"><span>From Claude Code<\/span> <code title="npx @playwright\/mcp@latest" translate="no">npx @playwright\/mcp@latest<\/code><\/p>/);
	assert.deepEqual([choices(html, "playwright"), choices(html, "postgres")], [["[Off]", "This project"], ["Off", "[This project]"]]);
	assert.deepEqual([foundIn(["claude"]), foundIn(["codex"]), foundIn(["codex", "claude"])], ["From Claude Code", "From Codex", "From Claude Code and Codex"]);
});

test("a server that is on but in neither agent's settings keeps its row", () => {
	const html = draw({ ok: true, servers: [...SERVERS, { name: "gone", clis: [], command: "", scope: "one", alsoOn: [], gone: true }] });
	assert.match(html, /<p title="gone" translate="no">gone<\/p><p class="settings-row-line">Not in your Claude Code or Codex settings now\.<\/p>/);
	assert.deepEqual(choices(html, "gone"), ["Off", "[This project]"]);
});

test("loading, none, and a read that failed", () => {
	assert.match(draw(undefined), /<p class="muted" role="status">Loading servers…<\/p>/);
	assert.match(draw({ ok: true, servers: [] }), /<div class="settings-empty"><p>No MCP servers yet\. The ones you set up in Claude Code or Codex show here too\.<\/p><\/div>/);
	assert.match(draw({ ok: false, error: "Codex didn't answer." }), /<div class="settings-empty"><p class="error" role="alert">Codex didn&#x27;t answer\.<\/p><button type="button" class="button">Try again<\/button><\/div>/);
});
