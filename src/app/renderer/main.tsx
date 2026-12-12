/// <reference types="vite/client" />
import "./tokens.css";
import "@xterm/xterm/css/xterm.css";
import "./app.css";
// ponytail: plan B's prototype picker and directions, removed in task 11.
import "./prototype/directions.css";
import "./prototype/picker.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { LokkitApi } from "../preload/preload.ts";
import { App } from "./App.tsx";
import { Picker } from "./prototype/Picker.tsx";

declare global {
	interface Window {
		lokkit: LokkitApi;
	}
}

createRoot(document.getElementById("root")!).render(
	<StrictMode>
		<App />
		<Picker />
	</StrictMode>,
);
