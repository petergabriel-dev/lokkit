import { strict as assert } from "node:assert";
import { test } from "node:test";
import { firstFew, groupHeading, shownHits, ACTION_LABELS, activeHit, atGroups, atMatches, MAX_GROUP, sharedNote, slashGroups, slashMatches, stepHit } from "./attach.ts";
import { addAttachments, ATTACH_ONLY, attachedLine, baseName, collectFiles, draftOf, droppedItems, filesMatch, insertMention, kindHint, MAX_ATTACHMENTS, MAX_MENTION_QUERY, mentionAt, messageText, pillLabel, TOO_MANY, type AttachIo } from "./attach.ts";

const io = (paths: Record<string, string>, saved: string[] = []): AttachIo & { saves: Uint8Array[] } => {
	const saves: Uint8Array[] = [];
	return {
		saves,
		pathFor: (file) => paths[file.name] ?? "",
		saveImage: async (bytes) => {
			saves.push(bytes);
			const path = saved.shift();
			return path ? { ok: true, path } : { ok: false, error: ATTACH_ONLY };
		},
	};
};
const file = (name: string, type = "", body = "x") => new File([body], name, { type });

test("M11a T7: a pill's name, kind and words", () => {
	assert.equal(baseName("/Users/me/Screen Shot.png"), "Screen Shot.png");
	assert.equal(baseName("/Users/me/src/"), "src");
	assert.equal(baseName("/"), "/");
	assert.deepEqual(draftOf("/Users/me/src", "folder"), { kind: "folder", path: "/Users/me/src", name: "src" });
	assert.equal(pillLabel(draftOf("/a/notes.md", "file")), "file · notes.md");
	assert.equal(attachedLine(2), "2 attached");
	assert.equal(kindHint("", true), "folder");
	assert.equal(kindHint("image/png", false), "image");
	assert.equal(kindHint("image/svg+xml", false), "file", "an SVG is a file: Lokkit never draws it");
	assert.equal(kindHint("text/plain", false), "file");
});

test("M11a T7: adding keeps each path once and at most 20, and says so when some are left out", () => {
	const a = draftOf("/a/1", "file");
	assert.deepEqual(addAttachments([], [a, a]), { list: [a] });
	assert.deepEqual(addAttachments([a], [draftOf("/a/1", "image")]), { list: [a] }, "the first stays");
	const nineteen = Array.from({ length: MAX_ATTACHMENTS - 1 }, (_, i) => draftOf(`/a/${i + 10}`, "file"));
	const full = addAttachments(nineteen, [a]);
	assert.equal(full.list.length, MAX_ATTACHMENTS);
	assert.equal(full.error, undefined);
	const over = addAttachments(full.list, [draftOf("/a/new", "file"), draftOf("/a/1", "file")]);
	assert.deepEqual(over, { list: full.list, error: TOO_MANY });
	assert.equal(TOO_MANY, "That's more than 20 attachments.");
	// A duplicate alone at the limit isn't "more".
	assert.deepEqual(addAttachments(full.list, [a]), { list: full.list });
});

test("M11a T7: dropped and pasted files: a path is used as is, a pathless image is saved, anything else is refused", async () => {
	const fake = io({ "notes.md": "/Users/me/notes.md", "src": "/Users/me/src", "shot.png": "/Users/me/shot.png" }, ["/cache/abc.png"]);
	const got = await collectFiles([
		{ file: file("notes.md", "text/markdown"), directory: false },
		{ file: file("src"), directory: true },
		{ file: file("shot.png", "image/png"), directory: false },
		{ file: file("image.png", "image/png", "PNGBYTES"), directory: false },
		{ file: file("link.webloc", "text/uri-list"), directory: false },
	], fake);
	assert.deepEqual(got, {
		added: [
			{ kind: "file", path: "/Users/me/notes.md", name: "notes.md" },
			{ kind: "folder", path: "/Users/me/src", name: "src" },
			{ kind: "image", path: "/Users/me/shot.png", name: "shot.png" },
			{ kind: "image", path: "/cache/abc.png", name: "abc.png" },
		],
		error: ATTACH_ONLY,
	});
	assert.equal(new TextDecoder().decode(fake.saves[0]), "PNGBYTES");
	assert.equal(fake.saves.length, 1, "only the image with no path is saved");
	// A save the server refuses says why; a pathless folder is refused.
	assert.deepEqual(await collectFiles([{ file: file("x.png", "image/png"), directory: false }], io({})), { added: [], error: ATTACH_ONLY });
	assert.deepEqual(await collectFiles([{ file: file("dir"), directory: true }], io({})), { added: [], error: ATTACH_ONLY });
	// A pathFor that throws is a file with no path, never a crash.
	assert.deepEqual(await collectFiles([{ file: file("a.txt"), directory: false }], { pathFor: () => { throw new Error("no"); }, saveImage: async () => ({ ok: false, error: "x" }) }), { added: [], error: ATTACH_ONLY });
	assert.equal(ATTACH_ONLY, "Lokkit can attach only files and folders on this Mac, or images.");
});

