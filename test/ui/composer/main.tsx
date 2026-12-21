// M11b T8: the Composer alone in Chromium, with fixtures for everything its owner gives it: no agent,
// no Electron, no server. `#held` seeds a draft its owner holds (the bare composer); otherwise the
// Composer holds its own (a live conversation). `?status=working` puts a turn in progress.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import type { ObjectKind } from "../../../src/app/main/policy.ts";
import { Composer } from "../../../src/app/renderer/Chat.tsx";
import type { Draft } from "../../../src/app/renderer/draft.ts";

const page = window as any;
page.sends = [];
page.ran = [];
let answer: ((ok: boolean) => void) | null = null;
page.ack = (ok: boolean) => answer?.(ok);

const skills = [
	{ id: `sk-${"a".repeat(24)}`, name: "review", description: "", source: "lokkit" as const, location: "Lokkit" },
	{ id: `sk-${"b".repeat(24)}`, name: "review", description: "", source: "project" as const, location: ".claude/skills/review" },
	{ id: `sk-${"c".repeat(24)}`, name: "deploy", description: "", source: "personal" as const, location: "~/.claude/skills/deploy" },
];
const items = [
	{ kind: "plan" as const, id: "p-0123456789ab", name: "Ship the composer", status: "active" },
	{ kind: "thread" as const, id: "123e4567-e89b-42d3-a456-426614174000", name: "Fix the header", status: "conversation" },
	{ kind: "build" as const, id: "b-0123456789ab", name: "Ship the composer", status: "active" },
];
// "sl" answers slowly and "slo" fast: the older answer, coming late, must not replace the newer.
const search = (query: string) => new Promise<any>((resolve) => setTimeout(() => resolve({
	ok: true, more: false, hits: [{ path: `src/${query}.ts`, kind: "file" }, { path: "src/my file.ts", kind: "file" }, { path: "src/", kind: "folder" }],
}), query === "sl" ? 400 : 20));
const snapshot = async (kind: ObjectKind, id: string) => ({
	ok: true as const, snapshot: { kind, id, at: "2026-12-21T12:00:00.000Z", name: items.find((item) => item.id === id)!.name, status: "active · 9 tasks", summary: `Plan ${id}: Ship the composer\nStatus: active\nTasks: 9` },
});
const seed: Draft = [
	{ type: "text", text: "Use " }, { type: "skill", skill: skills[1]! }, { type: "text", text: " on " },
	{ type: "object", snapshot: { kind: "plan", id: "p-0123456789ab", at: "2026-12-21T12:00:00.000Z", name: "M11b composer", status: "active · 9 tasks", summary: "Plan p-0123456789ab: M11b composer\nStatus: active\nTasks: 9" } },
	{ type: "text", text: " please" },
];

function Harness() {
	const [draft, setDraft] = useState<Draft>(seed);
	page.draft = draft;
	page.setDraft = setDraft;
	const held = location.hash === "#held";
	const status = new URLSearchParams(location.search).get("status") === "working" ? "working" : "idle";
	return (
		<Composer agent="Claude Code" status={status} onStop={() => page.ran.push("STOP")} {...(held ? { draft, onDraft: setDraft } : {})}
			onSend={(sent, paths) => {
				page.sends.push({ sent, paths });
				return new Promise<boolean>((resolve) => (answer = resolve));
			}}
			mentions={{ search }} skills={{ agent: "Claude Code", list: async () => ({ ok: true, skills }) }} objects={{ items, snapshot }}
			actions={[{ id: "attach", run: () => page.ran.push("attach") }, { id: "defaults", run: () => page.ran.push("defaults") }, { id: "mcp", run: () => page.ran.push("mcp") }]} />
	);
}

createRoot(document.getElementById("root")!).render(<Harness />);
