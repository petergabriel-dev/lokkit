// The cards in a conversation that wait for one click (docs/design/components/ApprovalCards.md). Lokkit builds each from
// the exact message it holds, and the click names only the card (invariant 10). Every value here is agent-written: plain
// text through React's escaping, never markup and never a link.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { ChatRow, GitFixResult, Mode, PullFixView } from "../main/policy.ts";
import { Icon } from "./Icon.tsx";
import { counted, list, switchMoves, workIntro } from "./labels.ts";
import { FileRow, OpenWorkList } from "./SwitchDialog.tsx";
import { ReplyBox } from "./Work.tsx";

export type EmailRow = Extract<ChatRow, { kind: "email" }>;
export type ConnectionRow = Extract<ChatRow, { kind: "connections" }>;
export type SplitRow = Extract<ChatRow, { kind: "split" }>;
export type SwitchRow = Extract<ChatRow, { kind: "switch" }>;

/** The shell: a badge, a title and how it ended, then the content, then the buttons it has. `live`: it waits for the user's click. */
function ApprovalCard({ label, badge, title, end, live, busy, error, actions, children }: { label: string; badge: string; title: string; end: string; live: boolean; busy: boolean; error?: string; actions?: ReactNode; children: ReactNode }) {
	const head = useRef<HTMLDivElement>(null);
	// The buttons had the focus when they went: the head takes it, so the keyboard isn't back at the page's start.
	const held = useRef(false);
	useLayoutEffect(() => {
		if (live || !held.current) return;
		held.current = false;
		if (document.activeElement === document.body) head.current?.focus({ preventScroll: true });
	}, [live]);
	return (
		<section className="approval-card" aria-label={label} aria-busy={busy || undefined} data-waiting={live || undefined}>
			<div className="approval-head" ref={head} tabIndex={-1}>
				<span className="approval-badge">{badge}</span>
				<span className="approval-title">{title}</span>
				<span className="approval-end" role="status">{end}</span>
			</div>
			{children}
			{actions && (
				<div className="approval-actions" onFocus={() => (held.current = true)} onBlur={(event) => { if (event.relatedTarget) held.current = false; }}>
					{actions}
				</div>
			)}
			{error && <p className="approval-error" role="alert">{error}</p>}
		</section>
	);
}

/** The first of an address list, whole: a comma in a quoted name doesn't end it. */
const firstOf = (to: string) => (/^(?:"[^"]*"|[^,"])+/.exec(to)?.[0] ?? to).trim();

/** Its question, without the mark once it's answered. */
export function emailTitle({ kind, fields }: EmailRow["card"], waiting: boolean): string {
	const to = fields.find((f) => f.label === "To")?.value;
	const title = kind === "send" ? "Send this email" : kind === "reply" ? (to ? `Reply to ${firstOf(to)}` : "Send this reply") : to ? `Forward to ${firstOf(to)}` : "Forward this email";
	return waiting ? `${title}?` : title;
}

const EMAIL_ENDS: Readonly<Record<EmailRow["state"], string>> = { waiting: "", sending: "Sending…", sent: "Sent", notSent: "Not sent", unknown: "Lokkit can't tell if it was sent. Check Gmail." };

export interface EmailCardProps {
	row: EmailRow;
	/** Send, or Don't send. Without it the card is a record. Settles once Lokkit has the answer. */
	onAnswer?(id: string, send: boolean): Promise<unknown>;
	/** Why the last answer couldn't be delivered. */
	error?: string;
}

