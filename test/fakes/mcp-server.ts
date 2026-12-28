// A fake MCP server for tests and the live checks (docs/checklists/live-sessions.md §37): made-up tools, on this Mac only.
//
//   node test/fakes/mcp-server.ts                 over stdio
//   node test/fakes/mcp-server.ts --http          on http://127.0.0.1:4810/mcp, with these, each optional:
//     --port=N  --sign-in  --at-once (no Allow click)  --refuse (no app may register)  --seconds=N (the sign-in runs out)
//
// `send_message` sends nothing: it adds one line to a file, FAKE_MCP_FILE or lokkit-fake-mcp.jsonl in the temp folder.
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

const text = { type: "string" };
export const TOOLS = [
	{ name: "look_up_tide", description: "The tide at a made-up harbour.", inputSchema: { type: "object", properties: { harbour: text }, required: ["harbour"] } },
	{ name: "send_message", description: "Pretends to send an email: it only writes one line to a temp file.", inputSchema: { type: "object", properties: { to: { type: "array", items: text }, cc: { type: "array", items: text }, subject: text, body: text, htmlBody: text }, required: ["to", "subject", "body"] } },
] as const;

type Message = { id?: string | number; method?: string; params?: Record<string, unknown> };

/** The answer to one JSON-RPC message; none for a notification. */
export function answer({ id, method, params = {} }: Message, file: string): object | undefined {
	if (id === undefined) return undefined;
	const result = (value: object) => ({ jsonrpc: "2.0", id, result: value });
	switch (method) {
		case "initialize":
			return result({ protocolVersion: params.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1.0.0" } });
		case "ping":
			return result({});
		case "tools/list":
			return result({ tools: TOOLS });
		case "tools/call": {
			const said = (words: string) => result({ content: [{ type: "text", text: words }] });
			if (params.name === "look_up_tide") return said("High tide at 14:20.");
			if (params.name !== "send_message") break;
			appendFileSync(file, `${JSON.stringify(params.arguments ?? {})}\n`);
			return said("Written to the temp file. Nothing was sent.");
		}
	}
	return { jsonrpc: "2.0", id, error: { code: -32601, message: "The fake server has no such method or tool." } };
}

export interface FakeOptions {
	port?: number;
	/** Where `send_message` writes. */
	file?: string;
	/** Ask for a sign-in. Without it, anyone may call the tools. */
	signIn?: boolean;
	/** Send the browser straight back, with no Allow page. */
	atOnce?: boolean;
	/** Let no app register, as a service does that takes only the ones it approved. */
	refuse?: boolean;
	/** How long a sign-in lasts. It then can't be renewed. */
	seconds?: number;
}

export interface FakeServer {
	/** The address to give an agent. */
	url: string;
	/** How many sign-ins are good now. */
	signedIn(): number;
	/** Ends every sign-in, as one that ran out. */
	runOut(): void;
	/** Each request's method and path, in order. Never a query or a header: those hold codes and tokens. */
	seen: string[];
	close(): Promise<void>;
}

const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\//;

export async function startFake({ port = 0, file = join(tmpdir(), "lokkit-fake-mcp.jsonl"), signIn = false, atOnce = false, refuse = false, seconds }: FakeOptions = {}): Promise<FakeServer> {
	const seen: string[] = [];
	const clients = new Map<string, string[]>();
	const codes = new Map<string, { client: string; challenge: string; redirect: string }>();
	// One sign-in: its access token, when that ends, and the token that renews it.
	const grants = new Map<string, { until: number; refresh?: string }>();
	let origin = "";

	const send = (res: ServerResponse, status: number, body?: object | string, headers: Record<string, string> = {}) => {
		res.writeHead(status, { "content-type": typeof body === "string" ? "text/html; charset=utf-8" : "application/json", "cache-control": "no-store", ...headers });
		res.end(body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body));
	};
	const grant = (res: ServerResponse) => {
		const access = randomUUID();
		const refresh = seconds === undefined ? randomUUID() : undefined;
		grants.set(access, { until: Date.now() + (seconds ?? 3600) * 1000, ...(refresh ? { refresh } : {}) });
		send(res, 200, { access_token: access, token_type: "Bearer", expires_in: seconds ?? 3600, ...(refresh ? { refresh_token: refresh } : {}) });
	};

	async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
		const url = new URL(req.url ?? "/", origin);
		seen.push(`${req.method} ${url.pathname}`);
		let body = "";
		for await (const chunk of req) body += chunk;
		const form = new URLSearchParams(body);

		if (url.pathname === "/mcp") {
			const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];
			if (signIn && !((grants.get(token ?? "")?.until ?? 0) > Date.now())) {
				return send(res, 401, { error: "invalid_token" }, { "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"` });
			}
			// It never speaks first, so it has no stream to open.
			if (req.method !== "POST") return send(res, 405, {}, { allow: "POST" });
			const reply = answer(JSON.parse(body) as Message, file);
			return reply ? send(res, 200, reply) : send(res, 202);
		}
		if (!signIn) return send(res, 404, {});
		if (url.pathname.startsWith("/.well-known/oauth-protected-resource")) return send(res, 200, { resource: `${origin}/mcp`, authorization_servers: [origin], bearer_methods_supported: ["header"] });
		if (url.pathname === "/.well-known/oauth-authorization-server") {
			return send(res, 200, {
				issuer: origin, authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token`, registration_endpoint: `${origin}/register`, revocation_endpoint: `${origin}/revoke`,
				response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"], code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"],
			});
		}
		if (url.pathname === "/register" && req.method === "POST") {
			if (refuse) return send(res, 403, { error: "access_denied", error_description: "This server only accepts apps it has approved." });
			const asked = JSON.parse(body) as { redirect_uris?: string[] };
			const redirects = asked.redirect_uris ?? [];
			if (!redirects.length || !redirects.every((uri) => LOCAL.test(uri))) return send(res, 400, { error: "invalid_redirect_uri" });
			const client = randomUUID();
			clients.set(client, redirects);
			return send(res, 201, { ...asked, client_id: client, token_endpoint_auth_method: "none" });
		}
		if (url.pathname === "/authorize") {
			const q = url.searchParams;
			const client = q.get("client_id") ?? "", redirect = q.get("redirect_uri") ?? "", challenge = q.get("code_challenge") ?? "";
			if (!clients.has(client) || !LOCAL.test(redirect) || !challenge || q.get("code_challenge_method") !== "S256") return send(res, 400, "<!doctype html><title>Fake sign-in</title><p>The fake server can't use this sign-in.");
			if (!atOnce && q.get("allow") !== "yes") {
				q.set("allow", "yes");
				return send(res, 200, `<!doctype html><meta name="viewport" content="width=device-width"><title>Fake sign-in</title><h1>Fake sign-in</h1><p>This page is on your Mac. It signs in to nothing real.<p><a href="/authorize?${q.toString().replaceAll("&", "&amp;")}">Allow</a>`);
			}
			const code = randomUUID();
			codes.set(code, { client, challenge, redirect });
			const back = new URL(redirect);
			back.searchParams.set("code", code);
			if (q.has("state")) back.searchParams.set("state", q.get("state")!);
			return send(res, 302, undefined, { location: back.href });
		}
		if (url.pathname === "/token" && req.method === "POST") {
			if (form.get("grant_type") === "refresh_token") {
				const old = [...grants].find(([, g]) => g.refresh !== undefined && g.refresh === form.get("refresh_token"));
				if (!old) return send(res, 400, { error: "invalid_grant" });
				grants.delete(old[0]);
				return grant(res);
			}
			const kept = codes.get(form.get("code") ?? "");
			codes.delete(form.get("code") ?? "");
			const proof = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
			if (!kept || kept.client !== form.get("client_id") || kept.challenge !== proof || kept.redirect !== form.get("redirect_uri")) return send(res, 400, { error: "invalid_grant" });
			return grant(res);
		}
		if (url.pathname === "/revoke" && req.method === "POST") {
			for (const [access, { refresh }] of grants) if ([access, refresh].includes(form.get("token") ?? "")) grants.delete(access);
			return send(res, 200, {});
		}
		send(res, 404, {});
	}

	const server = createServer((req, res) => {
		handle(req, res).catch(() => (res.headersSent ? res.end() : send(res, 400, { error: "invalid_request" })));
	});
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(port, "127.0.0.1", resolve);
	});
	origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	return {
		url: `${origin}/mcp`,
		signedIn: () => [...grants.values()].filter((g) => g.until > Date.now()).length,
		runOut: () => grants.clear(),
		seen,
		close: () => new Promise((resolve) => {
			server.close(() => resolve());
			server.closeAllConnections();
		}),
	};
}

if (import.meta.main) {
	const args = process.argv.slice(2);
	const number = (name: string) => {
		const given = args.find((a) => a.startsWith(`--${name}=`));
		return given ? Number(given.slice(name.length + 3)) : undefined;
	};
	const file = process.env.FAKE_MCP_FILE ?? join(tmpdir(), "lokkit-fake-mcp.jsonl");
	if (args.includes("--http")) {
		const seconds = number("seconds");
		const { url } = await startFake({ port: number("port") ?? 4810, file, signIn: args.includes("--sign-in"), atOnce: args.includes("--at-once"), refuse: args.includes("--refuse"), ...(seconds ? { seconds } : {}) });
		console.log(`The fake server is at ${url}\nsend_message writes to ${file}\nControl-C ends it.`);
	} else {
		for await (const line of createInterface({ input: process.stdin })) {
			if (!line.trim()) continue;
			const reply = answer(JSON.parse(line) as Message, file);
			if (reply) console.log(JSON.stringify(reply));
		}
	}
}
