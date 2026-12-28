// The cards in a conversation that wait for one click (docs/design/components/ApprovalCards.md). Lokkit builds each from
// the exact message it holds, and the click names only the card (invariant 10). Every value here is agent-written: plain
// text through React's escaping, never markup and never a link.
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { ChatRow } from "../main/policy.ts";

export type EmailRow = Extract<ChatRow, { kind: "email" }>;

/** The shell: a badge, a title and how it ended, then the content, then the buttons while it waits. */
function ApprovalCard({ label, badge, title, end, live, busy, error, actions, children }: { label: string; badge: string; title: string; end: string; live: boolean; busy: boolean; error?: string; actions: ReactNode; children: ReactNode }) {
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
			{live && (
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
			actions={<>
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
