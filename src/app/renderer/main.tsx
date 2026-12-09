/// <reference types="vite/client" />
import "./tokens.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { LokkitApi } from "../preload/preload.ts";

declare global {
	interface Window {
		lokkit: LokkitApi;
	}
}

// Placeholder until the app shell lands (M2 task 5).
function App() {
	return (
		<main style={{ position: "fixed", inset: 0, padding: "var(--space-6)", background: "var(--color-bg)", color: "var(--color-text)", fontFamily: "var(--font-ui)", fontSize: "var(--text-sm)" }}>
			<h1 style={{ fontSize: "var(--text-lg)", margin: 0 }}>Lokkit</h1>
			<p style={{ color: "var(--color-text-muted)" }}>Scaffold: the app shell arrives in a later task.</p>
		</main>
	);
}

createRoot(document.getElementById("root")!).render(
	<StrictMode>
		<App />
	</StrictMode>,
);
