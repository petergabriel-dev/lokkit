// M11b T8: the Composer alone in Chromium, with fixtures for everything its owner gives it: no agent,
// no Electron, no server. `#held` seeds a draft its owner holds (the bare composer); otherwise the
// Composer holds its own (a live conversation). `?status=working` puts a turn in progress.
import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { ObjectKind } from "../../../src/app/main/policy.ts";
import { AppHarness, install, installStrip, OverlayHarness, StripHarness } from "./app.tsx";
import { Composer, editStep, Transcript, type FieldHandle } from "../../../src/app/renderer/Chat.tsx";
import { SnippetsDialog, type SnippetsApi } from "../../../src/app/renderer/SnippetsDialog.tsx";
import { SetupCommandDialog } from "../../../src/app/renderer/SetupCommandDialog.tsx";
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
	{ kind: "thread" as const, id: "123e4567-e89b-42d3-a456-426614174000", name: "Fix the header", status: "" },
	{ kind: "build" as const, id: "b-0123456789ab", name: "Ship the composer", status: "active" },
];
// "sl" answers slowly and "slo" fast: the older answer, coming late, must not replace the newer.
const search = (query: string) => new Promise<any>((resolve) => setTimeout(() => resolve({
	ok: true, more: false, hits: [{ path: `src/${query}.ts`, kind: "file" }, { path: "src/my file.ts", kind: "file" }, { path: "src/", kind: "folder" }],
}), query === "sl" ? 400 : 20));
const snapshot = async (kind: ObjectKind, id: string) => ({
	ok: true as const, snapshot: { kind, id, at: "2026-12-21T12:00:00.000Z", name: items.find((item) => item.id === id)!.name, status: "active · 9 tasks", summary: `Plan ${id}: Ship the composer\nStatus: active\nTasks: 9` },
});
// M11c: the user's snippets and the agent's commands. `?slow` answers the snippets late, so a shared
// name can appear after the list opened; window.snippetText and window.commandAnswer steer the answers.
const params = new URLSearchParams(location.search);
page.snippetText = { "Daily standup": "Yesterday:\nToday: /review @plan x", review: "Please review this carefully." };
if (params.has("slow")) page.snippetText.deploy = "Deploy notes.";
page.snippetRevision = {};
page.commandAnswer = { ok: true };
page.commandsRun = [];
let commandAnswered: (() => void) | null = null;
page.holdCommand = false;
page.releaseCommand = () => commandAnswered?.();
const revision = (name: string) => page.snippetRevision[name] ?? (name === "review" ? "a" : "b").repeat(32);
const snippets = {
	list: () => new Promise<any>((resolve) => setTimeout(() => resolve({
		ok: true, folder: "/data/snippets", skipped: [],
		snippets: Object.keys(page.snippetText).sort().map((name) => ({ name, revision: revision(name), size: 1 })),
	}), params.has("slow") ? 500 : 10)),
	read: async (name: string): Promise<any> => (page.snippetText[name] === undefined ? { ok: false, error: "gone" } : { ok: true, name, revision: revision(name), text: page.snippetText[name] }),
};
const commands = {
	session: "s-1", agent: "Claude Code",
	list: async (): Promise<any> => ({ ok: true, idle: true, commands: [
		{ id: "claude.context", name: "context", description: "Show how much of the context window this conversation uses.", args: [], confirm: false },
		{ id: "claude.compact", name: "compact", description: "Summarize the conversation so far to free up context.", args: [{ key: "instructions", label: "Instructions", help: "Optional. What the summary should keep, in one line.", kind: "text", required: false, max: 2000 }], confirm: false },
	] }),
	run: (id: string, args: Record<string, string>) => {
		page.commandsRun.push({ id, args });
		if (!page.holdCommand) return Promise.resolve(page.commandAnswer);
		return new Promise<any>((resolve) => (commandAnswered = () => resolve(page.commandAnswer)));
	},
};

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
			snippets={snippets} {...(held ? {} : { commands })}
			mentions={{ search }} skills={{ agent: "Claude Code", list: async () => ({ ok: true, skills }) }} objects={{ items, snapshot }}
			actions={[{ id: "attach", run: () => page.ran.push("attach") }, { id: "defaults", run: () => page.ran.push("defaults") }, { id: "mcp", run: () => page.ran.push("mcp") }]} />
	);
}

