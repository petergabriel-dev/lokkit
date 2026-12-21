// M11b T2: the skills an agent can be asked to use, for the Composer's / list. Read only: each
// root's direct `<name>/SKILL.md` front matter, never a body for the window, never anything run. The
// window gets labels and an opaque id per copy; the file behind an id stays here (Section 1, M11b).
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import type { Cli, Skill } from "./policy.ts";

export type SkillSource = "lokkit" | "personal" | "project";

/** One copy of a skill as the window sees it: no path it could send back, no body. */
export interface SkillHit {
	/** Opaque: the server finds the file again from it, for this agent and folder only. */
	id: string;
	name: string;
	description: string;
	source: SkillSource;
	/** Where this copy is, for telling copies apart: "Lokkit", "~/.claude/skills/review", ".agents/skills/review". */
	location: string;
}

/** A copy as the server keeps it: the hit and the real path of its SKILL.md. */
export interface FoundSkill extends SkillHit {
	file: string;
}

export const SKILL_LIMITS = { bytes: 256 * 1024, perRoot: 200, name: 64, description: 200, location: 160 } as const;

/** A skill's name or folder: no separator, no leading dot, no control character, at most 64 characters. */
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export interface SkillWhere {
	cli: Cli;
	/** The checkout or the Build's worktree, validated by the caller. */
	folder: string;
	/** The server's environment: HOME, CLAUDE_CONFIG_DIR, CODEX_HOME. */
	env: Readonly<Record<string, string | undefined>>;
	/** Lokkit's app data folder, real path: nothing in it is ever a skill. */
	dataDir: string;
	pluginDir: string;
	/** Lokkit's own skills, as readSkills read them. */
	bundled: readonly Skill[];
}

interface Root {
	source: Exclude<SkillSource, "lokkit">;
	dir: string;
	/** How the root reads in a location. */
	shown: string;
}

const absolute = (value: string | undefined): string | undefined => (value && isAbsolute(value) ? value : undefined);

/** Whether `path` is `dir` or inside it. Both real paths. */
export function inside(path: string, dir: string): boolean {
	const rel = relative(dir, path);
	return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel) && rel.split(sep)[0] !== "..");
}

/** Where each agent looks for skills: its configured home and the project's own folders (the M11b plan, T2). */
export function skillRoots(cli: Cli, folder: string, env: SkillWhere["env"]): Root[] {
	const home = absolute(env.HOME);
	const tilde = (dir: string) => (home && inside(dir, home) ? `~${dir.slice(home.length)}` : dir);
	const personal = (dir: string | undefined): Root[] => (dir ? [{ source: "personal", dir, shown: tilde(dir) }] : []);
	const project = (...parts: string[]): Root => ({ source: "project", dir: join(folder, ...parts), shown: parts.join("/") });
	if (cli === "claude") {
		const config = absolute(env.CLAUDE_CONFIG_DIR) ?? (home && join(home, ".claude"));
		return [...personal(config && join(config, "skills")), project(".claude", "skills")];
	}
	const codex = absolute(env.CODEX_HOME) ?? (home && join(home, ".codex"));
	return [...personal(codex && join(codex, "skills")), ...personal(home && join(home, ".agents", "skills")), project(".codex", "skills"), project(".agents", "skills")];
}

const cut = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);
const cutStart = (text: string, max: number) => (text.length <= max ? text : `…${text.slice(text.length - max + 1)}`);

/** An opaque id for one copy: its source and its real file, hashed. The same copy always gets the same id. */
export function skillId(source: SkillSource, file: string): string {
	return `sk-${createHash("sha256").update(`${source}\0${file}`).digest("hex").slice(0, 24)}`;
}

/**
 * A SKILL.md's name and description from its front matter, or null when it has none, its name is
 * unsafe, or it isn't well-formed text. One-line values, or a `|`/`>` value's indented lines.
 */
