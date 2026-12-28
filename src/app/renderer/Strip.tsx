// The strip that replaces the title bar: the window buttons' space, a tab per project, and + (ProjectTabs.md).
// Names are plain text (invariant 10). Every action is main's: this only asks.
import { useEffect, useState, type KeyboardEvent, type MouseEvent } from "react";
import type { TabsView, TabView } from "../preload/strip.ts";
import { Icon, IconButton } from "./Icon.tsx";
import { fitTabs, projectsSummary, type Summary } from "./stripFit.ts";

export interface StripProps {
	view: TabsView;
	/** The strip's width: the tabs that fit show, the rest are in the list. */
	width: number;
	/** The list of projects is open. */
	listOpen: boolean;
	onSelect(id: number): void;
	onClose(id: number): void;
	onAdd(): void;
	onMenu(id: number): void;
	onToggleList(): void;
	/** Opens Settings in the selected tab, or closes it. */
	onSettings(): void;
}

/** A state's words: in the pill, the title and the accessible name. */
const STATE_WORDS = { needs: "Needs you", finished: "Finished" } as const;

/** A tab's accessible name: its name, its state, then whether it is working ("tidepool, needs you, working"). */
export const tabName = (tab: TabView): string =>
	[tab.name, ...(tab.state ? [STATE_WORDS[tab.state].toLowerCase()] : []), ...(tab.mark === "ring" ? ["working"] : [])].join(", ");

/** Its title: the full name, with its state ("tidepool · Needs you"). */
const tabTitle = (tab: TabView): string => (tab.state ? `${tab.name} · ${STATE_WORDS[tab.state]}` : tab.name);

/** How long the live region keeps a message before it is cleared, so the next one is said too. */
const ANNOUNCE_MS = 1000;

/** ← → Home End move the focus between tabs; Return and Space select, as the button's own click. */
function moveFocus(event: KeyboardEvent<HTMLElement>): void {
	const tabs = [...event.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")];
	const at = tabs.indexOf(event.target as HTMLElement);
	if (at < 0) return;
	const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: tabs.length - 1 }[event.key];
	if (to === undefined) return;
	event.preventDefault();
	tabs[Math.max(0, Math.min(tabs.length - 1, to))]!.focus();
}

function Tab({ tab, settings, onSelect, onClose, onMenu }: { tab: TabView; settings: boolean } & Pick<StripProps, "onSelect" | "onClose" | "onMenu">) {
	const menu = (event: MouseEvent | KeyboardEvent) => {
		event.preventDefault();
		onMenu(tab.id);
	};
	return (
		// While Settings is open no tab is drawn selected; `aria-selected` stays.
		<div className="tab" data-selected={(tab.selected && !settings) || undefined} data-state={tab.state || undefined} data-back={tab.back || undefined}>
			<button type="button" role="tab" className="tab-main" aria-selected={tab.selected} tabIndex={tab.selected ? 0 : -1}
				aria-label={tabName(tab)} title={tabTitle(tab)} onClick={() => onSelect(tab.id)} onContextMenu={menu}
				onKeyDown={(event) => {
					if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) menu(event);
				}}>
				<span className="tab-mark" data-ring={tab.mark === "ring" || undefined} aria-hidden="true">
					<Icon name={tab.mark === "ring" ? "loader-circle" : "folder"} size="line" />
				</span>
				<span className="tab-name">{tab.name}</span>
				{tab.state && (
					// Wide, the pill; under 190 px, the slim mark (strip.css, @container).
					<span className="tab-state" data-state={tab.state} aria-hidden="true">
						<span className="tab-pill">{STATE_WORDS[tab.state]}</span>
						<span className="tab-slim">{tab.state === "needs" ? "!" : <Icon name="check" size="small" />}</span>
					</span>
				)}
			</button>
			<button type="button" className="tab-close" aria-label={`Close ${tab.name}`} tabIndex={tab.selected ? 0 : -1} onClick={() => onClose(tab.id)}>
				<Icon name="x" size="small" />
			</button>
		</div>
	);
}

/** Right-aligned: what is out of sight, in words, then the arrow; it opens the list of projects. */
function ProjectsButton({ summary, expanded, onToggle }: { summary: Summary; expanded: boolean; onToggle(): void }) {
	const words = projectsSummary(summary);
	return (
		<button type="button" className="button button-quiet strip-projects" aria-haspopup="dialog" aria-expanded={expanded} aria-label={words.name} onClick={onToggle}>
			{words.needs && <span className="strip-projects-needs">{words.needs}</span>}
			{words.words && <span>{words.words}</span>}
			<Icon name="chevron-down" size="line" />
		</button>
	);
}

export function Strip({ view, width, listOpen, onSelect, onClose, onAdd, onMenu, onToggleList, onSettings }: StripProps) {
	// Each announcement is said once by the polite live region, then cleared so the next is said too.
	const [said, setSaid] = useState(view.announce ?? "");
	useEffect(() => {
		if (!view.announce) return;
		setSaid(view.announce);
		const timer = window.setTimeout(() => setSaid(""), ANNOUNCE_MS);
		return () => window.clearTimeout(timer);
	}, [view]);
	const live = <div className="visually-hidden" aria-live="polite">{said}</div>;
	// Welcome and agents: only the window buttons' space.
	if (view.welcome) {
		return (
			<div className="strip" data-full-screen={view.fullScreen || undefined}>
				<div className="strip-buttons" aria-hidden="true" />
				{live}
			</div>
		);
	}
	// The tabs that fit, the selected one always; the rest, and the closed ones, are counted on the ProjectsButton.
	const fit = fitTabs({
		width, count: view.tabs.length, selected: view.tabs.findIndex((tab) => tab.selected), text: view.closed.needs + view.closed.working > 0, fullScreen: view.fullScreen,
	});
	const hidden = view.tabs.filter((_, i) => !fit.shown.includes(i));
	const summary = { needs: hidden.filter((tab) => tab.state === "needs").length + view.closed.needs, more: hidden.length, background: view.closed.working };
	return (
		<div className="strip" data-full-screen={view.fullScreen || undefined}>
			<div className="strip-buttons" aria-hidden="true" />
			<div className="strip-tabs" role="tablist" aria-label="Projects" onKeyDown={moveFocus}>
				{fit.shown.map((i) => view.tabs[i]!).map((tab) => <Tab key={tab.id} tab={tab} settings={view.settings} onSelect={onSelect} onClose={onClose} onMenu={onMenu} />)}
			</div>
			<IconButton icon="plus" name="Open another project" className="strip-add" onClick={onAdd} />
			<ProjectsButton summary={summary} expanded={listOpen} onToggle={onToggleList} />
			<IconButton icon="settings" name="Settings" shortcut="⌘," className="strip-settings" aria-pressed={view.settings} onClick={onSettings} />
			{live}
		</div>
	);
}
