// Builds the card page with Vite in production mode, as electron-vite builds Lokkit's renderer.
import { build } from "vite";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL(".", import.meta.url));
await build({ root, base: "./", logLevel: "warn", mode: "production", build: { outDir: "dist", emptyOutDir: true } });
