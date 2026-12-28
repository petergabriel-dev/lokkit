import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { SettingsSection } from "../main/policy.ts";
import type { RecentProject } from "../main/store.ts";
import { AgentList, type AgentListProps } from "./Agents.tsx";
import { IconButton } from "./Icon.tsx";
import { CLIS } from "./labels.ts";

/** The sections there are, in order (Settings.md). `project`: it shows one project's settings, so it needs a saved one (D14). */
const SECTIONS: readonly { id: SettingsSection; label: string; project?: boolean }[] = [
	{ id: "agents", label: "Agents" },
];

/** The section used last, for the next time Settings opens in any tab. */
const LAST = "lokkit.settings.section";
export const rememberSection = (section: SettingsSection) => localStorage.setItem(LAST, section);
export const lastSection = (): SettingsSection => SECTIONS.find((s) => s.id === localStorage.getItem(LAST))?.id ?? "general";

export interface SettingsProps {
	/** What was asked for; when it isn't listed, the first section shows. */
	section: SettingsSection;
	/** The saved projects, and the one the project sections show. */
	projects: readonly Pick<RecentProject, "key" | "name" | "path">[];
	projectKey?: string;
	onSection(section: SettingsSection): void;
	onProject(key: string): void;
	onClose(): void;
	agents: Omit<AgentListProps, "rest">;
}

/** The Settings page (Settings.md): it covers the project, which stays mounted and running behind it. */
export function Settings({ section, projects, projectKey, onSection, onProject, onClose, agents }: SettingsProps) {
	const nav = useRef<HTMLElement>(null);
	const listed = SECTIONS.filter((s) => !s.project || projects.length > 0);
	const shown = listed.find((s) => s.id === section) ?? listed[0]!;

	useEffect(() => nav.current?.querySelector<HTMLElement>("[aria-current]")?.focus(), []);
	// Whatever is open on the page takes Escape first and says so: a dialog, a menu, an open snippet.
	const close = useRef(onClose);
	close.current = onClose;
	useEffect(() => {
		const onKey = (event: globalThis.KeyboardEvent) => {
			if (event.key === "Escape" && !event.defaultPrevented && !event.isComposing && !document.querySelector("dialog[open]")) close.current();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);

	return (
		<div className="settings">
			<nav className="pane settings-nav" aria-label="Settings" ref={nav}>
				<p className="settings-nav-title" aria-hidden="true">Settings</p>
				<ul>
					{listed.map((s) => (
						<li key={s.id}>
							<button type="button" className="settings-nav-row" aria-current={s === shown ? "page" : undefined} onClick={() => onSection(s.id)}>{s.label}</button>
						</li>
					))}
				</ul>
			</nav>
			<main className="pane settings-main" aria-labelledby="settings-title">
				<header className="settings-head">
					<h1 id="settings-title">{shown.label}</h1>
					{shown.project ? (
						<label className="settings-project">
							Project
							<select className="picker-select" value={projectKey} onChange={(event) => onProject(event.target.value)}>
								{projects.map((p) => <option key={p.key} value={p.key}>{projects.some((other) => other !== p && other.name === p.name) ? `${p.name} (${p.path})` : p.name}</option>)}
							</select>
						</label>
					) : <span className="settings-everywhere">For all projects</span>}
					<IconButton icon="x" name="Close settings" onClick={onClose} />
				</header>
				{/* Its own scroll position for each section. */}
				<div className="settings-body" key={shown.id}>
					<div className="settings-column">
						{shown.id === "agents" && <AgentsSection {...agents} />}
					</div>
				</div>
			</main>
		</div>
	);
}

/** A part of a section: its title, a line about it, at most one button at the right, then its list or fields. */
export function Part({ title, about, action, children }: { title: string; about?: ReactNode; action?: ReactNode; children?: ReactNode }) {
	const id = useId();
	return (
		<section className="settings-part" aria-labelledby={id}>
			<div className="settings-part-head">
				<div>
					<h2 id={id}>{title}</h2>
					{about && <p className="muted">{about}</p>}
				</div>
				{action}
			</div>
			{children}
		</section>
	);
}

function AgentsSection(agents: SettingsProps["agents"]) {
	const again = useRef<HTMLButtonElement>(null);
	const checking = CLIS.some((cli) => !agents.agents[cli] || agents.logins[cli]?.checking);
	return (
		<>
			<Part title="Your agents" about="You need one to send a message." action={
				<button type="button" className="button button-quiet" ref={again} aria-disabled={checking} aria-busy={checking || undefined} onClick={() => !checking && CLIS.forEach(agents.onCheckAgain)}>
					{checking ? "Checking…" : "Check again"}
				</button>
			}>
				<AgentList {...agents} rest={again} />
			</Part>
			<Part title="Agents have full access to your Mac">
				<p className="muted settings-note">They run as you, and can change any file or run any command without asking first. Only Lokkit's own data is protected.</p>
			</Part>
		</>
	);
}

export interface SegmentedProps<T extends string> {
	/** What is being chosen: the group's accessible name. */
	name: string;
	options: readonly { value: T; label: string }[];
	value: T;
	/** Whether a choice means "on": chosen, it fills. */
	on(value: T): boolean;
	disabled?: boolean;
	/** A pick here can open a dialog, so the arrows only move the focus; Space and Return pick. */
	asks?: boolean;
	/** The choice stays where it was until this settles. */
	onPick(value: T): void | Promise<unknown>;
}

/** One choice of a few, which acts at once. */
export function Segmented<T extends string>({ name, options, value, on, disabled, asks, onPick }: SegmentedProps<T>) {
	const [busy, setBusy] = useState(false);
	const off = disabled || busy;
	const pick = (next: T) => {
		if (off || next === value) return;
		setBusy(true);
		void Promise.resolve(onPick(next)).finally(() => setBusy(false));
	};
	const onKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
		const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
		if (!step) return;
		event.preventDefault();
		const next = (index + step + options.length) % options.length;
		(event.currentTarget.parentElement!.children[next] as HTMLElement).focus();
		if (!asks) pick(options[next]!.value);
	};
	return (
		<div className="segmented" role="radiogroup" aria-label={name} aria-busy={busy || undefined}>
			{options.map((option, i) => (
				<button key={option.value} type="button" role="radio" aria-checked={option.value === value} aria-disabled={off || undefined} data-on={(option.value === value && on(value)) || undefined}
					tabIndex={option.value === value ? 0 : -1} onKeyDown={(event) => onKey(event, i)} onClick={() => pick(option.value)}>
					{option.label}
				</button>
			))}
		</div>
	);
}
