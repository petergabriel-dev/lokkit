// The engineering-docs operations on a repository: init, update and check.
// Shared by the CLI and, later, the app's main process (ADR-0009).
// Writes go only to fixed paths under `cwd` (docs/engineering/**, AGENTS.md,
// CLAUDE.md); check never writes. No child processes or network here, and no
// commits: committing is the app's job (ADR-0005).

import { lstat, mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, sep } from "node:path";
import {
	CANONICAL_DOCS,
	DECISIONS_DIR,
	DECISIONS_INDEX,
	DOCS_DIR,
	MANIFEST_FILE,
	MANIFEST_KIND,
	MANIFEST_VERSION,
	SPOKE_FILES,
	SPOKE_MARKER_END,
	SPOKE_MARKER_START,
	initFiles,
	isAdrFile,
	mergePointerBlock,
	parseFrontmatter,
	renderDecisionIndex,
	validateAdr,
	type AdrEntry,
	type DocsManifest,
	type InitFile,
} from "./format.ts";

const MANIFEST_PATH = `${DOCS_DIR}/${MANIFEST_FILE}`;
const DECISIONS_PATH = `${DOCS_DIR}/${DECISIONS_DIR}`;
const INDEX_PATH = `${DECISIONS_PATH}/${DECISIONS_INDEX}`;

/** A check result or an update refusal. `path` is repository-relative. */
export interface Finding {
	path: string;
	message: string;
}

export interface CheckResult {
	errors: Finding[];
	warnings: Finding[];
}

export interface UpdateResult {
	/**
	 * The repository isn't initialized, and nothing was written; or a pointer file's markers
	 * can't be merged safely, and that file was left alone.
	 */
	errors: Finding[];
	written: string[];
	unchanged: string[];
}

export interface InitPlan {
	/** Files init would create, with their content. */
	create: InitFile[];
	/** Files that already exist and are left alone. */
	skip: string[];
	/** AGENTS.md / CLAUDE.md that would get a pointer block added or refreshed. */
	pointerBlocks: string[];
}

export interface InitResult {
	created: string[];
	skipped: string[];
	pointerBlocks: string[];
}

/** A write that failed. `path` is repository-relative; `code` is the fs error code, or EOUTSIDE. */
export class DocsWriteError extends Error {
	code: string;
	path: string;
	constructor(path: string, code: string) {
		super(`cannot write ${path} (${code})`);
		this.name = "DocsWriteError";
		this.code = code;
		this.path = path;
	}
}

// ── Init ──

/** What init would do. Reads only. */
export async function planInit(cwd: string): Promise<InitPlan> {
	const index: InitFile = { path: INDEX_PATH, content: renderDecisionIndex(await readAdrs(cwd)) };
	const plan: InitPlan = { create: [], skip: [], pointerBlocks: [] };
	for (const file of [...initFiles(), index]) {
		if (await exists(join(cwd, file.path))) plan.skip.push(file.path);
		else plan.create.push(file);
	}
	plan.pointerBlocks = await stalePointerBlocks(cwd);
	return plan;
}

/**
 * Carries out `plan`. A file in `plan.create` that exists by now is skipped,
 * never overwritten. Pointer blocks are merged into each file's current content.
 */
export async function applyInit(cwd: string, plan: InitPlan): Promise<InitResult> {
	const result: InitResult = { created: [], skipped: [...plan.skip], pointerBlocks: [] };
	for (const file of plan.create) {
		const target = join(cwd, file.path);
		await refuseOutside(cwd, file.path);
		await mkdir(dirname(target), { recursive: true });
		try {
			// "wx" fails if the path exists, dangling symlinks included: never overwrite.
			await writeFile(target, file.content, { flag: "wx" });
			result.created.push(file.path);
		} catch (error) {
			if (errorCode(error) !== "EEXIST") throw new DocsWriteError(file.path, errorCode(error));
			result.skipped.push(file.path);
		}
	}
	for (const spoke of plan.pointerBlocks) {
		if (await writePointerBlock(cwd, spoke)) result.pointerBlocks.push(spoke);
	}
	return result;
}

// ── Update ──

/** Rebuilds the decisions index and the pointer blocks, writing only files whose bytes change. */
export async function update(cwd: string): Promise<UpdateResult> {
	const loaded = await loadManifest(cwd);
	if ("error" in loaded) return { errors: [loaded.error], written: [], unchanged: [] };

	const result: UpdateResult = { errors: [], written: [], unchanged: [] };
	await writeIndex(cwd, result);
	for (const spoke of SPOKE_FILES) {
		const problem = pointerMarkerProblem(await readOrNull(join(cwd, spoke)));
		if (problem) result.errors.push({ path: spoke, message: `Left unchanged: ${problem}` });
		else if (await writePointerBlock(cwd, spoke)) result.written.push(spoke);
		else result.unchanged.push(spoke);
	}
	return result;
}