test("M11a T7: droppedItems reads files only, with whether each is a folder", () => {
	const items = [
		{ kind: "string", getAsFile: () => null },
		{ kind: "file", getAsFile: () => file("a.txt"), webkitGetAsEntry: () => ({ isDirectory: false }) },
		{ kind: "file", getAsFile: () => file("src"), webkitGetAsEntry: () => ({ isDirectory: true }) },
		{ kind: "file", getAsFile: () => null },
	];
	const got = droppedItems({ items } as unknown as DataTransfer);
	assert.deepEqual(got.map((i) => [i.file.name, i.directory]), [["a.txt", false], ["src", true]]);
	assert.deepEqual(droppedItems(null), []);
});

test("M11a T7: white space alone with attachments sends no text; without them, the text as typed", () => {
	assert.equal(messageText("  \n", 1), "");
	assert.equal(messageText(" see ", 1), " see ");
	assert.equal(messageText("  ", 0), "  ");
});

test("M11a T9: mentionAt finds the @ token the caret ends: at the start or after white space, never inside a word", () => {
	assert.deepEqual(mentionAt("@", 1), { start: 0, query: "" });
	assert.deepEqual(mentionAt("@src/ap", 7), { start: 0, query: "src/ap" });
	assert.deepEqual(mentionAt("look at @read", 13), { start: 8, query: "read" });
	assert.deepEqual(mentionAt("one\n@two", 8), { start: 4, query: "two" }, "after a line break");
	assert.deepEqual(mentionAt("look at @readme please", 11), { start: 8, query: "re" }, "the query ends at the caret");
	assert.equal(mentionAt("me@example.com", 14), null, "an email address is not a mention");
	assert.equal(mentionAt("@src done", 9), null, "typing past the token closes it");
	assert.equal(mentionAt("no at sign", 5), null);
	assert.equal(mentionAt("@" + "a".repeat(MAX_MENTION_QUERY + 1), MAX_MENTION_QUERY + 2), null, "past the server's limit");
});

test("M11a T9: insertMention puts @<path> and a space in place of the whole token; a path with white space is quoted", () => {
	const file = { path: "src/app/main.ts", kind: "file" as const };
	assert.deepEqual(insertMention("@ma", 0, file), { text: "@src/app/main.ts ", caret: 17 });
	assert.deepEqual(insertMention("read @ma then", 5, file), { text: "read @src/app/main.ts then", caret: 22 }, "a space already there is used");
	assert.deepEqual(insertMention("read @mainxx", 5, file), { text: "read @src/app/main.ts ", caret: 22 }, "the rest of the token past the caret goes too");
	assert.deepEqual(insertMention("@do", 0, { path: "docs/My Notes.md", kind: "file" }), { text: '@"docs/My Notes.md" ', caret: 20 });
	assert.deepEqual(insertMention("see @sr", 4, { path: "src/", kind: "folder" }), { text: "see @src/ ", caret: 10 }, "a folder ends in /");
	assert.equal(filesMatch(0), "No files match.");
	assert.equal(filesMatch(1), "1 file matches");
	assert.equal(filesMatch(12), "12 files match");
});

// ── M11b T7: the grouped lists ──

