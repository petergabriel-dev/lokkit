/// <reference types="vite/client" />
// The window's own page: the strip, and the field behind every project (ProjectTabs.md).
import "./strip.css";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { StripApi, TabsView } from "../preload/strip.ts";
import { Strip } from "./Strip.tsx";

declare global {
	interface Window {
		strip: StripApi;
	}
}

function StripPage() {
	const [view, setView] = useState<TabsView>();
	useEffect(() => window.strip.onTabs<TabsView>(setView), []);
	if (!view) return null;
	return <Strip view={view} onSelect={window.strip.select} onClose={window.strip.close} onAdd={window.strip.add} onMenu={window.strip.showTabMenu} />;
}

createRoot(document.getElementById("root")!).render(
	<StrictMode>
		<StripPage />
	</StrictMode>,
);