/**
 * Rebuilds the decisions index only: the one file that is wholly generated, so a merge that conflicts
 * in it alone can be resolved by rebuilding it (ADR-0009). Never touches AGENTS.md or CLAUDE.md.
 */
export async function rebuildIndex(cwd: string): Promise<UpdateResult> {
	const loaded = await loadManifest(cwd);
	if ("error" in loaded) return { errors: [loaded.error], written: [], unchanged: [] };
	const result: UpdateResult = { errors: [], written: [], unchanged: [] };
	await writeIndex(cwd, result);
	return result;
}

async function writeIndex(cwd: string, result: UpdateResult): Promise<void> {
	const index = renderDecisionIndex(await readAdrs(cwd));
	if ((await readOrNull(join(cwd, INDEX_PATH))) === index) {
		result.unchanged.push(INDEX_PATH);
		return;
	}
	await refuseOutside(cwd, INDEX_PATH);
	await mkdir(join(cwd, DECISIONS_PATH), { recursive: true });
	await writeAtomic(cwd, INDEX_PATH, index);
	result.written.push(INDEX_PATH);
}

// ── Check ──

/** Reports errors and warnings. Never writes. */
export async function check(cwd: string): Promise<CheckResult> {
	const loaded = await loadManifest(cwd);
	if ("error" in loaded) return { errors: [loaded.error], warnings: [] };

	const errors: Finding[] = [];
	const warnings: Finding[] = [];
	const adrs = await readAdrs(cwd);
	const firstFileById = new Map<string, string>();
	// By filename, so findings and the file blamed for a duplicate don't depend on readdir order.
	for (const adr of [...adrs].sort((a, b) => (a.filename < b.filename ? -1 : 1))) {
		const path = `${DECISIONS_PATH}/${adr.filename}`;
		const findings = validateAdr(adr.content);
		for (const message of findings.errors) errors.push({ path, message });
		for (const message of findings.warnings) warnings.push({ path, message });
		const id = parseFrontmatter(adr.content).id;
		if (!id) continue;
		const first = firstFileById.get(id);
		if (first) errors.push({ path, message: `Duplicate id ${id}: also used by ${first}` });
		else firstFileById.set(id, path);
	}

	const index = await readOrNull(join(cwd, INDEX_PATH));
	if (index === null) errors.push({ path: INDEX_PATH, message: "Missing; run lokkit docs update" });
	else if (index !== renderDecisionIndex(adrs)) errors.push({ path: INDEX_PATH, message: "Stale; run lokkit docs update" });

	for (const spoke of SPOKE_FILES) {
		const problem = pointerMarkerProblem(await readOrNull(join(cwd, spoke)));
		if (problem) errors.push({ path: spoke, message: problem });
	}
	for (const spoke of await stalePointerBlocks(cwd)) {
		errors.push({ path: spoke, message: "Pointer block missing or stale; run lokkit docs update" });
	}

	const canonical = new Set<string>([...CANONICAL_DOCS.map((doc) => `${DOCS_DIR}/${doc}`), ...loaded.manifest.canonicalDocs]);
	for (const doc of canonical) {
		if (!(await exists(join(cwd, doc)))) warnings.push({ path: doc, message: "Missing canonical doc" });
	}
	return { errors, warnings };
}

// ── Helpers ──

type LoadedManifest = { manifest: DocsManifest } | { error: Finding };

async function loadManifest(cwd: string): Promise<LoadedManifest> {
	if (!(await exists(join(cwd, DOCS_DIR)))) {
		return { error: { path: DOCS_DIR, message: "Not initialized; run lokkit docs init" } };
	}
	const raw = await readOrNull(join(cwd, MANIFEST_PATH));
	if (raw === null) return { error: { path: MANIFEST_PATH, message: "Missing; run lokkit docs init" } };
	let manifest: unknown;
	try {
		manifest = JSON.parse(raw);
	} catch {
		return { error: { path: MANIFEST_PATH, message: "Invalid JSON; fix it, or delete it and run lokkit docs init" } };
	}
	if (!isManifest(manifest)) {
		return {
			error: {
				path: MANIFEST_PATH,
				message: `Invalid manifest: expected version ${MANIFEST_VERSION}, kind "${MANIFEST_KIND}" and a canonicalDocs list of paths`,
			},
		};
	}
	return { manifest };
}

function isManifest(value: unknown): value is DocsManifest {
	if (typeof value !== "object" || value === null) return false;
	const manifest = value as Record<string, unknown>;
	return (
		manifest.version === MANIFEST_VERSION &&
		manifest.kind === MANIFEST_KIND &&
		Array.isArray(manifest.canonicalDocs) &&
		manifest.canonicalDocs.every((doc) => typeof doc === "string")
	);
}

