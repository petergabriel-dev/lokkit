// Build only: `npm start` runs `electron-vite build`, then Electron on out/. Never `electron-vite
// dev`: its Vite server is a network listener (invariant 7).
// Main and preload keep package dependencies (electron, node-pty) external by default.
import { defineConfig } from "electron-vite";

export default defineConfig({
	main: {
		build: { lib: { entry: "src/app/main/main.ts" } },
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