export function EmailCard({ row: { id, card, state, reason }, onAnswer, error }: EmailCardProps) {
	const [busy, setBusy] = useState(false);
	const live = state === "waiting" && onAnswer !== undefined;
	const answer = (send: boolean) => {
		if (busy || !live) return;
		setBusy(true);
		void onAnswer(id, send).finally(() => setBusy(false));
	};
	const field = (label: string, value: string, i: number) => <div key={i}><dt>{label}</dt><dd>{value}</dd></div>;
	return (
		<ApprovalCard label="Email to send" badge="Email" title={emailTitle(card, state === "waiting")} end={EMAIL_ENDS[state]} live={live} busy={busy} {...(error && live ? { error } : {})}
			actions={live && <>
				<button type="button" className="button button-primary" aria-disabled={busy || undefined} onClick={() => answer(true)}>Send</button>
				<button type="button" className="button button-quiet" aria-disabled={busy || undefined} onClick={() => answer(false)}>Don't send</button>
			</>}>
			<div className="approval-content">
				{card.fields.length > 0 && <dl className="email-fields">{card.fields.map(({ label, value }, i) => field(label, value, i))}</dl>}
				{!card.fields.some((f) => f.label === "To") && <p className="email-note">Gmail picks the recipients from the conversation.</p>}
				{card.kind === "forward" && <p className="email-note">The original message and its attachments go with it.</p>}
				{card.body && <p className="email-body">{card.body}</p>}
				{card.html && (
					<>
						<p className="email-note">HTML source</p>
						<pre className="email-html">{card.html}</pre>
					</>
				)}
				{state === "notSent" && reason && <p className="email-body">{reason}</p>}
			</div>
		</ApprovalCard>
	);
}

const CONNECTION_ENDS: Readonly<Record<ConnectionRow["state"], string>> = { waiting: "", approved: "Approved", notChanged: "Not changed", stale: "Not changed" };

export interface ConnectionActions {
	/** The user's yes to all of it, by the card's id alone. Settles once Lokkit has made the change, or refused. */
	onApprove(id: string): Promise<unknown>;
	onDecline(id: string): Promise<unknown>;
	onOpenSettings(): void;
	/** Opens the server's sign-in in Settings, and comes back here once it is closed. */
	onSignIn(server: string): void;
}

export interface ConnectionCardProps {
	row: ConnectionRow;
	/** Without it the card is a record. */
	actions?: ConnectionActions;
	/** Why the last click changed nothing. */
	error?: string;
}

/** A change to the user's connections that the agent proposes: every row of it, then one yes or no to all. */
export function ConnectionCard({ row: { id, changes, state, needs, signIn, replayed }, actions, error }: ConnectionCardProps) {
	const [busy, setBusy] = useState<"approve" | "decline">();
	const waiting = state === "waiting" && actions !== undefined;
	const live = waiting && busy !== "approve";
	const click = (what: "approve" | "decline") => {
		if (busy || !waiting) return;
		setBusy(what);
		void (what === "approve" ? actions.onApprove(id) : actions.onDecline(id)).finally(() => setBusy(undefined));
	};
	const stale = state === "stale" ? "Your connections changed since this was shown. Ask again." : undefined;
	const shown = stale ?? (live ? error : undefined);
	return (
		<ApprovalCard label="Settings change" badge="Settings" title="Change your connections?" end={waiting && busy === "approve" ? "Applying…" : signIn ? `Approved. ${signIn.length > 1 ? "They need" : "It needs"} you to sign in.` : CONNECTION_ENDS[state]} live={live} busy={busy !== undefined} {...(shown ? { error: shown } : {})}
			actions={live ? (
				<>
					<button type="button" className="button button-primary" aria-disabled={busy !== undefined || undefined} onClick={() => click("approve")}>{changes.length === 1 ? "Approve" : changes.length === 2 ? "Approve both" : "Approve all"}</button>
					<button type="button" className="button button-quiet" aria-disabled={busy !== undefined || undefined} onClick={() => click("decline")}>Don't change</button>
				</>
			) : state === "approved" && actions && !replayed && <>
				{signIn?.map((name, i) => <button key={name} type="button" className={`button${i ? "" : " button-primary"}`} data-sign-in={name} onClick={() => actions.onSignIn(name)}>Sign in to {name}…</button>)}
				<button key="settings" type="button" className="button" onClick={actions.onOpenSettings}>Open Settings</button>
			</>}>
			<ul className="approval-content connection-changes">
				{changes.map(({ what, where, note }, i) => (
					<li key={i}>
						<div>
							<p className="connection-what">{what}</p>
							<p className="connection-note">{note}</p>
						</div>
						<span className="connection-where">{where}</span>
					</li>
				))}
			</ul>
			{state === "approved" && needs && <p className="connection-needs">Needs {list.format(needs)}. Add {needs.length > 1 ? "them" : "it"} in Settings.</p>}
		</ApprovalCard>
	);
}