/** ADR files in readdir order, as pi-docs reads them. */
async function readAdrs(cwd: string): Promise<AdrEntry[]> {
	const dir = join(cwd, DECISIONS_PATH);
	let names: string[];
	try {
		names = await readdir(dir);
	} catch (error) {
		if (errorCode(error) === "ENOENT") return [];
		throw error;
	}
	const entries: AdrEntry[] = [];
	for (const filename of names.filter(isAdrFile)) {
		entries.push({ filename, content: await readFile(join(dir, filename), "utf-8") });
	}
	return entries;
}

/**
 * Why the file's pointer markers can't be merged safely, or null. With a start marker and no end
 * after it, the merge appends a block; the next merge then replaces everything from the stray start
 * to the new end, the user's text included (review F9). The ported merge stays as pi-docs has it
 * (ADR-0010), so these files are refused instead.
 */
function pointerMarkerProblem(content: string | null): string | null {
	if (content === null) return null;
	if (content.split(SPOKE_MARKER_START).length > 2) {
		return "More than one pointer start marker; keep one pointer block, then run lokkit docs update";
	}
	const start = content.indexOf(SPOKE_MARKER_START);
	if (start !== -1 && content.indexOf(SPOKE_MARKER_END, start + SPOKE_MARKER_START.length) === -1) {
		return "Pointer start marker with no end marker after it; fix the markers by hand, then run lokkit docs update";
	}
	return null;
}

/** AGENTS.md / CLAUDE.md whose pointer block is missing or differs. Files with marker problems aren't listed. */
async function stalePointerBlocks(cwd: string): Promise<string[]> {
	const stale: string[] = [];
	for (const spoke of SPOKE_FILES) {
		const existing = await readOrNull(join(cwd, spoke));
		if (!pointerMarkerProblem(existing) && mergePointerBlock(existing) !== existing) stale.push(spoke);
	}
	return stale;
}

/**
 * Merges the pointer block into the file's current content. Returns whether it wrote. Never writes
 * a file with marker problems: check and update report those.
 */
async function writePointerBlock(cwd: string, spoke: string): Promise<boolean> {
	const existing = await readOrNull(join(cwd, spoke));
	if (pointerMarkerProblem(existing)) return false;
	const next = mergePointerBlock(existing);
	if (next === existing) return false;
	await writeAtomic(cwd, spoke, next);
	return true;
}

/**
 * Writes through a temp file in the same folder, then renames, so a failed write
 * never truncates the file. An existing symlink is written through (kept as a
 * link) if it resolves inside the repository; otherwise the write is refused,
 * and so is a file whose folder resolves outside it.
 */
async function writeAtomic(cwd: string, path: string, content: string): Promise<void> {
	await refuseOutside(cwd, path);
	let target = join(cwd, path);
	const linkStat = await lstat(target).catch(() => null);
	if (linkStat?.isSymbolicLink()) {
		const [root, resolved] = await Promise.all([realpath(cwd), realpath(target).catch(() => null)]);
		if (!resolved || !resolved.startsWith(root + sep)) throw new DocsWriteError(path, "EOUTSIDE");
		target = resolved;
	}
	const mode = (await stat(target).catch(() => null))?.mode;
	const temp = `${target}.lokkit-${process.pid}.tmp`;
	try {
		await writeFile(temp, content, { flag: "wx", mode: mode === undefined ? undefined : mode & 0o777 });
		await rename(temp, target);
	} catch (error) {
		await rm(temp, { force: true }).catch(() => {});
		throw new DocsWriteError(path, errorCode(error));
	}
}

/**
 * Refuses, with EOUTSIDE, a file whose folder isn't inside the repository's real path: one reached
 * through a symlinked folder that leads elsewhere. Call it before any mkdir or write. A Build's
 * worktree holds what an agent wrote, and Lokkit's own writes there run outside every sandbox
 * (invariant 3). For a folder that doesn't exist yet, the nearest existing one above it decides.
 */
async function refuseOutside(cwd: string, path: string): Promise<void> {
	const root = await realpath(cwd);
	for (let folder = dirname(join(cwd, path)); ; folder = dirname(folder)) {
		const resolved = await realpath(folder).catch(() => null);
		if (resolved === root || resolved?.startsWith(root + sep)) return;
		// Resolved elsewhere, a link that leads nowhere, or the top of the disk: not the repository's.
		if (resolved !== null || (await lstat(folder).catch(() => null)) || dirname(folder) === folder) throw new DocsWriteError(path, "EOUTSIDE");
	}
}

async function exists(path: string): Promise<boolean> {
	try {
		await stat(path);
		return true;
	} catch (error) {
		if (errorCode(error) === "ENOENT" || errorCode(error) === "ENOTDIR") return false;
		throw error;
	}
}

async function readOrNull(path: string): Promise<string | null> {
	try {
		return await readFile(path, "utf-8");
	} catch (error) {
		if (errorCode(error) === "ENOENT" || errorCode(error) === "ENOTDIR") return null;
		throw error;
	}
}

function errorCode(error: unknown): string {
	const code = (error as { code?: unknown } | null)?.code;
	return typeof code === "string" ? code : "UNKNOWN";
}