const ITEMS = [
	{ kind: "plan" as const, id: "p-0123456789ab", name: "Ship the composer", status: "active" },
	{ kind: "thread" as const, id: "123e4567-e89b-42d3-a456-426614174000", name: "Fix the header", status: "" },
	{ kind: "build" as const, id: "b-0123456789ab", name: "Ship the composer", status: "active" },
];
const SKILLS = [
	{ id: `sk-${"a".repeat(24)}`, name: "review", description: "", source: "lokkit" as const, location: "Lokkit" },
	{ id: `sk-${"b".repeat(24)}`, name: "review", description: "", source: "project" as const, location: ".claude/skills/review" },
	{ id: `sk-${"c".repeat(24)}`, name: "deploy", description: "", source: "personal" as const, location: "~/.claude/skills/deploy" },
];
const labels = (result: { groups: { label: string; hits: { label: string }[] }[] }) => result.groups.map((g) => `${g.label}: ${g.hits.map((h) => h.label).join(", ")}`);

test("M11b T7: @ groups files, folders, plans, conversations and Builds; @plan, @thread and @build narrow; Git failing still lists Lokkit's items", () => {
	const found = { ok: true as const, hits: [{ path: "src/ship.ts", kind: "file" as const }, { path: "src/", kind: "folder" as const }], more: false };
	assert.deepEqual(labels(atGroups("ship", undefined, found, ITEMS)), ["Files: src/ship.ts", "Folders: src/", "Plans: Ship the composer", "Builds: Ship the composer"]);
	assert.deepEqual(labels(atGroups("", "thread", found, ITEMS)), ["Conversations: Fix the header"], "narrowed: no files");
	assert.deepEqual(atGroups("", "thread", undefined, ITEMS).groups[0]!.hits.map((h) => [h.name, h.detail]), [["Fix the header, conversation", ""]], "L13: its kind once");
	assert.deepEqual(labels(atGroups("SHIP", "build", undefined, ITEMS)), ["Builds: Ship the composer"], "case ignored");
	const refused = atGroups("", undefined, { ok: false, error: "Not a repository." }, ITEMS);
	assert.deepEqual(refused.groups[0], { label: "Files", hits: [], note: "Not a repository." });
	assert.equal(refused.groups.length, 4);
	assert.equal(atGroups("", undefined, { ...found, more: true }, []).more, true);
	const many = Array.from({ length: MAX_GROUP + 1 }, (_, i) => ({ kind: "plan" as const, id: `p-${i}`, name: `Plan ${i}`, status: "draft" }));
	const cut = atGroups("", "plan", undefined, many);
	assert.equal(cut.groups[0]!.hits.length, MAX_GROUP);
	assert.equal(cut.more, true);
	// Ids stay distinct across kinds with the same name.
	const ids = atGroups("ship", undefined, undefined, ITEMS).groups.flatMap((g) => g.hits.map((h) => h.id));
	assert.equal(new Set(ids).size, ids.length);
	assert.equal(atGroups("zzz", undefined, undefined, ITEMS).groups.length, 0);
});

test("M11b T7: / lists every copy of a skill with its source and location, then the actions here in the menu's order and words", () => {
	const run = () => {};
	const actions = [{ id: "mcp" as const, run }, { id: "attach" as const, run }, { id: "defaults" as const, run }];
	const result = slashGroups("", SKILLS, actions);
	assert.deepEqual(labels(result), ["Skills: review, review, deploy", "Actions: Attach Files…, Defaults…, MCP Servers…"]);
	const [lokkit, project] = result.groups[0]!.hits;
	assert.equal(lokkit!.detail, "Lokkit");
	assert.equal(lokkit!.name, "review, Lokkit skill");
	assert.equal(project!.name, "review, project skill, .claude/skills/review");
	assert.notEqual(lokkit!.id, project!.id, "copies stay apart");
	assert.deepEqual(labels(slashGroups("rev", SKILLS, actions)), ["Skills: review, review"]);
	assert.deepEqual(labels(slashGroups("att", SKILLS, [{ id: "attach", run }])), ["Actions: Attach Files…"], "a worker's Chat tab: Attach Files… only");
	assert.deepEqual(slashGroups("tmp", SKILLS, actions).groups, []);
	assert.deepEqual(Object.values(ACTION_LABELS), ["Attach Files…", "Show Plans and Notes", "Defaults…", "Build Setup Command…", "MCP Servers…", "Save as Snippet…"], "M11c: Save as Snippet… last, where the SnippetsDialog can open");
	assert.equal(atMatches(1), "1 match");
	assert.equal(atMatches(3), "3 matches");
	assert.equal(slashMatches(4), "4 skills and actions");
});

