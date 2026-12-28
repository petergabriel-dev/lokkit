import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Cli, SignInInput, SignInResult } from "./policy.ts";
import { CantSignIn, SignIns, type AgentSignIn, type SignInsOptions } from "./signins.ts";

const PAGE = "https://auth.example/authorize?code_challenge=secret&state=hush";
const tick = () => new Promise((resolve) => setImmediate(resolve));

/** Sign-ins with fake agents: `agent` overrides one's calls, and `left` counts the processes that haven't ended. */
function make(agent: Partial<AgentSignIn> = {}, options: Partial<SignInsOptions> = {}) {
	const seen = { started: [] as string[], left: 0, opened: [] as string[], changed: 0, told: [] as string[] };
	const make = (cli: Cli) => (input: SignInInput): AgentSignIn => {
		seen.started.push(`${cli} ${input.name}`);
		seen.left++;
		return { state: async () => "needed", start: async () => ({ address: PAGE, done: Promise.resolve() }), out: async () => {}, ...agent, end: async () => void seen.left-- };
	};
	const signIns = new SignIns({
		input: async (name) => (name === "local" ? null : { name, bin: "/x", cwd: "/", dataDir: "/data", env: {}, ...(name === "found" ? {} : { url: "https://mcp.example/mcp" }) }),
		installed: async () => true,
		on: (name) => name !== "off",
		agents: { claude: make("claude"), codex: make("codex") },
		open: async (address) => Boolean(seen.opened.push(address)),
		changed: (name, cli, state) => void (seen.changed++, seen.told.push(`${cli} ${name} ${state}`)),
		...options,
	});
	return { signIns, seen };
}
const NEVER = new Promise<void>(() => {});
const waits: Partial<AgentSignIn> = { start: async () => ({ address: PAGE, done: NEVER }) };

test("a sign-in opens its page once, lives until the CLI has it, and then counts as a change; its answer holds a state and no address", async () => {
	const done = Promise.withResolvers<void>();
	const { signIns, seen } = make({ start: async () => ({ address: PAGE, done: done.promise }) });
	const result = signIns.start(1, "notes", "claude");
	await tick();
	assert.deepEqual([seen.opened, seen.left, signIns.times("notes", "claude")], [[PAGE], 1, 0]);
	assert.deepEqual(await signIns.status("notes", "claude"), { ok: true, state: "waiting" });
	assert.deepEqual(await signIns.openAgain(1, "notes", "claude"), { ok: true, state: "waiting" });
	assert.equal(seen.opened.length, 2);
	done.resolve();
	assert.deepEqual(await result, { ok: true, state: "signedIn" });
	assert.deepEqual([seen.left, seen.changed, signIns.times("notes", "claude"), signIns.times("notes", "codex")], [0, 1, 1, 0]);
	assert.deepEqual(seen.told, ["claude notes signedIn"]);
	assert.deepEqual(await signIns.status("notes", "claude"), { ok: true, state: "signedIn" });
	assert.equal(seen.started.length, 1, "known now: no process asks again");
	assert.equal((await signIns.openAgain(1, "notes", "claude")).ok, false, "nothing waits");
});

test("one sign-in at a time for a server, whichever agent; another server has its own", async () => {
	const { signIns, seen } = make(waits);
	const first = signIns.start(1, "notes", "claude");
	const other = signIns.start(1, "maps", "claude");
	for (const cli of ["claude", "codex"] as const) assert.deepEqual(await signIns.start(1, "notes", cli), { ok: false, error: "A sign-in to notes is already waiting. Finish it or cancel it first." });
	assert.equal((await signIns.out("notes", "codex")).ok, false);
	await tick();
	assert.deepEqual(seen.started, ["claude notes", "claude maps"]);
	await signIns.closeAll();
	assert.deepEqual([await first, await other], [{ ok: true, state: "needed" }, { ok: true, state: "needed" }]);
});