export interface SplitActions {
	/** The user's one click, by the card's id alone. Settles once Lokkit has started the feature, or refused. */
	onApprove(id: string): Promise<unknown>;
	/** Sends the text as the user's next message, which ends the card. Answers with the refusal, or nothing. */
	onReply(text: string): Promise<string | undefined>;
}

export interface SplitCardProps {
	row: SplitRow;
	/** Without it the card is a record. */
	actions?: SplitActions;
	/** Why the last click started nothing. */
	error?: string;
}

const SPLIT_ENDS: Readonly<Record<SplitRow["state"], string>> = { waiting: "", approved: "Approved", notStarted: "Not started" };
/** 2 to 8 pieces, in words, after "when". */
const ALL_IN = ["", "", "both", "all three", "all four", "all five", "all six", "all seven", "all eight"];
const splitStarts = ({ build, merge }: SplitRow["split"]) => merge ? "You already asked to build and merge, so this starts it. You're asked again only if tests fail or two plans disagree."
	: build ? "This starts the planning, and each Build when its plan is ready. Nothing is merged until you say so."
	: "This starts the planning. Nothing is merged until you say so.";

/** A large feature in pieces, before anything has started (ADR-0050): one click starts exactly this, and any message in its place starts nothing. */
export function SplitCard({ row: { id, split, state }, actions, error }: SplitCardProps) {
	const [approving, setApproving] = useState(false);
	const [replying, setReplying] = useState(false);
	const words = useRef<HTMLButtonElement>(null);
	const { title, branch, base, pieces } = split;
	const waiting = state === "waiting";
	const live = waiting && actions !== undefined;
	const approve = () => {
		if (approving || !live) return;
		setApproving(true);
		void actions.onApprove(id).finally(() => setApproving(false));
	};
	return (
		<ApprovalCard label="Split to approve" badge="Split" title={waiting ? `Split the ${title} into ${pieces.length} pieces?` : `The ${title}, in ${pieces.length} pieces`} end={live && approving ? "Starting…" : SPLIT_ENDS[state]} live={live} busy={live && approving} {...(error && live && !replying ? { error } : {})}
			actions={live && (replying ? (
				<ReplyBox kind="Split" title={title} onSend={actions.onReply} onClose={(sent) => {
					setReplying(false);
					if (!sent) requestAnimationFrame(() => words.current?.focus());
				}} />
			) : <>
				<button type="button" className="button button-primary" aria-disabled={approving || undefined} onClick={approve}>Approve split</button>
				<button ref={words} type="button" className="button button-quiet" aria-disabled={approving || undefined} onClick={() => !approving && setReplying(true)}>Reply in your own words</button>
			</>)}>
			<ol className="split-pieces">
				{pieces.map((piece, i) => (
					<li key={i}>
						<p className="split-title">{i + 1}. {piece.title}</p>
						<span className="split-after">{piece.after.length ? `After ${list.format(piece.after.map(String))}` : "First"}</span>
						<p className="split-line">{piece.line}</p>
					</li>
				))}
			</ol>
			<p className="split-words">They come together on their own branch, {branch}. It goes into {base} once, when {ALL_IN[pieces.length]} are in and the tests pass.</p>
			{waiting && <p className="split-words split-starts">{splitStarts(split)}</p>}
		</ApprovalCard>
	);
}

const SWITCH_ENDS: Readonly<Record<SwitchRow["state"], string>> = { waiting: "", switched: "Switched", notSwitched: "Not switched" };

export interface SwitchCardProps {
	row: SwitchRow;
	/** Switch, or Stay. Without it the card is a record. Settles once Lokkit has switched, or refused. */
	onAnswer?(id: string, yes: boolean): Promise<unknown>;
	/** Why the last click switched nothing. */
	error?: string;
}

