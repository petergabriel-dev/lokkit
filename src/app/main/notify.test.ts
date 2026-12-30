import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { notificationBody, Notifier, NOTIFY_TITLE, NOTIFY_WORDS, CONVERSATION_WORDS, plannerBody, PLANNER_WORDS, SWITCH_OF, type NotifyCalls, type NotifyKind } from "./notify.ts";
import { NOTIFY_SWITCHES } from "./policy.ts";

test("each kind's text: the folder name, the plan title in quotes, and Lokkit's own words", () => {
	const words: Record<NotifyKind, string> = {
		needsUser: "app: “Add the cap” needs you",
		ready: "app: “Add the cap” is ready to review",
		stopped: "app: “Add the cap” stopped",
		planChange: "app: “Add the cap” proposes a plan change; its planner may ask you something",
		revision: "app: “Add the cap” has a revision waiting for your approval",
		// ADR-0042: never the order's reason.
		orderMerged: "app: “Add the cap” was merged on your order",
		orderStopped: "app: “Add the cap” order stopped",
		orderWaits: "app: “Add the cap” is waiting for you to open its conversation",
		orderFolder: "app: “Add the cap” is waiting for the project folder",
	};
	for (const [kind, text] of Object.entries(words)) assert.equal(notificationBody("app", "Add the cap", kind as NotifyKind), text);
});

test("M9b T3: a planner's two bodies are the folder name and Lokkit's words only, control characters stripped", () => {
	assert.equal(plannerBody("app", "asks"), "app: a planner is asking you something");
	assert.equal(plannerBody("app", "replied"), "app: a planner replied");
	assert.equal(plannerBody("my\napp\u0007", "replied"), "my app : a planner replied");
	assert.equal(plannerBody("app", "approval"), "app: a conversation is waiting for your approval", "never the card's own words");
});

test("invariant 10: the title is cut to 80 characters and control characters are stripped", () => {
	const long = "x".repeat(200);
	const body = notificationBody("app", long, "ready");
	const title = body.slice(body.indexOf("“") + 1, body.indexOf("”"));
	assert.equal(Array.from(title).length, 80);
	assert.ok(title.endsWith("…"));
	assert.equal(notificationBody("app", "y".repeat(80), "ready"), `app: “${"y".repeat(80)}” is ready to review`, "80 characters stay whole");
	assert.equal(notificationBody("my\napp", "A\u001b[31mred\u0007 plan\r\n", "stopped"), "my app: “A [31mred  plan” stopped");
});

function fake(focused = false) {
	let clock = 0;
	const log: string[] = [];
	const clicks: (() => void)[] = [];
	const calls: NotifyCalls & { focused(): boolean } = {
		focused: () => focused,
		show: (title, body, onClick) => {
			log.push(`show ${title}: ${body}`);
			clicks.push(onClick);
		},
		bounce: () => log.push("bounce"),
		badge: (count) => log.push(`badge ${count}`),
		now: () => clock,
	};
	return { calls, log, clicks, setFocused: (value: boolean) => (focused = value), tick: (ms: number) => (clock += ms) };
}

test("nothing while a window is focused; otherwise a banner, a bounce, and a badge counting events until focus", () => {
	const f = fake(true);
	const notifier = new Notifier(f.calls);
	notifier.post("a", () => {});
	assert.deepEqual(f.log, [], "a focused window shows it already");
	f.setFocused(false);
	let clicked = 0;
	notifier.post("a", () => clicked++);
	notifier.post("b", () => {});
	assert.deepEqual(f.log, [`show ${NOTIFY_TITLE}: a`, "bounce", "badge 1", `show ${NOTIFY_TITLE}: b`, "bounce", "badge 2"]);
	f.clicks[0]!();
	assert.equal(clicked, 1, "the click is the caller's");
	notifier.focus();
	assert.equal(f.log.at(-1), "badge 0");
	assert.equal(notifier.unseen, 0);
	const before = f.log.length;
	notifier.focus();
	assert.equal(f.log.length, before, "no badge call when there's nothing to clear");
	notifier.post("c", () => {});
	assert.equal(f.log.at(-1), "badge 1", "the count starts again after focus");
});

test("every kind has a switch: what needs the user, a ready Build, a planner's reply, and an ordered merge", () => {
	assert.deepEqual(Object.keys(SWITCH_OF).sort(), [...Object.keys(NOTIFY_WORDS), ...Object.keys(PLANNER_WORDS), ...Object.keys(CONVERSATION_WORDS)].sort());
	const covers = (name: string) => Object.entries(SWITCH_OF).filter(([, of]) => of === name).map(([kind]) => kind).sort();
	assert.deepEqual(Object.fromEntries(NOTIFY_SWITCHES.map((name) => [name, covers(name)])), {
		needs: ["approval", "asks", "needsUser", "orderFolder", "orderStopped", "orderWaits", "planChange", "revision", "stopped"], ready: ["ready"], plan: ["replied"], merged: ["orderMerged"],
	});
});

