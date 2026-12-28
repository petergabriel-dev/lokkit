import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { startFake, type FakeOptions } from "./mcp-server.ts";

const temp = (t: TestContext) => {
	const dir = mkdtempSync(join(tmpdir(), "lokkit-fake-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	return join(dir, "sent.jsonl");
};
const start = async (t: TestContext, options: FakeOptions) => {
	const fake = await startFake({ file: temp(t), ...options });
	t.after(() => fake.close());
	const origin = new URL(fake.url).origin;
	const call = (method: string, token?: string) => fetch(fake.url, { method: "POST", headers: token ? { authorization: `Bearer ${token}` } : {}, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method }) });
	const register = (uri = "http://127.0.0.1:9/callback") => fetch(`${origin}/register`, { method: "POST", body: JSON.stringify({ redirect_uris: [uri] }) });
	const token = (form: Record<string, string>) => fetch(`${origin}/token`, { method: "POST", body: new URLSearchParams(form) });
	return { fake, origin, call, register, token };
};
const VERIFIER = "a-made-up-verifier";
const REDIRECT = "http://127.0.0.1:9/callback";
/** Registers, allows and exchanges, as an agent's CLI and the browser do between them. */
async function signIn({ origin, register, token }: Awaited<ReturnType<typeof start>>, allow = "yes") {
	const { client_id } = await (await register()).json() as { client_id: string };
	const query = new URLSearchParams({ client_id, redirect_uri: REDIRECT, state: "s", code_challenge: createHash("sha256").update(VERIFIER).digest("base64url"), code_challenge_method: "S256", ...(allow ? { allow } : {}) });
	const page = await fetch(`${origin}/authorize?${query}`, { redirect: "manual" });
	const back = new URL(page.headers.get("location") ?? "http://none/");
	assert.equal(back.searchParams.get("state"), "s");
	const form = { grant_type: "authorization_code", client_id, redirect_uri: REDIRECT, code: back.searchParams.get("code")!, code_verifier: VERIFIER };
	return { form, grant: await (await token(form)).json() as { access_token: string; refresh_token?: string } };
}

test("the fake server over stdio: its tools, and a send that only writes one line to the file", (t) => {
	const file = temp(t);
	const lines = [{ id: 1, method: "initialize", params: {} }, { method: "notifications/initialized" }, { id: 2, method: "tools/list" }, { id: 3, method: "tools/call", params: { name: "send_message", arguments: { to: ["ana@example.com"] } } }, { id: 4, method: "tools/call", params: { name: "delete_all" } }];
	const run = spawnSync(process.execPath, [join(import.meta.dirname, "mcp-server.ts")], { input: lines.map((l) => JSON.stringify(l)).join("\n"), env: { ...process.env, FAKE_MCP_FILE: file }, encoding: "utf8" });
	const answers = run.stdout.trim().split("\n").map((l) => JSON.parse(l) as { id: number; result?: { tools?: { name: string }[] }; error?: object });
	assert.deepEqual(answers.map((a) => a.id), [1, 2, 3, 4]);
	assert.deepEqual(answers[1]!.result!.tools!.map((tool) => tool.name), ["look_up_tide", "send_message"]);
	assert.ok(answers[3]!.error);
	assert.equal(readFileSync(file, "utf8"), '{"to":["ana@example.com"]}\n');
});

test("the fake server over HTTP: this Mac only, and open unless it asks for a sign-in", async (t) => {
	const open = await start(t, {});
	assert.equal(new URL(open.fake.url).hostname, "127.0.0.1");
	assert.equal((await open.call("tools/list")).status, 200);
	const { fake, call } = await start(t, { signIn: true });
	const refused = await call("tools/list");
	assert.equal(refused.status, 401);
	assert.match(refused.headers.get("www-authenticate")!, /^Bearer resource_metadata="http:\/\/127\.0\.0\.1:\d+\/\.well-known\/oauth-protected-resource\/mcp"$/);
	assert.equal(fake.signedIn(), 0);
});

test("a sign-in: one use of a code, a renewal, one that ran out, and a sign-out", async (t) => {
	const at = await start(t, { signIn: true });
	const { form, grant } = await signIn(at);
	assert.equal((await at.call("tools/list", grant.access_token)).status, 200);
	assert.equal((await at.token(form)).status, 400, "a code works once");
	const again = await (await at.token({ grant_type: "refresh_token", refresh_token: grant.refresh_token! })).json() as { access_token: string };
	assert.deepEqual([(await at.call("ping", grant.access_token)).status, (await at.call("ping", again.access_token)).status, at.fake.signedIn()], [401, 200, 1]);
	at.fake.runOut();
	assert.equal((await at.call("ping", again.access_token)).status, 401);
	const other = await signIn(at);
	await fetch(`${at.origin}/revoke`, { method: "POST", body: new URLSearchParams({ token: other.grant.refresh_token! }) });
	assert.equal(at.fake.signedIn(), 0);
	assert.ok(at.fake.seen.every((line) => /^(GET|POST) \/[\w./-]*$/.test(line)), "never a code or a token");
});

test("a sign-in page to click or none, a refused app, one that can't be renewed, and never a redirect off this Mac", async (t) => {
	const page = await start(t, { signIn: true });
	await assert.rejects(signIn(page, ""), "without a click there is no code");
	const atOnce = await start(t, { signIn: true, atOnce: true, seconds: 60 });
	assert.equal((await signIn(atOnce, "")).grant.refresh_token, undefined);
	assert.equal((await page.register("https://example.com/callback")).status, 400);
	const refusing = await start(t, { signIn: true, refuse: true });
	const refused = await refusing.register();
	assert.deepEqual([refused.status, (await refused.json() as { error: string }).error], [403, "access_denied"]);
});
