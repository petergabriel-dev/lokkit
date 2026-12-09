// Electron main process. Loads the built renderer from disk: no dev server and no debugging port,
// so Lokkit opens no TCP or UDP listener (invariant 7). Every window's renderer is sandboxed, can't
// navigate or open windows, and gets no permissions (invariant 10).
import { app, BrowserWindow, session } from "electron";
import inspector from "node:inspector";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isAllowedNavigation, windowOptions } from "./policy.ts";

const PRELOAD = join(import.meta.dirname, "../preload/preload.cjs");
const INDEX = join(import.meta.dirname, "../renderer/index.html");
const INDEX_URL = pathToFileURL(INDEX).href;

function createWindow(): void {
	const win = new BrowserWindow(windowOptions(PRELOAD));
	win.once("ready-to-show", () => win.show());
	void win.loadFile(INDEX);
}

function start(): void {
	app.on("web-contents-created", (_event, contents) => {
		contents.on("will-navigate", (event) => {
			if (!isAllowedNavigation(event.url, INDEX_URL)) event.preventDefault();
		});
		contents.on("will-attach-webview", (event) => event.preventDefault());
		contents.setWindowOpenHandler(() => ({ action: "deny" }));
	});

	void app.whenReady().then(() => {
		session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
		session.defaultSession.setPermissionCheckHandler(() => false);
		createWindow();
		app.on("activate", () => {
			if (BrowserWindow.getAllWindows().length === 0) createWindow();
		});
	});

	app.on("window-all-closed", () => {
		if (process.platform !== "darwin") app.quit();
	});
}

// A debugging port is a network listener. Refuse to run if one was opened from the command line
// (--inspect*, --remote-debugging-port) rather than serve it.
if (inspector.url() !== undefined || app.commandLine.hasSwitch("remote-debugging-port")) {
	console.error("Lokkit won't run with a debugging port open: it opens no network listener.");
	app.exit(1);
} else {
	start();
}
