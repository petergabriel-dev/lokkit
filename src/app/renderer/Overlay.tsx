// The overlay page (`strip.html#overlay`): the list of projects and the note after closing a tab that is still at work
// (ProjectTabs.md, ProjectsList and ClosedNote). Names are plain text and agent labels come only from CLI_LABELS
// (invariant 10). Every action is main's: this only asks.
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { ClosedRow, OpenRow, OverlayView, RecentRow } from "../preload/strip.ts";
import { Icon } from "./Icon.tsx";
import { ago, CLI_LABELS, duration } from "./labels.ts";

export interface OverlayProps {
	view: OverlayView;
	/** For Recent's times. */
	now: Date;
	/** An open or closed tab, or an idle closed one under Recent. */
	onSelect(id: number): void;
	onStop(id: number): void;
	/** A saved project in no tab, by its key. */
	onOpenRecent(key: string): void;
	onOpenAnother(): void;
	onDismiss(): void;
	onNote(action: "stop" | "keep"): void;
}

/** Recent's rows: 3, or 1 in a window under 700 px tall; none with 6 open tabs or more. */
const RECENT_ROWS = 3;
const RECENT_ROWS_SHORT = 1;
const RECENT_UNDER_OPEN = 6;

/** Escape asks main to dismiss the list or the note. */
export function dismissKey(event: { key: string; preventDefault(): void }, dismiss: () => void): void {
	if (event.key !== "Escape") return;
	event.preventDefault();
	dismiss();
}

/** A click on the see-through page around the pane, never inside it, asks main to dismiss. */
export function outsideClick(event: { target: unknown; currentTarget: unknown }, dismiss: () => void): void {
	if (event.target === event.currentTarget) dismiss();
}

/** ↑ ↓ move the focus between the list's rows. */
function moveRow(event: KeyboardEvent<HTMLElement>): void {
	const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
	if (step === undefined) return;
	const rows = [...event.currentTarget.querySelectorAll<HTMLElement>(".overlay-row")];
	const at = rows.indexOf(event.target as HTMLElement);
	if (at < 0) return;
	event.preventDefault();
	rows[Math.max(0, Math.min(rows.length - 1, at + step))]!.focus();
}

const Mark = ({ ring }: { ring: boolean }) => (
	<span className="overlay-mark" data-ring={ring || undefined} aria-hidden="true"><Icon name={ring ? "loader-circle" : "folder"} size="line" /></span>
);

function Row({ onClick, current, children }: { onClick(): void; current?: boolean; children: ReactNode }) {
	return <button type="button" className="overlay-row" aria-current={current || undefined} onClick={onClick}>{children}</button>;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
	return (
		<section className="overlay-section">
			<h3>{title}</h3>
			<ul>{children}</ul>
		</section>
	);
}

const OPEN_WORDS = { needs: "Needs you", working: "Working", finished: "Finished" } as const;

/** Its agents, then how long it has been working: "Claude Code, Codex · 12 min". */
const closedLine = (row: ClosedRow): string =>
	[row.agents.map((cli) => CLI_LABELS[cli]).join(", "), row.workingMs === undefined ? "" : duration(row.workingMs)].filter(Boolean).join(" · ");

