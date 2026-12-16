import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { notificationBody, Notifier, NOTIFY_TITLE, plannerBody, type NotifyCalls, type NotifyKind } from "./notify.ts";

test("each kind's text: the folder name, the plan title in quotes, and Lokkit's own words", () => {
	const words: Record<NotifyKind, string> = {
		needsUser: "app: “Add the cap” needs you",
		ready: "app: “Add the cap” is ready to review",
		stopped: "app: “Add the cap” stopped",
		planChange: "app: “Add the cap” proposes a plan change; its planner may ask you something",
		revision: "app: “Add the cap” has a revision waiting for your approval",
	};
	for (const [kind, text] of Object.entries(words)) assert.equal(notificationBody("app", "Add the cap", kind as NotifyKind), text);
});

test("M9b T3: a planner's two bodies are the folder name and Lokkit's words only, control characters stripped", () => {
	assert.equal(plannerBody("app", "asks"), "app: a planner is asking you something");
	assert.equal(plannerBody("app", "replied"), "app: a planner replied");
	assert.equal(plannerBody("my\napp\u0007", "replied"), "my app : a planner replied");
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
	};
	return { calls, log, clicks, setFocused: (value: boolean) => (focused = value) };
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
	assert.ok(api.includes('peer.emit("notify", { project, body: notificationBody(basename(project), title, kind) });'));
	// main posts only on the server's notify event, and only for a project open in a window.
	assert.equal(main.match(/notifier\.post\(/g)?.length, 1);
	assert.ok(main.includes('peer.on("notify", (payload) => {') && main.includes("if (![...windows.values()].some((w) => w.project?.path === project)) return;"));
	// M9b: focus also re-applies the Session menu's context; the badge still clears first.
	assert.ok(main.includes('app.on("browser-window-focus", () => {\n\t\tnotifier.focus();\n\t\tapplyMenuContext();\n\t});'));
	assert.ok(main.includes("if (!Notification.isSupported()) return;"));
	assert.ok(main.includes('app.dock?.bounce("informational")'));
});
