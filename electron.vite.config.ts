// Build only: `npm start` runs `electron-vite build`, then Electron on out/. Never `electron-vite
// dev`: its Vite server is a network listener (invariant 7).
// Main and preload keep package dependencies (electron, the Agent SDK) external by default.
import { defineConfig } from "electron-vite";

export default defineConfig({
	main: {
		// Three entries, the last two run on Electron's Node (ELECTRON_RUN_AS_NODE=1): the app's Electron
		// process; the MCP relay each session's CLI starts, which imports nothing from src/app/; and the
		// server process the Electron process starts (M8a), which imports no Electron.
		build: { lib: { entry: { main: "src/app/main/main.ts", mcp: "src/mcp/server.ts", server: "src/app/main/server.ts" } } },
	},
	preload: {
		// A sandboxed preload can't be an ES module. Two, named: preload.cjs for project pages, strip.cjs for the strip and the overlay.
		build: { lib: { entry: { preload: "src/app/preload/preload.ts", strip: "src/app/preload/strip.ts" }, formats: ["cjs"], fileName: (_format, name) => `${name}.cjs` } },
	},
	renderer: {
		root: "src/app/renderer",
		// Two pages: a project's (index.html), and the window's own strip and its overlay (strip.html).
		build: { rolldownOptions: { input: { index: "src/app/renderer/index.html", strip: "src/app/renderer/strip.html" } } },
	},
});
