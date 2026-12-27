/// <reference types="vite/client" />
// The window's own page: the strip, and the field behind every project (ProjectTabs.md). As `strip.html#overlay`, the
// see-through view over the project that draws the list of projects or the note.
import "./strip.css";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { OverlayView, StripApi, TabsView } from "../preload/strip.ts";
import { Overlay } from "./Overlay.tsx";
import { Strip } from "./Strip.tsx";

declare global {
	interface Window {
		strip: StripApi;
	}
}

function StripPage() {
	const [view, setView] = useState<TabsView>();
	// The strip fits its tabs to the window's width, again on each resize.
	const [width, setWidth] = useState(window.innerWidth);
	useEffect(() => window.strip.onTabs<TabsView>(setView), []);
	useEffect(() => {
		const resized = () => setWidth(window.innerWidth);
		window.addEventListener("resize", resized);
		return () => window.removeEventListener("resize", resized);
	}, []);
	if (!view) return null;
	// ponytail: the list's open state arrives with the overlay (plan task 13); until then the button reads closed.
	return (
		<Strip view={view} width={width} listOpen={false} onSelect={window.strip.select} onClose={window.strip.close} onAdd={window.strip.add}
			onMenu={window.strip.showTabMenu} onToggleList={window.strip.toggleList} />
	);
}

function OverlayPage() {
	const [view, setView] = useState<OverlayView>();
	useEffect(() => window.strip.onTabs<OverlayView>(setView), []);
	if (!view) return null;
	return (
		<Overlay view={view} now={new Date()} onSelect={window.strip.select} onStop={window.strip.stop} onOpenRecent={window.strip.openRecent}
			onOpenAnother={window.strip.openAnother} onDismiss={window.strip.dismiss} onNote={window.strip.noteAction} />
	);
}

// Set before the first paint: the overlay page draws no field (strip.css), so the project shows through.
const overlay = location.hash === "#overlay";
if (overlay) document.documentElement.dataset.page = "overlay";

createRoot(document.getElementById("root")!).render(
	<StrictMode>
		{overlay ? <OverlayPage /> : <StripPage />}
	</StrictMode>,
);