test("Cancel, a closed window, 5 minutes and quit each end the sign-in and its process; only its own window can cancel it", async () => {
	const ends: Record<string, [(s: SignIns) => unknown, SignInResult]> = {
		cancel: [(s) => s.cancel(1, "notes", "claude"), { ok: true, state: "needed" }],
		window: [(s) => s.closeOwner(1), { ok: true, state: "needed" }],
		quit: [(s) => s.closeAll(), { ok: true, state: "needed" }],
		late: [() => {}, { ok: true, state: "unfinished", reason: "It took longer than 5 minutes." }],
	};
	for (const [how, [end, answer]] of Object.entries(ends)) {
		// Also while the CLI is still starting it, with no page yet.
		for (const agent of [waits, { start: () => new Promise<never>(() => {}) }]) {
			const { signIns, seen } = make(agent, how === "late" ? { limits: { waitMs: 20 } } : {});
			const result = signIns.start(1, "notes", "claude");
			await tick();
			void signIns.cancel(2, "notes", "claude");
			await signIns.closeOwner(2);
			assert.equal((await signIns.openAgain(2, "notes", "claude")).ok, false);
			assert.deepEqual(await signIns.status("notes", "claude"), { ok: true, state: "waiting" }, how);
			await end(signIns);
			assert.deepEqual(await result, answer, how);
			assert.deepEqual([seen.changed, signIns.times("notes", "claude")], [0, 0]);
			if (how !== "quit") await signIns.closeAll();
			assert.equal(seen.left, 0, how);
		}
	}
});

test("after quit nothing starts", async () => {
	const { signIns, seen } = make();
	await signIns.closeAll();
	assert.deepEqual([(await signIns.start(1, "notes", "claude")).ok, (await signIns.status("notes", "claude")).ok, (await signIns.out("notes", "claude")).ok, seen.started.length], [false, false, false, 0]);
});

test("a refused registration, another failure, a missing call and a browser that doesn't open each say what they are, and end the process", async () => {
	const fail = (error: Error): Partial<AgentSignIn> => ({ start: async () => { throw error; } });
	const refusal = "SDK auth failed: Dynamic Client Registration rejected (HTTP 403): { error : access_denied }";
	const cases: [Partial<AgentSignIn>, SignInResult][] = [
		[fail(new Error(refusal)), { ok: true, state: "refused" }],
		[fail(new Error("Registration failed: HTTP 503 Service Unavailable")), { ok: true, state: "unfinished", reason: "Registration failed: HTTP 503 Service Unavailable" }],
		[fail(new CantSignIn()), { ok: true, state: "cant" }],
		[{ start: async () => ({ address: PAGE, done: Promise.reject(new Error(`No answer from ${PAGE}\nTry  later`)) }) }, { ok: true, state: "unfinished", reason: "No answer from (an address) Try later" }],
		[fail(new Error("x".repeat(999))), { ok: true, state: "unfinished", reason: "x".repeat(300) }],
	];
	for (const [agent, answer] of cases) {
		const { signIns, seen } = make(agent);
		assert.deepEqual(await signIns.start(1, "notes", "claude"), answer);
		assert.deepEqual([seen.left, seen.changed], [0, 0]);
	}
	const closed = make({}, { open: async () => false });
	assert.deepEqual(await closed.signIns.start(1, "notes", "claude"), { ok: true, state: "unfinished", reason: "Your Mac couldn't open the sign-in page." });
	assert.equal(closed.seen.left, 0);
});

test("an address that is neither https nor on this Mac is never opened, and the answer doesn't show it", async () => {
	for (const address of ["http://auth.example/x", "file:///etc/hosts", "javascript:alert(1)", "https://user:pw@auth.example/", "not one", ""]) {
		const { signIns, seen } = make({ start: async () => ({ address, done: NEVER }) });
		assert.deepEqual(await signIns.start(1, "notes", "codex"), { ok: true, state: "unfinished", reason: "The server's sign-in page isn't at an https address, so Lokkit didn't open it." });
		assert.deepEqual([seen.opened, seen.left], [[], 0], address);
	}
});

