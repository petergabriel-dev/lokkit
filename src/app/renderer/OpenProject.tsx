import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { RecentProjects } from "../main/opening.ts";
import type { RecentProject } from "../main/store.ts";
import { Agents, FolderCards, type AgentsProps } from "./Agents.tsx";
import type { DroppedItem } from "./attach.ts";
import { dropZone } from "./Chat.tsx";
import { ago, plain } from "./labels.ts";

/** `busy` while the folder dialog is open; otherwise it's the key or conversation id being opened. */
export const PICKING = "picking";

interface Props {
	recents: RecentProjects;
	/** What was pressed, until main answers: PICKING, a project's key, or a conversation's id. */
	busy?: string;
	/** Why the last attempt failed: a title only for a folder Lokkit refuses. */
	alert?: { title?: string; text: string };
	onOpen(): void;
	onOpenRecent(key: string, conversation?: string): void;
	onLocate(key: string): void;
	/** Welcome and agents, which comes before First run; without it, First run shows at once. */
	setup?: Omit<AgentsProps, "onContinue" | "overProject">;
	/** What was dropped on First run; `droppedFolder` says what to do with it. */
	onDrop(items: DroppedItem[]): void;
	/** Welcome and agents shows, or leaves: the strip then shows only the window buttons. */
	onWelcome?(showing: boolean): void;
}

/** The one thing a drop may open, or why it opens nothing. Main says so when it's a file. */
export function droppedFolder(items: readonly DroppedItem[]): { file: File } | { error: string } {
	if (items.length > 1) return { error: "Drop one folder at a time." };
	return items[0] ? { file: items[0].file } : { error: "Drop a folder from Finder." };
}

/** The window before a project is open: the saved projects, or with none, Welcome and agents, then First run. */
export function OpenProject(props: Props) {
	// Past Welcome and agents, and how: its cards slide into First run's folder only when the user went on from it.
	const [welcomed, setWelcomed] = useState<"continued" | "message">();
	// First run shows this screen's messages, and stays when the next try clears one.
	if (props.alert && !welcomed) setWelcomed("message");
	const welcome = props.recents.projects.length === 0 && Boolean(props.setup) && !welcomed;
	const { onWelcome } = props;
	useEffect(() => {
		onWelcome?.(welcome);
		return () => onWelcome?.(false);
	}, [welcome, onWelcome]);
	if (props.recents.projects.length > 0) return <Recents {...props} />;
	return props.setup && !welcomed ? <Agents {...props.setup} onContinue={() => setWelcomed("continued")} /> : <FirstRun {...props} arriving={welcomed === "continued"} />;
}

// No saved projects. Nothing is focused, or the cards would start lifted: the button's hover and focus lift them
// in CSS, and only a drag and opening need `data-lifted`. `arriving` from Welcome and agents, the cards slide in from
// where they stood there (app.css), and the title takes the focus, so the new screen is announced.
export function FirstRun({ busy, alert, onOpen, onDrop, arriving }: Pick<Props, "busy" | "alert" | "onOpen" | "onDrop"> & { arriving?: boolean }) {
	const [dragging, setDragging] = useState(false);
	const title = useRef<HTMLHeadingElement>(null);
	useEffect(() => {
		if (arriving) title.current?.focus();
	}, [arriving]);
	return (
		<main className="first-run" data-arriving={arriving || undefined} data-lifted={dragging || busy !== undefined || undefined} {...dropZone(onDrop, setDragging, () => onDrop([]))}>
			<Folder />
			<div className="first-run-words">
				<h1 ref={title} tabIndex={arriving ? -1 : undefined}>Open a project</h1>
				<p className="muted">Choose a folder, or drop one here.</p>
			</div>
			<PickButton primary busy={busy} onOpen={onOpen} />
			<OpenAlert alert={alert} />
		</main>
	);
}

/** A glass folder holding a conversation, a Build and a plan: a picture, back to front, drawn by app.css. */
function Folder() {
	return (
		<div className="folder" aria-hidden="true">
			<div className="folder-back" />
			<div className="folder-tab" />
			<FolderCards />
			<div className="folder-front" />
		</div>
	);
}

function PickButton({ primary, busy, onOpen }: { primary?: boolean; busy: string | undefined; onOpen(): void }) {
	const picking = busy === PICKING;
	return (
		<button type="button" className={primary ? "button button-primary" : "button"} aria-disabled={busy !== undefined} aria-busy={picking || undefined} aria-keyshortcuts="Meta+O"
			onClick={() => busy === undefined && onOpen()}>
			{picking ? "Opening…" : <>Open Project… <span className="hint" aria-hidden="true">⌘O</span></>}
		</button>
	);
}

function OpenAlert({ alert }: Pick<Props, "alert">) {
	return alert && (
		<div className="review-refused open-alert" role="alert">
			{alert.title && <p className="review-refused-title">{plain(alert.title)}</p>}
			<p className="review-refused-line">{plain(alert.text)}</p>
		</div>
	);
}