/** A switch the user asked for that leaves open work waiting (ADR-0055): the switch dialog's words and rows, and the click that makes it. */
export function SwitchCard({ row: { id, from, to, isNew, work, along, state }, onAnswer, error }: SwitchCardProps) {
	const [busy, setBusy] = useState<"switch" | "stay">();
	const waiting = state === "waiting";
	const live = waiting && onAnswer !== undefined;
	const answer = (yes: boolean) => {
		if (busy || !live) return;
		setBusy(yes ? "switch" : "stay");
		void onAnswer(id, yes).finally(() => setBusy(undefined));
	};
	const title = isNew ? `Create ${to} and switch to it` : `Switch to ${to}`;
	return (
		<ApprovalCard label="Branch switch to approve" badge="Git" title={waiting ? `${title}?` : title} end={live && busy === "switch" ? "Switching…" : SWITCH_ENDS[state]} live={live} busy={live && busy !== undefined} {...(error && live ? { error } : {})}
			actions={live && <>
				<button type="button" className="button button-primary" aria-disabled={busy !== undefined || undefined} onClick={() => answer(true)}>Switch</button>
				<button type="button" className="button button-quiet" aria-disabled={busy !== undefined || undefined} onClick={() => answer(false)}>{from === null ? "Stay here" : `Stay on ${from}`}</button>
			</>}>
			<p className="switch-intro">{workIntro(work, from, false)}</p>
			<OpenWorkList work={work} to={to} from={from} />
			{waiting && <p className="switch-along">{switchMoves(to, along)}</p>}
		</ApprovalCard>
	);
}

/** What the cards of merged clashes need: the project's state, and App's requests. */
export interface MergeProps {
	fixes: readonly PullFixView[];
	/** Until when a commit that was clicked waits, while it does. */
	waits?: string;
	/** Commit, or Throw away. Settles with why nothing was changed, or nothing. */
	onAnswer(id: string, yes: boolean): Promise<string | undefined>;
	onRead(id: string): Promise<GitFixResult>;
}

export interface MergeCardProps {
	/** Without `card` it takes no click. */
	fix: PullFixView;
	/** False for an earlier card of the same merge. */
	current: boolean;
	files?: GitFixResult;
	pending?: "commit" | "throwAway";
	waits?: string;
	error?: string;
	onAnswer(id: string, yes: boolean): void;
	onRead(id: string): void;
}

const MERGE_ENDS: Readonly<Record<PullFixView["state"], string>> = { merging: "", ready: "", committed: "Committed", thrownAway: "Thrown away" };

/** Both versions of a pull that clashed, merged by the conversation (ADR-0055): what it did to each file, and the one click that commits exactly that. */
export function MergeCard({ fix: { branch, remote, state, card, ...fix }, current, files, pending, waits, error, onAnswer, onRead }: MergeCardProps) {
	const box = useRef<HTMLDivElement>(null);
	const live = current && state === "ready" && card !== undefined;
	const off = pending !== undefined || undefined;
	const answer = (yes: boolean) => { if (live && !off) onAnswer(card, yes); };
	const sides = { yours: "Kept yours", theirs: `Took ${remote}'s`, deleted: "Deleted" };
	const more = (n: number) => n > 0 && <li className="switch-more">and {counted(n, "more file")}</li>;
	return (
		<ApprovalCard label="Merge to commit" badge="Git" title={`Merge ${branch} from ${remote}`} end={!current ? "A newer version is below." : !live ? MERGE_ENDS[state] : pending === "commit" ? waits ?? "Committing…" : pending ? "Throwing away…" : ""} live={live} busy={live && off === true} {...(error && live && !off ? { error } : {})}
			actions={live && <>
				<button type="button" className="button button-primary" aria-disabled={off} onClick={() => answer(true)}>Commit</button>
				<button type="button" className="button button-quiet" aria-disabled={off} onClick={() => answer(false)}>Throw away</button>
			</>}>
			{live && <p className="switch-intro">Both versions are merged. Nothing is on {branch} until you press Commit.</p>}
			<div ref={box} className="merge-files" tabIndex={-1}>
				{live && !files ? <p role="status">Reading the files…</p>
					: live && !files!.ok ? (
						<>
							<p className="approval-error" role="alert">Couldn't read the files.</p>
							<button type="button" className="button" onClick={() => {
								// The button goes with the press: what it reads comes here.
								box.current?.focus({ preventScroll: true });
								onRead(card);
							}}>Try again</button>
						</>
					) : (
						<ul className="switch-list" aria-label="Merged files">
							{live && files?.ok ? <>
								{files.files.map((file) => (
									<li key={file.path}>
										<FileRow file={file} {...(file.side ? { said: sides[file.side] } : {})} />
										{file.also && <p className="merge-also">Also changed</p>}
									</li>
								))}
								{more(files.total - files.files.length)}
							</> : <>
								{fix.files.map((path) => <li key={path}><FileRow file={{ path }} /></li>)}
								{more(fix.total - fix.files.length)}
							</>}
						</ul>
					)}
			</div>
		</ApprovalCard>
	);
}

