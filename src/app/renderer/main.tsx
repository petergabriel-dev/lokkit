/// <reference types="vite/client" />
// First: zod's eval test must be off before any module builds a schema (CSP, probe O3).
import "./jitless.ts";
import "./tokens.css";
import "./app.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { LokkitApi } from "../preload/preload.ts";
import { App } from "./App.tsx";

declare global {
	interface Window {
		lokkit: LokkitApi;
	}
}

createRoot(document.getElementById("root")!).render(
	<StrictMode>
		<App />
	</StrictMode>,
);
