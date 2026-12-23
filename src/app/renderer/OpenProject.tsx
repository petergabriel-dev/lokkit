import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { RecentProjects } from "../main/opening.ts";
import type { RecentProject } from "../main/store.ts";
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
}

/** The window before a project is open. */
export function OpenProject(props: Props) {
	return props.recents.projects.length > 0 ? <Recents {...props} /> : <Empty {...props} />;
}

function Empty({ busy, alert, onOpen }: Props) {
	return (
		<main className="open-project">
			<h1>Open a project</h1>
			<div><PickButton primary busy={busy} onOpen={onOpen} /></div>
			<OpenAlert alert={alert} />
		</main>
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
