// Build only: `npm start` runs `electron-vite build`, then Electron on out/. Never `electron-vite
// dev`: its Vite server is a network listener (invariant 7).
// Main and preload keep package dependencies (electron, the Agent SDK) external by default.
import { defineConfig } from "electron-vite";

export default defineConfig({
	main: {
		// Two entries: the app, and the MCP relay each session's CLI starts on Electron's Node
		// (ELECTRON_RUN_AS_NODE=1). The relay imports nothing from src/app/.
		build: { lib: { entry: { main: "src/app/main/main.ts", mcp: "src/mcp/server.ts" } } },
	},
	preload: {
		// A sandboxed preload can't be an ES module.
		build: { lib: { entry: "src/app/preload/preload.ts", formats: ["cjs"], fileName: () => "preload.cjs" } },
	},
	renderer: {
		root: "src/app/renderer",
		build: { rolldownOptions: { input: "src/app/renderer/index.html" } },
	},
});