test("status: a server that is off, or takes no sign-in, starts no process; one process per agent at a time; a failed check isn't kept", async () => {
	const { signIns, seen } = make({ state: async () => { throw new Error("someone@example.com"); } });
	assert.deepEqual(await signIns.status("off", "claude"), { ok: false, error: "Turn off on first." });
	assert.equal((await signIns.start(1, "off", "claude")).ok, false);
	assert.deepEqual([await signIns.status("local", "claude"), await signIns.start(1, "local", "claude")], [{ ok: true, state: "none" }, { ok: true, state: "none" }]);
	assert.equal(seen.started.length, 0);
	assert.deepEqual(await signIns.status("notes", "claude"), { ok: false, error: "Lokkit couldn't check notes in Claude Code." });
	await signIns.status("notes", "claude");
	assert.equal(seen.started.length, 2);

	let most = 0;
	const line = make({ state: async () => { most = Math.max(most, line.seen.left); await tick(); return "signedIn"; } });
	await Promise.all(["a", "b", "a", "c"].map((name) => line.signIns.status(name, "claude")));
	assert.deepEqual([most, line.seen.started], [1, ["claude a", "claude b", "claude c"]], "and the same question is asked once");
	line.signIns.forget("a");
	await line.signIns.status("a", "claude");
	assert.equal(line.seen.started.length, 4);
	line.signIns.heard("a", "claude", true);
	assert.deepEqual(await line.signIns.status("a", "claude"), { ok: true, state: "needed" });
	assert.deepEqual([line.signIns.needed("a", "claude"), line.signIns.needed("a", "codex"), line.signIns.needed("b", "claude")], [true, false, false]);
	// A session that reached it doesn't know whether a sign-in was needed: only "needed" is forgotten.
	line.signIns.heard("a", "claude", false);
	line.signIns.heard("b", "claude", false);
	assert.deepEqual([line.signIns.needed("a", "claude"), await line.signIns.status("b", "claude"), line.seen.started.length], [false, { ok: true, state: "signedIn" }, 4]);

	const slow = make({ state: () => new Promise<never>(() => {}) }, { limits: { checkMs: 20 } });
	assert.equal((await slow.signIns.status("notes", "codex")).ok, false);
	assert.equal(slow.seen.left, 0);
});

test("a sign-out counts as a change; one that fails says so; a server from the user's own settings has none here", async () => {
	const { signIns, seen } = make();
	assert.deepEqual(await signIns.out("off", "codex"), { ok: true, state: "needed" }, "also for one that is off");
	assert.deepEqual([seen.changed, signIns.times("off", "codex"), seen.left], [1, 1, 0]);
	assert.deepEqual(await signIns.out("found", "claude"), { ok: false, error: "found is in Claude Code's own settings, so sign out of it there." });
	const failing = make({ out: async () => { throw new Error("someone@example.com"); } });
	assert.deepEqual(await failing.signIns.out("notes", "codex"), { ok: false, error: "Lokkit couldn't sign Codex out of notes." });
	assert.deepEqual([failing.seen.changed, failing.seen.left], [0, 0]);
	assert.deepEqual(await make({ out: async () => { throw new CantSignIn(); } }).signIns.out("notes", "claude"), { ok: true, state: "cant" });
});

test("removing a server: a sign-in that waits ends, every agent on this Mac signs out, and those that couldn't are named", async () => {
	const { signIns, seen } = make(waits);
	const waiting = signIns.start(1, "notes", "claude");
	await tick();
	assert.deepEqual(await signIns.leave("notes"), []);
	assert.deepEqual([await waiting, seen.left, [...seen.started].sort()], [{ ok: true, state: "needed" }, 0, ["claude notes", "claude notes", "codex notes"]]);
	const failing = async (options: Partial<SignInsOptions>) => {
		const { signIns, seen } = make({ out: async () => { throw new Error("no"); } }, options);
		return [await signIns.leave("notes"), seen.left];
	};
	assert.deepEqual(await failing({}), [["claude", "codex"], 0]);
	assert.deepEqual(await failing({ installed: async (cli) => cli === "claude" }), [["claude"], 0], "one that isn't here holds no sign-in");
	assert.deepEqual(await make({ out: async () => { throw new CantSignIn(); } }).signIns.leave("notes"), ["claude", "codex"]);
});

test("a check still running when its server changed isn't kept", async () => {
	const first = Promise.withResolvers<"signedIn">();
	const states = [first.promise, Promise.resolve("needed" as const)];
	const { signIns } = make({ state: () => states.shift()! });
	const old = signIns.status("notes", "claude");
	await tick();
	signIns.forget("notes");
	const now = signIns.status("notes", "claude");
	first.resolve("signedIn");
	assert.deepEqual([await old, await now, await signIns.status("notes", "claude")].map((r) => r.ok && r.state), ["signedIn", "needed", "needed"]);
});

test("rule 1 and rule 6: no tool reaches a sign-in, and nothing here logs or stores one", () => {
	const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
	assert.doesNotMatch(source("./signins.ts"), /console\.|writeFile|appendFile|from "node:fs|Store\b/);
	for (const file of ["./tools.ts", "../../mcp/tools.ts", "./actions.ts"]) assert.doesNotMatch(source(file), /SignIns\b|signIns\.(start|openAgain|cancel)|signin:/, file);
	const api = source("./api.ts");
	const channel = api.slice(api.indexOf("new Channel<TokenSession>"), api.indexOf("ready = {"));
	assert.doesNotMatch(channel, /signIns/);
	assert.equal(api.match(/\.start\(owner, name, cli\)/g)?.length, 1, "started from the window's own request only");
});