test("a switch that is off: no banner, bounce or badge for its events, and the project's return still counts them; the others post as before", () => {
	for (const off of NOTIFY_SWITCHES) {
		const f = fake();
		const notifier = new Notifier(f.calls);
		for (const [kind, name] of Object.entries(SWITCH_OF)) notifier.post(kind, () => {}, "/p", name === off);
		const loud = Object.entries(SWITCH_OF).filter(([, name]) => name !== off).map(([kind]) => kind);
		assert.deepEqual(f.log, loud.flatMap((kind, i) => [`show ${NOTIFY_TITLE}: ${kind}`, "bounce", `badge ${i + 1}`]), off);
		assert.equal(notifier.unseen, loud.length, "the badge counts what was shown");
	}
	const f = fake();
	const notifier = new Notifier(f.calls);
	notifier.blur();
	f.tick(6 * 60_000);
	notifier.post("a", () => {}, "/p", true);
	f.setFocused(true);
	assert.equal(notifier.focus("/p"), 6 * 60_000, "What now? still hears of it");
	assert.deepEqual(f.log, [], "and no badge to clear");
	notifier.post("b", () => {}, "/p", true);
	assert.equal(notifier.focus("/p"), undefined, "nothing while focused, as before");
});

test("a throwing call is logged and changes nothing else; the next post still works", (t) => {
	const errors: string[] = [];
	t.mock.method(console, "error", (text: string) => errors.push(text));
	const f = fake();
	const notifier = new Notifier({ ...f.calls, show: () => { throw new Error("no banner"); } });
	assert.doesNotThrow(() => notifier.post("a", () => {}));
	assert.deepEqual(f.log, ["bounce", "badge 1"], "the bounce and badge still happen");
	assert.match(errors[0]!, /couldn't show a notification: no banner/);
	const broken = new Notifier({ focused: () => { throw new Error("x"); }, show: () => { throw new Error("x"); }, bounce: () => { throw new Error("x"); }, badge: () => { throw new Error("x"); } });
	assert.doesNotThrow(() => broken.post("a", () => {}));
	assert.equal(broken.unseen, 0, "a window that can't be checked counts as focused: nothing is posted");
	const noBadge = new Notifier({ ...f.calls, badge: () => { throw new Error("no permission"); } });
	assert.doesNotThrow(() => noBadge.post("b", () => {}));
	assert.doesNotThrow(() => noBadge.focus());
});

test("notify.ts imports no Electron, and main posts no notification at start", () => {
	assert.ok(!/from "electron"/.test(readFileSync(new URL("./notify.ts", import.meta.url), "utf8")));
	// Since M8a the server process sees the Build events and sends Lokkit's own text; main shows it.
	const api = readFileSync(new URL("./api.ts", import.meta.url), "utf8");
	const main = readFileSync(new URL("./main.ts", import.meta.url), "utf8");
	// Events come only from the seams, never from reading saved state at start.
	assert.equal(api.match(/notifyBuild\(/g)?.length, 4, "the function, and its calls from Builds, the store and the sessions' stopped event");
	assert.ok(api.includes('buildStopped: (_owner, project, build) => notifyBuild(project, build, "stopped"),'));
	assert.ok(api.includes('notify(project, kind, notificationBody(basename(project), title, kind));'));
	// main posts only on the server's notify event, and only for a project in a tab, open or closed.
	assert.equal(main.match(/notifier\.post\(/g)?.length, 1);
	assert.ok(main.includes('peer.on("notify", (payload) => {') && main.includes("if (!tabs.byProject(project)) return;"));
	// M9c: the window's focus hands the selected tab its project's return, and so does selecting a tab in the focused window; blur marks Lokkit away.
	assert.ok(main.includes('const awayMs = notifier.focus(state?.project?.path);\n\t\tif (state && awayMs !== undefined) send(state.id, "menu:command", { type: "returned", awayMs } satisfies MenuCommand);'));
	assert.ok(main.includes('if (!live()?.isFocused()) return;\n\tconst awayMs = notifier.focus(tab.project.path);\n\tif (awayMs !== undefined) send(tab.id, "menu:command", { type: "returned", awayMs } satisfies MenuCommand);'));
	assert.ok(main.includes('app.on("browser-window-blur", () => {\n\t\tnotifier.blur();\n\t});'));
	assert.equal(api.match(/peer\.emit\("notify"/g)?.length, 1, "every event carries its kind");
	assert.ok(main.includes("notifier.post(body, () => showProject(project), project, settings.quiet.includes(SWITCH_OF[kind]));"));
	// One tab per project: a tab that ends forgets its project's return.
	assert.equal(main.match(/notifier\.forget\(/g)?.length, 1, "passed to tabs.ts, whose stop and clear call it (tabs.test.ts)");
	assert.ok(main.includes("forget: (path) => notifier.forget(path),"));
	assert.ok(main.includes("if (!Notification.isSupported()) return;"));
	assert.ok(main.includes('app.dock?.bounce("informational")'));
});

// --- M9c: time away, and each project's return ------------------------------------------------------

const MIN = 60_000;

test("M9c T3: no event, no return; an event while focused, no return", () => {
	const f = fake(true);
	const notifier = new Notifier(f.calls);
	notifier.blur();
	f.tick(10 * MIN);
	assert.equal(notifier.focus("/p"), undefined, "away, but nothing changed");
	notifier.post("a", () => {}, "/p");
	f.tick(10 * MIN);
	assert.equal(notifier.focus("/p"), undefined, "a focused window shows it already");
	assert.equal(notifier.focus(), undefined);
});

test("M9c T3: blur, an event, focus: the time away comes back once, for that project's window", () => {
	const f = fake();
	const notifier = new Notifier(f.calls);
	notifier.blur();
	f.tick(2 * MIN);
	notifier.post("a", () => {}, "/p");
	f.tick(4 * MIN);
	notifier.post("b", () => {}, "/p");
	f.tick(1 * MIN);
	f.setFocused(true);
	assert.equal(notifier.focus("/p"), 7 * MIN, "from the blur, not the event");
	assert.equal(f.log.at(-1), "badge 0", "the badge still clears");
	assert.equal(notifier.focus("/p"), undefined, "once");
	// No blur seen (Lokkit started in the background): from the first event.
	const g = fake();
	const fresh = new Notifier(g.calls);
	g.tick(30 * MIN);
	fresh.post("a", () => {}, "/p");
	g.tick(3 * MIN);
	assert.equal(fresh.focus("/p"), 3 * MIN);
	// An event with no project (none today) marks nothing.
	const h = fake();
	const none = new Notifier(h.calls);
	none.blur();
	none.post("a", () => {});
	h.tick(MIN);
	assert.equal(none.focus("/p"), undefined);
});

test("M9c T3: two projects: each return waits for its own tab in a focused window; another tab's look doesn't take it", () => {
	const f = fake();
	const notifier = new Notifier(f.calls);
	notifier.blur();
	notifier.post("a", () => {}, "/a");
	notifier.post("b", () => {}, "/b");
	f.tick(6 * MIN);
	assert.equal(notifier.focus("/a"), 6 * MIN);
	// Working in /a for a while, then switching to /b's window: /b's return still holds its time away.
	notifier.blur();
	f.tick(5);
	assert.equal(notifier.focus("/b"), 6 * MIN);
	assert.equal(notifier.focus("/b"), undefined);
	// A window with no project takes no return.
	notifier.blur();
	notifier.post("c", () => {}, "/c");
	f.tick(MIN);
	assert.equal(notifier.focus(undefined), undefined);
	assert.equal(notifier.focus("/c"), MIN, "still /c's when its window is focused");
});

test("M9c T3: a quick switch between two Lokkit windows is a few milliseconds away; forget drops a closed window's return", () => {
	const f = fake();
	const notifier = new Notifier(f.calls);
	notifier.blur();
	f.tick(3);
	notifier.post("a", () => {}, "/a");
	f.tick(2);
	assert.equal(notifier.focus("/a"), 5, "a return, but far below any away time");
	notifier.blur();
	notifier.post("a", () => {}, "/a");
	notifier.post("b", () => {}, "/b");
	f.tick(9 * MIN);
	notifier.forget("/a");
	assert.equal(notifier.focus("/a"), undefined, "forgotten before the focus");
	assert.equal(notifier.focus("/b"), 9 * MIN);
	notifier.blur();
	notifier.post("b", () => {}, "/b");
	f.tick(MIN);
	assert.equal(notifier.focus("/x"), undefined);
	notifier.forget("/b");
	assert.equal(notifier.focus("/b"), undefined, "forgotten after another window's focus");
});

test("a piece of an order for several notifies by its own title, in Lokkit's words only", () => {
	assert.deepEqual((["needsUser", "orderMerged", "orderWaits"] as const).map((kind) => notificationBody("app", "Quiet hours", kind)), [
		"app: “Quiet hours” needs you", "app: “Quiet hours” was merged on your order", "app: “Quiet hours” is waiting for you to open its conversation",
	]);
});