// M11c T6: `?gallery` draws a transcript with command rows above the Composer, in a column as wide as the
// app's chat column, for the screenshots at each viewport, theme and Reduce transparency.
const ROWS = [
	{ kind: "user" as const, id: "u1", text: "How much context is left?" },
	{ kind: "command" as const, id: "c1", name: "context", state: "done" as const, detail: "Context Usage\nclaude-opus · 41k/200k tokens (20%)\nSystem prompt: 3.1k\nMessages: 37.9k" },
	{ kind: "command" as const, id: "c2", name: "compact", state: "running" as const },
	{ kind: "command" as const, id: "c3", name: "review", state: "failed" as const, error: "Codex refused /review: there are no uncommitted changes. Nothing ran." },
	{ kind: "command" as const, id: "c4", name: "usage", state: "stopped" as const },
];
function Gallery() {
	return (
		<div style={{ display: "flex", flexDirection: "column", height: "100vh", width: "min(760px, calc(100vw - 280px))", margin: "0 auto" }}>
			<div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
				<Transcript rows={ROWS} hidden={0} mode="home" status="idle" onAnswer={() => {}} />
			</div>
			<Harness />
		</div>
	);
}
// M11c T7: `?dialog` puts the SnippetsDialog over a Composer holding a draft with pills, on an in-memory
// store: window.store (name → text and revision) changes "outside Lokkit"; window.confirmDelete answers the
// native dialog; window.menu("snippets" | "save-snippet") stands in for the File menu.
let tick = 0;
const store = new Map<string, { text: string; revision: string }>([["standup", { text: "Yesterday:\nToday:", revision: "r0".padEnd(32, "0") }]]);
page.store = store;
page.bump = (name: string, text: string) => store.set(name, { text, revision: `r${++tick}`.padEnd(32, "0") });
page.confirmDelete = true;
page.revealed = 0;
page.asked = [];
const fold = (name: string) => name.toLocaleLowerCase();
const taken = (name: string, except?: string) => [...store.keys()].some((n) => fold(n) === fold(name) && n !== except);
const api: SnippetsApi = {
	list: async () => ({ ok: true, folder: "/Users/me/Library/Application Support/Lokkit/snippets", snippets: [...store].map(([name, s]) => ({ name, revision: s.revision, size: s.text.length })), skipped: [{ file: "notes.md~", reason: "Its name has characters Lokkit doesn't use." }] }),
	read: async (name) => {
		const s = store.get(name);
		return s ? { ok: true, name, revision: s.revision, text: s.text } : { ok: false, error: `${name} was deleted outside Lokkit.`, conflict: true };
	},
	create: async (name, text) => {
		if (taken(name)) return { ok: false, error: `A snippet named ${name} already exists.` };
		const revision = `r${++tick}`.padEnd(32, "0");
		store.set(name, { text, revision });
		return { ok: true, name, revision };
	},
	save: async (name, revision, text, newName) => {
		const s = store.get(name);
		if (!s) return { ok: false, error: `${name} was deleted outside Lokkit.`, conflict: true };
		if (s.revision !== revision) return { ok: false, error: `${name} changed outside Lokkit.`, conflict: true };
		const to = newName ?? name;
		if (newName && taken(newName, name)) return { ok: false, error: `A snippet named ${newName} already exists.` };
		store.delete(name);
		const next = `r${++tick}`.padEnd(32, "0");
		store.set(to, { text, revision: next });
		return { ok: true, name: to, revision: next };
	},
	remove: async (name, revision) => {
		page.asked.push(name);
		const s = store.get(name);
		if (!s || s.revision !== revision) return { ok: false, error: `${name} changed outside Lokkit.`, conflict: true };
		if (!page.confirmDelete) return { ok: false, error: "Canceled. Nothing was deleted.", canceled: true };
		store.delete(name);
		return { ok: true };
	},
	reveal: async () => {
		page.revealed += 1;
		return { ok: true };
	},
};
// L5: window.storeDelay holds each request this long, so what's shown while it runs can be checked.
page.storeDelay = 0;
const slowApi = Object.fromEntries(Object.entries(api).map(([name, call]) => [name, async (...args: unknown[]) => {
	if (page.storeDelay) await new Promise((resolve) => setTimeout(resolve, page.storeDelay));
	return (call as (...args: unknown[]) => unknown)(...args);
}])) as unknown as SnippetsApi;
function DialogHarness() {
	const [draft, setDraft] = useState<Draft>(seed);
	const [ui, setUi] = useState<{ open: boolean; text?: string; request: number }>({ open: false, request: 0 });
	const field = useRef<FieldHandle>(null);
	page.draft = draft;
	page.setDraft = setDraft;
	page.menu = (type: string) => setUi((now) => type === "snippets" ? { open: true, request: now.request + 1 } : { open: true, text: field.current?.snippetText() ?? "", request: now.request + 1 });
	return (
		<>
			<Composer agent="Claude Code" status="idle" draft={draft} onDraft={setDraft} fieldRef={field} onStop={() => {}} onSend={() => {}}
				onSaveSnippet={(text) => setUi((now) => ({ open: true, text, request: now.request + 1 }))} />
			<SnippetsDialog open={ui.open} {...(ui.text !== undefined ? { initialText: ui.text } : {})} request={ui.request} snippets={slowApi} onClose={() => setUi((now) => ({ open: false, request: now.request }))} />
		</>
	);
}

// L15, L16: `?edit` puts the Build setup command dialog and a plain field beside the Composer; window.editMenu
// stands in for Edit → Undo and Redo, window.openSetup for File → Build Setup Command….
function EditHarness() {
	const [open, setOpen] = useState(false);
	page.editMenu = editStep;
	page.openSetup = () => setOpen(true);
	return (
		<>
			<Composer agent="Claude Code" status="idle" onStop={() => {}} onSend={() => {}} />
			<textarea id="plain" />
			<SetupCommandDialog open={open} value="" onSave={() => {}} onClose={() => setOpen(false)} />
		</>
	);
}

if (params.has("gallery") || params.has("app") || params.has("strip") || params.has("overlay")) document.getElementById("root")!.removeAttribute("style");
if (params.has("app")) install();
// Project tabs: `?strip` and `?overlay` (app.tsx), with the strip page's styles.
if (params.has("strip") || params.has("overlay")) await installStrip(params.has("overlay"));
createRoot(document.getElementById("root")!).render(params.has("strip") ? <StripHarness /> : params.has("overlay") ? <OverlayHarness /> : params.has("app") ? <AppHarness /> : params.has("gallery") ? <Gallery /> : params.has("edit") ? <EditHarness /> : params.has("dialog") ? <DialogHarness /> : <Harness />);