export function skillFront(text: string): { name: string; description: string } | null {
	if (!text.isWellFormed()) return null;
	const front = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
	if (!front) return null;
	const fields = new Map<string, string>();
	let key: string | undefined;
	for (const line of front[1]!.split(/\r?\n/)) {
		const m = /^([A-Za-z][A-Za-z0-9_-]*):(.*)$/.exec(line);
		if (m) {
			key = m[1]!;
			const value = m[2]!.trim();
			fields.set(key, value === "|" || value === ">" || value === "|-" || value === ">-" ? "" : value.replace(/^(["'])(.*)\1$/, "$2"));
		} else if (key && /^\s/.test(line)) {
			fields.set(key, `${fields.get(key)} ${line.trim()}`.trim());
		} else {
			key = undefined;
		}
	}
	const name = fields.get("name");
	if (!name || !SAFE_NAME.test(name)) return null;
	const description = (fields.get("description") ?? "").replace(/[\p{Cc}\s]+/gu, " ").trim();
	return { name, description: cut(description, SKILL_LIMITS.description) };
}

/**
 * Reads one SKILL.md: a regular file of at most 256 KiB, opened without following a last link.
 * Its bytes, or null.
 */
export async function readSkillFile(file: string): Promise<Buffer | null> {
	let handle;
	try {
		handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
		const stat = await handle.stat();
		if (!stat.isFile() || stat.size > SKILL_LIMITS.bytes) return null;
		const bytes = await handle.readFile();
		return bytes.byteLength > SKILL_LIMITS.bytes ? null : bytes;
	} catch {
		return null;
	} finally {
		await handle?.close();
	}
}

/**
 * The real path of `<dir>/<folder>/SKILL.md` if it may be read as this source: never in Lokkit's
 * app data; a project copy only inside the project; a personal copy anywhere else but the project,
 * so a link into the project is never trusted as the user's own.
 */
async function resolveSkill(root: Root, folder: string, project: string, dataDir: string): Promise<string | null> {
	try {
		const file = await realpath(join(root.dir, folder, "SKILL.md"));
		if (inside(file, dataDir)) return null;
		if (root.source === "project" ? !inside(file, project) : inside(file, project)) return null;
		return file;
	} catch {
		return null;
	}
}

/** One root's skills, sorted by folder, at most 200. A missing root has none. */
async function rootSkills(root: Root, project: string, dataDir: string): Promise<FoundSkill[]> {
	let folders: string[];
	try {
		const stat = await lstat(root.dir);
		// A project's skills folder that is itself a link is followed only to check where it leads (resolveSkill).
		if (!stat.isDirectory() && !stat.isSymbolicLink()) return [];
		folders = (await readdir(root.dir)).filter((name) => SAFE_NAME.test(name)).sort().slice(0, SKILL_LIMITS.perRoot);
	} catch {
		return [];
	}
	const found = await Promise.all(folders.map(async (folder): Promise<FoundSkill | null> => {
		const file = await resolveSkill(root, folder, project, dataDir);
		if (!file) return null;
		const bytes = await readSkillFile(file);
		const front = bytes && skillFront(bytes.toString("utf8"));
		if (!front) return null;
		const location = cutStart(`${root.shown}/${folder}`, SKILL_LIMITS.location);
		return { id: skillId(root.source, file), name: front.name, description: front.description, source: root.source, location, file };
	}));
	return found.filter((s): s is FoundSkill => s !== null);
}

/**
 * Every copy of every skill this agent can be asked to use in this folder: Lokkit's own, then the
 * user's, then the project's. A copy reached twice (a link to the same file) is listed once.
 * Reads only; never runs anything.
 */
export async function findSkills(where: SkillWhere): Promise<FoundSkill[]> {
	let project: string;
	try {
		project = await realpath(where.folder);
	} catch {
		return [];
	}
	const lokkit = where.bundled.map((skill): FoundSkill => {
		const file = join(where.pluginDir, "skills", skill.name, "SKILL.md");
		return { id: skillId("lokkit", file), name: skill.name, description: cut(skill.description, SKILL_LIMITS.description), source: "lokkit", location: "Lokkit", file };
	});
	const roots = await Promise.all(skillRoots(where.cli, project, where.env).map((root) => rootSkills(root, project, where.dataDir)));
	const seen = new Set<string>();
	return [...lokkit, ...roots.flat()].filter((skill) => !seen.has(skill.file) && Boolean(seen.add(skill.file)));
}

/** What the window gets: the hit without its file. */
export function skillHit({ id, name, description, source, location }: FoundSkill): SkillHit {
	return { id, name, description, source, location };
}
