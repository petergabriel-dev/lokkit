// The user's snippets for the harness, in memory: window.store (name → text and revision) changes "outside Lokkit" with
// window.bump(name, text); window.confirmDelete answers the native dialog.
import type { SnippetsApi } from "../../../src/app/renderer/Settings.tsx";

const page = window as any;
let tick = 0;
const store = new Map<string, { text: string; revision: string }>();
page.store = store;
page.bump = (name: string, text: string) => store.set(name, { text, revision: `r${++tick}`.padEnd(32, "0") });
page.confirmDelete = true;
page.revealed = 0;
page.asked = [];
const fold = (name: string) => name.toLocaleLowerCase();
const taken = (name: string, except?: string) => [...store.keys()].some((n) => fold(n) === fold(name) && n !== except);
const api: SnippetsApi = {
	list: async () => ({ ok: true, folder: "~/Library/Application Support/Lokkit/snippets", snippets: [...store].map(([name, s]) => ({ name, revision: s.revision, size: s.text.length, start: s.text.replace(/\s+/g, " ") })), skipped: [{ file: "notes.md~", reason: "Its name has characters Lokkit doesn't use." }] }),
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
export const snippetsApi = Object.fromEntries(Object.entries(api).map(([name, call]) => [name, async (...args: unknown[]) => {
	if (page.storeDelay) await new Promise((resolve) => setTimeout(resolve, page.storeDelay));
	return (call as (...args: unknown[]) => unknown)(...args);
}])) as unknown as SnippetsApi;