// ── M11c T6: Snippets and "<Agent> commands" before Skills and Actions; the shared-name rule ──

const COMMANDS = [
	{ id: "claude.context", name: "context", description: "Show how much of the context window this conversation uses.", args: [], confirm: false },
	{ id: "claude.compact", name: "compact", description: "Summarize the conversation so far to free up context.", args: [{ key: "instructions", label: "Instructions", kind: "text" as const, required: false, max: 2000 }], confirm: false },
];
const SNIPPETS = [{ name: "review", revision: "a".repeat(32) }, { name: "Daily standup", revision: "b".repeat(32) }];

test("M11c T6: the / list's order is Snippets, <Agent> commands, Skills, Actions; each group loads and fails on its own", () => {
	const run = () => {};
	const all = slashGroups("", SKILLS, [{ id: "attach", run }], { snippets: SNIPPETS, commands: { agent: "Claude Code", state: COMMANDS } });
	assert.deepEqual(labels(all), ["Snippets: review, Daily standup", "Claude Code commands: /context, /compact", "Skills: review, review, deploy", "Actions: Attach Files…"]);
	assert.deepEqual(all.groups[1]!.hits.map((h) => h.name), ["/context, Claude Code command, Show how much of the context window this conversation uses.", "/compact, Claude Code command, Summarize the conversation so far to free up context."]);
	// Matching by name, in any case; a group with no match and no state is left out.
	assert.deepEqual(labels(slashGroups("STAND", SKILLS, [], { snippets: SNIPPETS, commands: { agent: "Codex", state: COMMANDS } })), ["Snippets: Daily standup"]);
	// One slow or failed group never holds up another.
	const mixed = slashGroups("rev", "loading", [], { snippets: "error", commands: { agent: "Codex", state: "loading" } });
	assert.deepEqual(mixed.groups.map((g) => [g.label, g.status, g.note]), [["Snippets", "error", "Couldn't list snippets."], ["Codex commands", "loading", "Loading…"], ["Skills", "loading", "Loading…"]]);
	const busy = slashGroups("", SKILLS, [], { snippets: SNIPPETS, commands: { agent: "Codex", state: "idle-only" } });
	assert.deepEqual(busy.groups[1], { label: "Codex commands", hits: [], status: "idle-only", note: "Commands run when Codex is idle." });
	// The bare composer: no session, so no Commands group at all.
	assert.ok(!slashGroups("", SKILLS, [], { snippets: SNIPPETS }).groups.some((g) => g.label.endsWith("commands")));
	// A failed skills read leaves Skills out; the others stay.
	assert.deepEqual(labels(slashGroups("", "error", [], { snippets: SNIPPETS })), ["Snippets: review, Daily standup"]);
	assert.equal(atMatches(1), "1 match");
});