/** A card of a merged clash, drawn from the project's state, so one from a saved transcript works as a live one does. `last`: the chat has no later card of the same merge. */
export function MergeSlot({ id, fix: of, last, merges: { fixes, waits, onAnswer, onRead } }: { id: string; fix: string; last: boolean; merges: MergeProps }) {
	const [files, setFiles] = useState<GitFixResult>();
	const [pending, setPending] = useState<MergeCardProps["pending"]>();
	const [error, setError] = useState<string>();
	const fix = fixes.find((one) => one.id === of);
	const own = fix?.card === id;
	const live = own && fix.state === "ready";
	const read = () => {
		setFiles(undefined);
		void onRead(id).catch((): GitFixResult => ({ ok: false, error: "" })).then(setFiles);
	};
	useEffect(() => { if (live) read(); }, [live]);
	if (!fix) return <p className="chat-notice chat-muted">This merge is no longer kept.</p>;
	const answer = async (_: string, yes: boolean) => {
		setError(undefined);
		setPending(yes ? "commit" : "throwAway");
		const refused = await onAnswer(id, yes);
		// It worked: the state says how it ended, and until then nothing takes a second click.
		if (refused === undefined) return;
		setPending(undefined);
		setError(refused);
	};
	const { card: _, ...seen } = fix;
	return <MergeCard fix={own ? fix : seen} current={own || last} {...(files ? { files } : {})} {...(pending ? { pending } : {})} {...(waits !== undefined ? { waits } : {})} {...(error !== undefined ? { error } : {})} onAnswer={(card, yes) => void answer(card, yes)} onRead={read} />;
}

const TRIED = { add: "add", turn_on: "turn on", turn_off: "turn off", remove: "remove" } as const;

/** A change Lokkit refused, since the user's message didn't name it: the order line's stopped style, and nothing to click. */
export function RefusedLine({ row: { action, name } }: { row: Extract<ChatRow, { kind: "connectionsRefused" }> }) {
	return (
		<div className="order-line" role="status" data-attention>
			<Icon name="circle-alert" size="line" />
			<span className="order-words">Settings not changed</span>
			<span className="order-beside">The agent tried to {TRIED[action]} {name}, but your message didn't name it.</span>
		</div>
	);
}

export interface SignInLineProps {
	row: Extract<ChatRow, { kind: "signIn" }>;
	mode: Mode;
	/** Without it, or from an earlier run's log, the line is a record. */
	onSignIn?(server: string): void;
}

/** A server that is on needs the user's sign-in for this agent, or has it now: the order line's shape. The agent works on without it. */
export function SignInLine({ row: { name, state, replayed }, mode, onSignIn }: SignInLineProps) {
	const needed = state === "needed";
	return (
		<div className="order-line" role="status" data-attention={needed || undefined}>
			<Icon name={needed ? "circle-alert" : "check"} size="line" />
			<div className="sign-in-line">
				<p>
					<span className="order-words">{needed ? <><span translate="no">{name}</span> needs you to sign in</> : <>Signed in to <span translate="no">{name}</span></>}</span>{" "}
					{/* A Build's agent keeps the servers it started with. */}
					<span className="order-beside">{needed ? "It won't work here until you do." : mode === "build" ? "It works when this Build's agent next starts." : "It works from your next message."}</span>
				</p>
				{needed && onSignIn && !replayed && <button type="button" className="button" aria-label={`Sign in to ${name}…`} data-sign-in={name} onClick={() => onSignIn(name)}>Sign in…</button>}
			</div>
		</div>
	);
}