const readyWords = (n: number) => `${n} ${n === 1 ? "Build" : "Builds"} ready to review`;

// The saved projects and a preview of the selected one. A list of buttons with one Tab stop, as ThreadList:
// Up/Down and Home/End move the focus, and the selection follows it. Every button keeps its focus while main
// opens something (aria-disabled, never disabled), so a canceled dialog comes back to where it was.
function Recents({ recents: { projects, selected: last }, busy, alert, onOpen, onOpenRecent, onLocate }: Props) {
	const list = useRef<HTMLUListElement>(null);
	const [picked, setPicked] = useState<string>();
	const project = projects.find((p) => p.key === picked) ?? projects.find((p) => p.key === last) ?? projects[0]!;
	const idle = busy === undefined;
	const now = new Date();

	// The selected row takes the focus when the screen appears, and when a list read again took the focused button away.
	useEffect(() => {
		if (!document.activeElement || document.activeElement === document.body) list.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
	}, [projects]);

	const open = (p: RecentProject) => idle && !p.missing && onOpenRecent(p.key);
	const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
		const index = projects.indexOf(project);
		const target = { ArrowDown: Math.min(index + 1, projects.length - 1), ArrowUp: Math.max(index - 1, 0), Home: 0, End: projects.length - 1 }[event.key];
		if (target === undefined && event.key !== "Enter") return;
		event.preventDefault(); // Return would click the row, which only selects it
		if (target === undefined) open(project);
		else if (idle) list.current?.querySelectorAll<HTMLElement>("button")[target]?.focus();
	};

	const name = plain(project.name);
	const path = plain(project.path);
	return (
		<main className="open-project">
			<h1>Open a project</h1>
			<div className="recents">
				<ul className="recent-list" aria-label="Recent projects" ref={list} onKeyDown={onKeyDown}>
					{projects.map((p) => {
						const label = plain(p.name);
						const line = p.missing ? "Folder not found" : p.lastActiveAt === undefined ? "" : ago(p.lastActiveAt, now);
						const current = p === project;
						return (
							<li key={p.key} className="thread-item" data-selected={current || undefined}>
								<button type="button" className="thread" aria-current={current ? "true" : undefined} aria-disabled={!idle} tabIndex={current ? 0 : -1}
									title={[label, line].filter(Boolean).join(", ")} onFocus={() => idle && setPicked(p.key)} onClick={() => idle && setPicked(p.key)} onDoubleClick={() => open(p)}>
									<span className="thread-line"><span className="thread-label">{label}</span></span>
									{line && <span className={p.missing ? "thread-sub recent-missing" : "thread-sub"}><span className="visually-hidden">, </span>{line}</span>}
								</button>
							</li>
						);
					})}
				</ul>
				<section className="recent" aria-label={name}>
					<div className="recent-head">
						<h2 title={name}>{name}</h2>
						{project.ready > 0 && !project.missing && <span className="thread-count recent-ready">{readyWords(project.ready)}</span>}
						<p className="muted" title={path}>{path}</p>
					</div>
					{project.missing ? (
						<div className="recent-body">
							<p className="recent-missing recent-missing-title">Folder not found</p>
							<p>It may have been moved, renamed or deleted. If you moved it, locate it to bring back its conversations, plans and notes.</p>
						</div>
					) : (
						<div className="recent-body">
							<h3 className="muted">Recent conversations</h3>
							{project.conversations.length === 0 ? <p className="muted">No conversations yet.</p> : (
								<ul className="recent-conversations">
									{project.conversations.map((c) => (
										<li key={c.id} className="thread-item">
											<button type="button" className="thread" aria-disabled={!idle} aria-busy={busy === c.id || undefined} title={plain(c.name)} onClick={() => idle && onOpenRecent(project.key, c.id)}>
												<span className="recent-name">{plain(c.name)}</span>
												<span className="thread-sub recent-when"><span className="visually-hidden">, </span>{busy === c.id ? "Opening…" : ago(c.lastActiveAt, now)}</span>
											</button>
										</li>
									))}
								</ul>
							)}
						</div>
					)}
					{/* One button for both, so it keeps the focus when a project turns out to be missing. */}
					<button type="button" className="button button-primary" aria-disabled={!idle} aria-busy={busy === project.key || undefined}
						aria-label={project.missing && busy !== project.key ? `Locate the folder of ${name}` : undefined}
						onClick={() => idle && (project.missing ? onLocate(project.key) : onOpenRecent(project.key))}>
						{busy === project.key ? "Opening…" : project.missing ? "Locate Folder…" : <><span className="recent-name">Open {name}</span> <span className="hint" aria-hidden="true">↩</span></>}
					</button>
				</section>
			</div>
			<OpenAlert alert={alert} />
			<div className="open-foot"><PickButton busy={busy} onOpen={onOpen} /></div>
		</main>
	);
}