test("M11c T6: a shared name never picks itself: no active option until the user moves; ↓ goes to the first, ↑ to the last", () => {
	const hits = slashGroups("rev", SKILLS, [], { snippets: SNIPPETS }).groups.flatMap((g) => g.hits);
	assert.deepEqual(hits.map((h) => h.label), ["review", "review", "review"]);
	assert.equal(activeHit(hits, "", true), undefined);
	assert.equal(sharedNote(hits), "3 items are named review. Choose one with ↑ or ↓.");
	assert.equal(stepHit(hits, -1, "down")!.id, hits[0]!.id);
	assert.equal(stepHit(hits, -1, "up")!.id, hits[2]!.id);
	assert.equal(stepHit(hits, 2, "down")!.id, hits[0]!.id);
	// Moved to: that option is active, shared or not.
	assert.equal(activeHit(hits, hits[1]!.id, true)!.id, hits[1]!.id);
	// A unique first is active as before; the @ list keeps M11b's rule.
	const unique = slashGroups("dep", SKILLS, [], { snippets: SNIPPETS }).groups.flatMap((g) => g.hits);
	assert.equal(activeHit(unique, "", true)!.label, "deploy");
	assert.equal(sharedNote(unique), undefined);
	assert.equal(activeHit(hits, "", false)!.id, hits[0]!.id);
	// A late answer that makes the first shared clears it the same way: active is worked out from the hits each time.
	const before = slashGroups("rev", "loading", [], { snippets: [SNIPPETS[0]!] }).groups.flatMap((g) => g.hits);
	assert.equal(activeHit(before, "", true)!.label, "review");
	assert.equal(activeHit(hits, "", true), undefined);
	// Names are compared in any case: a snippet "Review" and a command /review.
	const cased = slashGroups("rev", [], [], { snippets: [{ name: "Review", revision: "c".repeat(32) }], commands: { agent: "Codex", state: [{ id: "codex.review", name: "review", description: "Review the uncommitted changes in this project, read-only.", args: [], confirm: false }] } }).groups.flatMap((g) => g.hits);
	assert.equal(activeHit(cased, "", true), undefined);
	assert.equal(sharedNote(cased), "2 items are named Review. Choose one with ↑ or ↓.");
	void slashMatches;
});

test("M11c T8, Section 1: filtering the / list over 200 cached snippets, the commands and skills takes p95 under 50 ms over 30 samples, with no disk read", (t) => {
	const snippets = Array.from({ length: 200 }, (_, i) => ({ name: `snippet ${String(i).padStart(3, "0")}`, revision: i.toString(16).padStart(32, "0") }));
	const queries = ["", "s", "sn", "snip", "snippet 1", "snippet 19", "review", "zzz", "comp", "CONT"];
	const times: number[] = [];
	for (let i = 0; i < 30; i++) {
		const query = queries[i % queries.length]!;
		const started = performance.now();
		const groups = slashGroups(query, SKILLS, [{ id: "attach", run: () => {} }], { snippets, commands: { agent: "Claude Code", state: COMMANDS } });
		times.push(performance.now() - started);
		assert.ok(groups.groups.length >= 0);
	}
	times.sort((a, b) => a - b);
	const p95 = times[Math.ceil(times.length * 0.95) - 1]!;
	t.diagnostic(`filter 200: p95 ${p95.toFixed(2)} ms, median ${times[15]!.toFixed(2)} ms`);
	assert.ok(p95 < 50, `p95 ${p95} ms`);
	// Each group is capped, so a long library never floods the list.
	assert.ok(slashGroups("snippet", SKILLS, [], { snippets }).groups[0]!.hits.length <= MAX_GROUP);
});

test("only / typed: the first few of each group, a heading that counts, and a name shared with a hidden item still never picks itself", () => {
	assert.deepEqual([firstFew(600), firstFew(800)], [2, 3]);
	const hits = (n: number) => slashGroups("", Array.from({ length: n }, (_, i) => ({ ...SKILLS[0]!, name: `skill-${i}`, path: `/s/${i}` })), []).groups[0]!;
	assert.equal(shownHits(hits(23), 3).length, 3);
	assert.equal(groupHeading(hits(23), 3), "Skills · 3 of 23");
	assert.equal(groupHeading(hits(3), 3), "Skills", "nothing held back");
	assert.equal(groupHeading(hits(23)), "Skills", "once more is typed, the whole group");
	assert.equal(groupHeading(hits(MAX_GROUP + 10), 3), `Skills · 3 of ${MAX_GROUP + 10}`, "all that match, not the 50 kept");
	const all = slashGroups("", [0, 1, 2, 3].map((i) => ({ ...SKILLS[0]!, name: i === 3 ? "s0" : `s${i}`, path: `/s/${i}` })), []).groups[0]!.hits;
	const first = all[0]!, twin = all.filter((hit) => hit.name === first.name);
	const shown = all.filter((hit) => hit === first || !twin.includes(hit));
	assert.ok(twin.length > 1);
	assert.equal(activeHit(shown, "", true, all), undefined);
	assert.match(sharedNote(shown, all) ?? "", /^2 items are named .*\. Keep typing to see them all\.$/);
	assert.match(sharedNote(all) ?? "", /Choose one with ↑ or ↓\.$/);
});
