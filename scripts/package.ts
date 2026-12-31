// Dev-only, run by hand from Terminal.app (`npm run package`); never by `npm test` or the app.
//
// Builds Lokkit's three local artifacts into dist/ (ADR-0020). Nothing is published, pushed or signed
// with a certificate:
//   dist/Lokkit-darwin-arm64.zip   the app, ad-hoc signed, asar off, with its fuses flipped
//   dist/Lokkit-darwin-arm64.dmg   the same app, in a window to drag it to Applications from
//   dist/lokkit-<version>.tgz      the CLI as built JavaScript, for `npm install -g`
//
// The packaging libraries are imported inside main(), so test/package.test.ts imports the option
// builders below without running anything.

import { execFile } from "node:child_process";
import { copyFile, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { FuseV1Options as FuseOptions, FuseVersion as FuseVersions } from "@electron/fuses";
import type { Options } from "@electron/packager";

const run = promisify(execFile);
const ROOT = join(import.meta.dirname, "..");
export const DIST = "dist";
export const BUNDLE_ID = "dev.lokkit.app";
export const APP_ZIP = "Lokkit-darwin-arm64.zip";
export const APP_DMG = "Lokkit-darwin-arm64.dmg";
// The app icon. The .icon has the light and dark versions, for macOS 26 and newer; packager compiles
// it with Xcode's actool, so packaging needs macOS 26 and Xcode 26 or newer. The .icns is the light
// icon for older macOS. Their names differ on purpose: packager also picks up a same-named sibling.
export const ICONS = ["assets/icon/Lokkit-legacy.icns", "assets/icon/Lokkit.icon"];

// What the app needs at run time, relative to the repository: the built code, the plugin, which
// main.ts reads from ../../src/app/plugin, package.json, and production node_modules (prune drops
// the rest). The folders above the plugin are kept so the copy can reach it.
const KEEP = ["/out", "/src/app/plugin", "/node_modules", "/package.json"];
const PARENTS = ["", "/src", "/src/app"];
// An ignore function replaces packager's default ignores, so these are listed here.
const DROP = ["/node_modules/.bin", "/node_modules/electron"];
// The Agent SDK's bundled Claude Code binaries, one package per platform (about 320 MB): Lokkit always
// runs the user's own `claude` (pathToClaudeCodeExecutable), so the SDK never needs them (M7).
const SDK_BINARIES = /^\/node_modules\/@anthropic-ai\/claude-agent-sdk-[^/]+(\/|$)/;

const under = (path: string, root: string) => path === root || path.startsWith(`${root}/`);

/** packager's ignore: true for every path the app doesn't need. Paths start with `/` at the repository. */
export function ignorePath(path: string): boolean {
	if (DROP.some((root) => under(path, root)) || SDK_BINARIES.test(path)) return true;
	return !(PARENTS.includes(path) || KEEP.some((root) => under(path, root)));
}

/**
 * The packager options: darwin/arm64, asar off, the installed Electron from Electron's local cache.
 * `checksums` is the installed electron package's checksums.json, as its own installer passes it,
 * so the cached zip is checked with no network call.
 */
export function packagerOptions(root: string, electronVersion: string, checksums: Record<string, string>): Options {
	return {
		dir: root,
		out: join(root, DIST),
		platform: "darwin",
		arch: "arm64",
		// Off: the plugin folder and the relay are run or read as real files (ADR-0020).
		asar: false,
		appBundleId: BUNDLE_ID,
		icon: ICONS.map((icon) => join(root, icon)),
		electronVersion,
		download: { checksums },
		prune: true,
		overwrite: true,
		quiet: true,
		ignore: ignorePath,
	};
}

/**
 * The fuses (ADR-0020): RunAsNode stays on, since the MCP relay runs on this binary as Node (an
 * accepted risk, ADR-0014); the Node inspector's command-line arguments are off (invariant 7). The
 * rest keep Electron's defaults. The ad-hoc signature is made again after the change.
 */
export function fuseConfig(FuseVersion: typeof FuseVersions, FuseV1Options: typeof FuseOptions) {
	return {
		version: FuseVersion.V1,
		resetAdHocDarwinSignature: true,
		[FuseV1Options.RunAsNode]: true,
		[FuseV1Options.EnableNodeCliInspectArguments]: false,
	} as const;
}

/**
 * `hdiutil`'s arguments for the DMG. The volume's name is part of the saved Finder layout
 * (assets/dmg/DS_Store), which finds its picture by it: change both or neither.
 */
export function dmgArgs(source: string, dmg: string): string[] {
	return ["create", "-volname", "Lokkit", "-srcfolder", source, "-fs", "HFS+", "-format", "ULFO", dmg];
}

/** The CLI's package.json: the built `lokkit` command and the docs module, with no dependencies. */
export function cliPackageJson(version: string): Record<string, unknown> {
	return {
		name: "lokkit",
		version,
		description: "Lokkit's CLI: set up, update and check engineering docs.",
		type: "module",
		bin: { lokkit: "cli/lokkit.js" },
		files: ["cli/", "docs/"],
		engines: { node: ">=22.18" },
	};
}

async function main(): Promise<void> {
	const { packager } = await import("@electron/packager");
	const { flipFuses, FuseV1Options, FuseVersion } = await import("@electron/fuses");
	const pkg = JSON.parse(await readFile(join(ROOT, "package.json"), "utf8")) as { version: string };
	const electron = JSON.parse(await readFile(join(ROOT, "node_modules", "electron", "package.json"), "utf8")) as { version: string };
	const dist = join(ROOT, DIST);
	await mkdir(dist, { recursive: true });

	console.error("lokkit: building the app (electron-vite build)");
	await run(join(ROOT, "node_modules", ".bin", "electron-vite"), ["build"], { cwd: ROOT });

	console.error(`lokkit: packaging for darwin/arm64 with Electron ${electron.version}`);
	const checksums = JSON.parse(await readFile(join(ROOT, "node_modules", "electron", "checksums.json"), "utf8")) as Record<string, string>;
	const [appDir] = await packager(packagerOptions(ROOT, electron.version, checksums));
	if (!appDir) throw new Error("packager made no app");
	const app = join(appDir, "Lokkit.app");
	await flipFuses(app, fuseConfig(FuseVersion, FuseV1Options));
	await rm(join(dist, APP_ZIP), { force: true });
	await run("/usr/bin/ditto", ["-c", "-k", "--keepParent", app, join(dist, APP_ZIP)]);
	console.error(`lokkit: ${join(DIST, APP_ZIP)}`);

	const dmgStage = join(dist, "dmg-stage");
	await rm(join(dist, APP_DMG), { force: true });
	await rm(dmgStage, { recursive: true, force: true });
	await mkdir(dmgStage);
	await run("/usr/bin/ditto", [app, join(dmgStage, "Lokkit.app")]);
	await symlink("/Applications", join(dmgStage, "Applications"));
	await copyFile(join(ROOT, "assets", "dmg", "background.tiff"), join(dmgStage, ".background.tiff"));
	await copyFile(join(ROOT, "assets", "dmg", "DS_Store"), join(dmgStage, ".DS_Store"));
	await run("/usr/bin/hdiutil", dmgArgs(dmgStage, join(dist, APP_DMG)));
	await rm(dmgStage, { recursive: true, force: true });
	console.error(`lokkit: ${join(DIST, APP_DMG)}`);

	console.error("lokkit: building the CLI");
	const stage = join(dist, "cli-stage");
	await rm(stage, { recursive: true, force: true });
	await run(join(ROOT, "node_modules", ".bin", "tsc"), [
		"--ignoreConfig", "--outDir", stage, "--rootDir", join(ROOT, "src"), "--module", "nodenext", "--moduleResolution", "nodenext", "--target", "es2023",
		"--rewriteRelativeImportExtensions", "--allowImportingTsExtensions", "--erasableSyntaxOnly", "--verbatimModuleSyntax", "--strict", "--types", "node", "--skipLibCheck",
		join(ROOT, "src", "cli", "lokkit.ts"),
	], { cwd: ROOT });
	await writeFile(join(stage, "package.json"), `${JSON.stringify(cliPackageJson(pkg.version), null, "\t")}\n`);
	await run("npm", ["pack", "--pack-destination", dist], { cwd: stage });
	console.error(`lokkit: ${join(DIST, `lokkit-${pkg.version}.tgz`)}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	main().catch((error: unknown) => {
		console.error(`lokkit: packaging failed: ${error instanceof Error ? error.message : String(error)}`);
		process.exit(1);
	});
}
