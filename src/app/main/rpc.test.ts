import { strict as assert } from "node:assert";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, test } from "node:test";
import { PEER_GONE, Peer, processPort, type Message, type Port } from "./rpc.ts";

/** Two ports joined in memory: each message is copied as JSON and delivered later, as over IPC. */
function pair(): [Port, Port, () => void] {
	const sides = [0, 1].map(() => ({ message: [] as ((m: unknown) => void)[], close: [] as (() => void)[], open: true }));
	const port = (me: number): Port => ({
		send: (message) => {
			if (!sides[me]!.open) return;
			const copy = JSON.parse(JSON.stringify(message));
			queueMicrotask(() => sides[1 - me]!.message.forEach((h) => h(copy)));
		},
		onMessage: (h) => void sides[me]!.message.push(h),
		onClose: (h) => void sides[me]!.close.push(h),
	});
	const close = () => sides.forEach((s) => {
		if (!s.open) return;
		s.open = false;
		s.close.forEach((h) => h());
	});
	return [port(0), port(1), close];
}

test("rpc: requests are answered by id in both directions, and a failure answers with its message", async () => {
	const [a, b] = pair();
	const left = new Peer(a), right = new Peer(b);
	right.handle("double", (n) => (n as number) * 2);
	right.handle("slow", async (n) => {
		await new Promise((r) => setTimeout(r, 20));
		return n;
	});
	right.handle("fail", () => {
		throw new Error("nope");
	});
	right.handle("ask-back", async (n) => [n, await right.request("inc", n)]);
	left.handle("inc", (n) => (n as number) + 1);
	// Answers can come back out of order; each finds its own request.
	const [slow, fast] = await Promise.all([left.request("slow", "first"), left.request("double", 21)]);
	assert.deepEqual([slow, fast], ["first", 42]);
	assert.deepEqual(await left.request("ask-back", 1), [1, 2]);
	await assert.rejects(left.request("fail"), /^Error: nope$/);
	await assert.rejects(left.request("missing"), /Unknown method: missing/);
});

test("rpc: events arrive in send order, and a listener that throws doesn't stop the next", async () => {
	const [a, b] = pair();
	const left = new Peer(a), right = new Peer(b);
	const seen: unknown[] = [];
	right.on("n", (n) => {
		if (n === 2) throw new Error("listener bug");
		seen.push(n);
	});
	const errors: unknown[] = [];
	const original = console.error;
	console.error = (...args: unknown[]) => void errors.push(args.join(" "));
	try {
		for (let i = 0; i < 5; i++) left.emit("n", i);
		left.emit("unheard", "x");
		await new Promise((r) => setTimeout(r, 10));
	} finally {
		console.error = original;
	}
	assert.deepEqual(seen, [0, 1, 3, 4]);
	assert.equal(errors.length, 1);
});

test("rpc: a malformed message is dropped without a throw, and an unknown answer id is ignored", async () => {
	const [a, b] = pair();
	const right = new Peer(b);
	right.handle("echo", (p) => p);
	const replies: unknown[] = [];
	a.onMessage((m) => replies.push(m));
	for (const bad of [null, 7, "req", {}, { t: "req" }, { t: "req", id: 0, method: "echo" }, { t: "req", id: 1.5, method: "echo" }, { t: "req", id: 1, method: 3 },
		{ t: "res", id: 99, ok: true }, { t: "res", id: 1, ok: false }, { t: "evt" }, { t: "other", id: 1 }]) a.send(bad as Message);
	a.send({ t: "req", id: 5, method: "echo", params: "ok" });
	await new Promise((r) => setTimeout(r, 10));
	assert.deepEqual(replies, [{ t: "res", id: 5, ok: true, result: "ok" }]);
});

