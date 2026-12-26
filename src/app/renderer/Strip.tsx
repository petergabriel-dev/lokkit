// The strip that replaces the title bar: the window buttons' space, a tab per project, and + (ProjectTabs.md).
// Names are plain text (invariant 10). Every action is main's: this only asks.
import type { KeyboardEvent, MouseEvent } from "react";
import type { TabsView, TabView } from "../preload/strip.ts";
import { Icon, IconButton } from "./Icon.tsx";

export interface StripProps {
	view: TabsView;
	onSelect(id: number): void;
	onClose(id: number): void;
	onAdd(): void;
	onMenu(id: number): void;
}

/** A tab's accessible name. */
export const tabName = (tab: TabView): string => tab.name;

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

function Tab({ tab, onSelect, onClose, onMenu }: { tab: TabView } & Omit<StripProps, "view" | "onAdd">) {
	const menu = (event: MouseEvent | KeyboardEvent) => {
		event.preventDefault();
		onMenu(tab.id);
	};
	return (
		<div className="tab" data-selected={tab.selected || undefined}>
			<button type="button" role="tab" className="tab-main" aria-selected={tab.selected} tabIndex={tab.selected ? 0 : -1}
				aria-label={tabName(tab)} title={tab.name} onClick={() => onSelect(tab.id)} onContextMenu={menu}
				onKeyDown={(event) => {
					if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) menu(event);
				}}>
				<span className="tab-mark" aria-hidden="true"><Icon name="folder" size="line" /></span>
				<span className="tab-name">{tab.name}</span>
			</button>
			<button type="button" className="tab-close" aria-label={`Close ${tab.name}`} tabIndex={tab.selected ? 0 : -1} onClick={() => onClose(tab.id)}>
				<Icon name="x" size="small" />
			</button>
		</div>
	);
}

export function Strip({ view, onSelect, onClose, onAdd, onMenu }: StripProps) {
	return (
		<div className="strip" data-full-screen={view.fullScreen || undefined}>
			<div className="strip-buttons" aria-hidden="true" />
			<div className="strip-tabs" role="tablist" aria-label="Projects" onKeyDown={moveFocus}>
				{view.tabs.map((tab) => <Tab key={tab.id} tab={tab} onSelect={onSelect} onClose={onClose} onMenu={onMenu} />)}
			</div>
			<IconButton icon="plus" name="Open another project" className="strip-add" onClick={onAdd} />
		</div>
	);
}