function ProjectsList({ list, short, now, onSelect, onStop, onOpenRecent, onOpenAnother }: { list: NonNullable<OverlayView["list"]>; short: boolean } & Omit<OverlayProps, "view" | "onDismiss" | "onNote">) {
	// A pressed Stop reads as pressed until main answers with the row gone.
	const [stopping, setStopping] = useState<readonly number[]>([]);
	const recent: RecentRow[] = list.open.length < RECENT_UNDER_OPEN ? list.recent.slice(0, short ? RECENT_ROWS_SHORT : RECENT_ROWS) : [];
	return (
		<div className="overlay-pane overlay-list" role="dialog" aria-label="Projects" onKeyDown={moveRow}>
			{list.closed.length > 0 && (
				<Section title="Closed, not finished">
					{list.closed.map((row) => (
						<li key={row.id}>
							<Row onClick={() => onSelect(row.id)}>
								<Mark ring={row.mark === "ring"} />
								<span className="overlay-name">
									<span className="overlay-cut">{row.name}</span>
									{!row.needs && <span className="overlay-line overlay-cut">{closedLine(row)}</span>}
								</span>
								{row.needs && <span className="overlay-word" data-state="needs">Needs you</span>}
							</Row>
							<button type="button" className="button" aria-label={`Stop agents in ${row.name}`} aria-disabled={stopping.includes(row.id) || undefined}
								onClick={() => {
									if (stopping.includes(row.id)) return;
									setStopping((ids) => [...ids, row.id]);
									onStop(row.id);
								}}>
								Stop
							</button>
						</li>
					))}
				</Section>
			)}
			{list.open.length > 0 && (
				<Section title="Open">
					{list.open.map((row: OpenRow) => (
						<li key={row.id}>
							<Row current={row.current} onClick={() => onSelect(row.id)}>
								<Mark ring={row.mark === "ring"} />
								<span className="overlay-name"><span className="overlay-cut">{row.name}</span></span>
								{row.state && <span className="overlay-word" data-state={row.state}>{OPEN_WORDS[row.state]}</span>}
								{row.current && <Icon name="check" size="line" />}
							</Row>
						</li>
					))}
				</Section>
			)}
			{recent.length > 0 && (
				<Section title="Recent">
					{recent.map((row) => (
						<li key={row.id ?? row.key}>
							<Row onClick={() => (row.id !== undefined ? onSelect(row.id) : row.key !== undefined && onOpenRecent(row.key))}>
								<Mark ring={false} />
								<span className="overlay-name"><span className="overlay-cut">{row.name}</span></span>
								{row.lastActiveAt && <span className="overlay-line">{ago(row.lastActiveAt, now)}</span>}
							</Row>
						</li>
					))}
				</Section>
			)}
			<div className="overlay-foot">
				<Row onClick={onOpenAnother}>
					<span className="overlay-mark" aria-hidden="true"><Icon name="plus" size="line" /></span>
					<span className="overlay-name">Open another project</span>
				</Row>
			</div>
		</div>
	);
}

function ClosedNote({ note, onNote }: { note: NonNullable<OverlayView["note"]>; onNote: OverlayProps["onNote"] }) {
	const id = useId();
	const needs = note.kind === "needs";
	return (
		<div className="overlay-pane overlay-note" role="dialog" aria-labelledby={id}>
			<p>
				<strong id={id}>{needs ? `${note.name} still needs you.` : `${note.name} is still working.`}</strong>{" "}
				{needs ? "It waits in the list of projects until you answer." : "Its tab comes back when the agent finishes or needs you."}
			</p>
			<div className="overlay-actions">
				<button type="button" className="button" onClick={() => onNote("stop")}>Stop agents</button>
				<button type="button" className="button button-quiet overlay-keep" onClick={() => onNote("keep")}>{needs ? "Keep waiting" : "Keep working"}</button>
			</div>
		</div>
	);
}

export function Overlay({ view, onDismiss, onNote, ...list }: OverlayProps) {
	const page = useRef<HTMLDivElement>(null);
	// The focus starts on Keep in the note, or on the list's first row.
	useEffect(() => page.current?.querySelector<HTMLElement>(".overlay-keep, .overlay-row")?.focus(), []);
	useEffect(() => {
		const key = (event: globalThis.KeyboardEvent) => dismissKey(event, onDismiss);
		document.addEventListener("keydown", key);
		return () => document.removeEventListener("keydown", key);
	}, [onDismiss]);
	return (
		<div className="overlay" ref={page} onClick={(event) => outsideClick(event, onDismiss)}>
			{view.note ? <ClosedNote note={view.note} onNote={onNote} /> : view.list ? <ProjectsList list={view.list} short={view.short} {...list} /> : null}
		</div>
	);
}