test("rpc: closing rejects every pending request; later requests reject and sends do nothing", async () => {
	const [a, b, close] = pair();
	const left = new Peer(a), right = new Peer(b);
	right.handle("hang", () => new Promise(() => {}));
	let heard = 0;
	right.on("e", () => heard++);
	const closes: string[] = [];
	left.onClose(() => closes.push("left"));
	right.onClose(() => closes.push("right"));
	const pending = [left.request("hang"), left.request("hang")];
	await new Promise((r) => setTimeout(r, 5));
	close();
	for (const p of pending) await assert.rejects(p, new RegExp(PEER_GONE));
	assert.deepEqual(closes, ["left", "right"]);
	assert.ok(left.closed && right.closed);
	await assert.rejects(left.request("hang"), new RegExp(PEER_GONE));
	left.emit("e");
	await new Promise((r) => setTimeout(r, 5));
	assert.equal(heard, 0);
	// A listener added after the close still runs, once.
	let late = 0;
	left.onClose(() => late++);
	await new Promise((r) => setTimeout(r, 1));
	assert.equal(late, 1);
});

// The real channel: a child process with an "ipc" stdio entry, as the Electron process starts the server.
const dir = mkdtempSync(join(tmpdir(), "lk-rpc-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const CHILD = join(dir, "child.mjs");
writeFileSync(CHILD, `import { Peer, processPort } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, "rpc.ts")).href)};
const peer = new Peer(processPort(process));
peer.handle("echo", (p) => p);
peer.handle("burst", (n) => { for (let i = 0; i < n; i++) peer.emit("n", i); return n; });
peer.handle("ask", async (p) => ["child", await peer.request("parent", p)]);
peer.handle("hang", () => new Promise(() => {}));
peer.onClose(() => process.exit(0));
peer.emit("ready");
`);

async function child(): Promise<{ proc: ChildProcess; peer: Peer; exited: Promise<number | null> }> {
	const proc = spawn(process.execPath, [CHILD], { stdio: ["ignore", "inherit", "inherit", "ipc"] });
	const exited = new Promise<number | null>((resolve) => proc.once("exit", (code) => resolve(code)));
	const peer = new Peer(processPort(proc));
	await new Promise<void>((resolve) => peer.on("ready", () => resolve()));
	return { proc, peer, exited };
}

test("rpc over a child's IPC channel: both directions, 256 KiB under 200 ms, 1,000 events in order under 1 s", async (t) => {
	const { proc, peer, exited } = await child();
	t.after(() => proc.kill("SIGKILL"));
	peer.handle("parent", (p) => `parent saw ${p}`);
	assert.deepEqual(await peer.request("ask", "hi"), ["child", "parent saw hi"]);
	await peer.request("echo", "warm up");

	const big = "x".repeat(256 * 1024);
	let start = performance.now();
	assert.equal(await peer.request("echo", big), big);
	const roundTrip = performance.now() - start;
	assert.ok(roundTrip < 200, `256 KiB round trip took ${roundTrip.toFixed(1)} ms`);

	const seen: number[] = [];
	const all = new Promise<void>((resolve) => peer.on("n", (n) => {
		seen.push(n as number);
		if (seen.length === 1000) resolve();
	}));
	start = performance.now();
	assert.equal(await peer.request("burst", 1000), 1000);
	await all;
	const burst = performance.now() - start;
	assert.ok(burst < 1000, `1,000 events took ${burst.toFixed(1)} ms`);
	assert.deepEqual(seen, Array.from({ length: 1000 }, (_, i) => i));

	// The parent closes the channel: the child's peer closes and it exits on its own.
	proc.disconnect();
	assert.equal(await exited, 0);
});

test("rpc over a child's IPC channel: the child dying rejects what's pending, and later sends don't throw", async (t) => {
	const { proc, peer, exited } = await child();
	t.after(() => proc.kill("SIGKILL"));
	const pending = peer.request("hang");
	let closed = false;
	peer.onClose(() => (closed = true));
	proc.kill("SIGKILL");
	await assert.rejects(pending, new RegExp(PEER_GONE));
	await exited;
	assert.ok(closed && peer.closed);
	await assert.rejects(peer.request("echo", 1), new RegExp(PEER_GONE));
	peer.emit("after");
	// The port itself, used directly after the close, does nothing either.
	processPort(proc).send({ t: "evt", event: "after", payload: null });
});
