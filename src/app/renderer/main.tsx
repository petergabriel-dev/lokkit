/// <reference types="vite/client" />
import "./tokens.css";
import "@xterm/xterm/css/xterm.css";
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
