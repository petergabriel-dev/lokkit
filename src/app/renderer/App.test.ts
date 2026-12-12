import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");
const app = read("./App.tsx");
const panel = read("./SessionPanel.tsx");

test("a waiting proposal is delivered once, with no click, and its planner's session doesn't take the selection", () => {
	assert.ok(app.includes('if (build.status === "active" && build.planChange && !build.planChange.delivered && !build.planChange.error) void deliverPlanChange(build, false);'));
	assert.ok(app.includes("const once = `${build.id}:${change?.at}`;"));
	assert.ok(app.includes("if (!change || busyBuilds.current.has(build.id) || (!retry && deliveries.current.has(once))) return;"), "once per proposal, and not while a request is in flight");
	assert.ok(app.includes("window.lokkit.deliverPlanChange(build.id, cols, rows)"), "with the terminal's size");
	assert.ok(app.includes("else addSession(session, false);"));
	assert.ok(app.includes("onRedeliver: () => deliverPlanChange(build, true)"), "Send to planner again is the only retry");
});

test("the plan-change buttons, Read revision, docs setup and MCP servers reach their actions", () => {
	for (const call of [
		"window.lokkit.approveRevision(build.id, planId, cols, rows)",
		"window.lokkit.dismissPlanChange(build.id, cols, rows)",
		"window.lokkit.initDocs()",
		'case "docs-init": return void initDocs();',
		'case "mcp-servers": return current.current.project ? void openMcpServers() : setError("Open a project first, then choose its MCP servers.");',
		"window.lokkit.getMcpServers()",
		"window.lokkit.setMcpAllowlist(names)",
		"setShowPlan({ plan: planId, at: Date.now() });",
	]) assert.ok(app.includes(call), call);
});

test("keys typed while a session restarts go to main, which holds them for the new process (row 47)", () => {
	assert.ok(panel.includes('if (!id || (status !== "running" && status !== "switching")) return;'));
});

test("every thread row shows its mode in words, titled rows too", () => {
	const list = read("./ThreadList.tsx");
	assert.ok(list.includes('{thread.title ?? CLI_LABELS[thread.cli]} · <span className="mode-word">{MODE_LABELS[thread.mode]}</span>'));
});

test("both panel errors break long paths after a slash, as React text, and the terminal keeps a 4.5 contrast floor", () => {
	assert.ok(panel.includes("{i < parts.length - 1 && <>/<wbr /></>}"), "PathText puts a <wbr /> after each slash");
	assert.ok(panel.includes('<p className="panel-error" role="alert">{session.error && <PathText text={session.error} />}</p>'), "the session's error");
	assert.ok(panel.includes('<p className="error" role="alert"><PathText text={error} /></p>'), "PastThreadPanel's error");
	assert.ok(panel.includes("minimumContrastRatio: 4.5,"));
});

test("row 66: the Build agent's proposal shows only while its revision waits", () => {
	const pane = read("./PlansPane.tsx");
	assert.ok(pane.includes("{body?.ok && body.proposal && revisionFor && ("));
	assert.ok(pane.includes("const revisionFor = revisionOf(builds, plan);"));
});
