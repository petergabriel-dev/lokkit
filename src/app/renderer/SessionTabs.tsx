import { useEffect, useRef, type KeyboardEvent } from "react";
import type { Cli, Mode } from "../main/policy.ts";
import { CLI_LABELS, MODE_LABELS, type SessionStatus } from "./SessionPanel.tsx";

export interface TabSession {
	/** The session's stable key; its panel is `panel-<id>` and its tab `tab-<id>`. */
	id: string;
	cli: Cli;
	mode: Mode;
	status: SessionStatus;
}

interface Props {
	sessions: TabSession[];
	activeId?: string;
	onSelect(id: string): void;
	onClose(id: string): void;
	onNew(): void;
}

const SUFFIX: Record<SessionStatus, string> = { starting: "starting…", running: "", switching: "", exited: "ended", error: "failed" };

/** Focuses the selected tab, or the "+" button when there are no tabs (F6). */
export function focusTabs(): void {
	(document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ?? document.querySelector<HTMLElement>(".tab-new"))?.focus();
}

// ARIA tabs with manual activation: Left/Right and Home/End move focus, Enter/Space select (the
// native button click). Close buttons are mouse targets; the keyboard path is Session → Close Session.
export function SessionTabs({ sessions, activeId, onSelect, onClose, onNew }: Props) {
	const list = useRef<HTMLDivElement>(null);

	// Keep the selected tab in view when it changes or when any label changes width (a status suffix).
	const labels = sessions.map((s) => `${s.id}:${s.mode}:${s.status}`).join();
	useEffect(() => {
		list.current?.querySelector(`#tab-${CSS.escape(activeId ?? "")}`)?.parentElement?.scrollIntoView({ block: "nearest", inline: "nearest" });
	}, [activeId, labels]);

	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		const tabs = Array.from(list.current?.querySelectorAll<HTMLElement>('[role="tab"]') ?? []);
		const index = tabs.indexOf(document.activeElement as HTMLElement);
		if (index === -1) return;
		const target = { ArrowRight: (index + 1) % tabs.length, ArrowLeft: (index - 1 + tabs.length) % tabs.length, Home: 0, End: tabs.length - 1 }[event.key];
		if (target === undefined) return;
		event.preventDefault();
		tabs[target]!.focus();
	};

	return (
		<div className="tabs">
			<div className="tablist" role="tablist" aria-label="Sessions" ref={list} onKeyDown={onKeyDown} hidden={sessions.length === 0}>
				{sessions.map((session) => {
					const selected = session.id === activeId;
					const label = `${CLI_LABELS[session.cli]} · ${MODE_LABELS[session.mode]}`;
					const suffix = SUFFIX[session.status];
					return (
						<div key={session.id} className="tab-item" role="presentation" data-mode={session.mode} data-selected={selected || undefined}>
							<button type="button" role="tab" id={`tab-${session.id}`} className="tab" aria-selected={selected}
								aria-controls={`panel-${session.id}`} tabIndex={selected ? 0 : -1} title={suffix ? `${label} · ${suffix}` : label}
								onFocus={(event) => event.currentTarget.parentElement?.scrollIntoView({ block: "nearest", inline: "nearest" })}
								onClick={() => onSelect(session.id)}>
								<span className="tab-label">
									{CLI_LABELS[session.cli]} · <span className="mode-word">{MODE_LABELS[session.mode]}</span>
									{suffix && <span className="tab-status"> · {suffix}</span>}
								</span>
							</button>
							<button type="button" className="tab-close" tabIndex={-1} aria-label={`Close ${label} session`}
								onClick={() => onClose(session.id)}>
								<span aria-hidden="true">×</span>
							</button>
						</div>
					);
				})}
			</div>
			<button type="button" className="tab-new" aria-label="New session" title="New session" onClick={onNew}>
				<span aria-hidden="true">+</span>
			</button>
		</div>
	);
}
