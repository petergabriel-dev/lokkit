// A saved plan in the chat of the planner that saved it (docs/design/components/Chat.md, "PlanCard"): the stored
// text, read by the plan's id and never taken from the agent's messages, so what the user approves here is what gets
// built (invariant 9). Approve Build and Approve revision… send this card's own plan id through the window's
// requests; main asks in its native confirmation (invariants 1 and 10). The plan is agent text: its title is plain,
// its body goes through AgentText, and every status and label is Lokkit's.
import { memo, useEffect, useRef, useState, type ComponentProps } from "react";
import type { BuildView, DiffResult, PlanResult } from "../main/policy.ts";
import { AgentText } from "./Chat.tsx";
import { planStatus } from "./labels.ts";
import { ApproveBuild, buildOf, Changes } from "./PlansPane.tsx";
import { revisionOf } from "./work.ts";

// A plan's text never changes, so its Markdown is drawn once, not again for each streamed chat update.
export const PlanText = memo(AgentText);

export interface PlanCardProps extends Omit<ComponentProps<typeof ApproveBuild>, "children"> {
	/** The project's Builds: the plan's own, or the one it would revise. */
	builds: BuildView[];
	onApproveRevision(buildId: string, planId: string): void;
	/** The card's height changed by itself (its text loaded, not the user's fold), so a chat that follows its last row still can. */
	onSized?(): void;
}

interface ViewProps extends Omit<PlanCardProps, "onSized"> {
	open: boolean;
	body: PlanResult | undefined;
	diff: DiffResult | undefined;
	/** The user's own fold or unfold. */
	onFold?(): void;
	onOpen?(open: boolean): void;
}

/** What a card shows, from what it has read (no hooks, so the tests can read it). */
export function PlanCardView({ open, body, diff, onFold, onOpen, builds, onApproveRevision, ...approve }: ViewProps) {
	const { plan, approving, error } = approve;
	const current = plan.status === "draft";
	const revisionFor = revisionOf(builds, plan);
	const status = plan.status === "cleared" && plan.replacedBy ? "Replaced by a newer version" : planStatus(plan, buildOf(builds, plan), revisionFor !== undefined);
	return (
		<div className="plan-card" role="group" aria-label={`Plan: ${plan.title}, ${status}`} data-plan={plan.id}>
			<details open={open} onToggle={(event) => onOpen?.(event.currentTarget.open)}>
				<summary onClick={onFold}>
					<span className="plan-card-head">
						<span className="mode-word">Plan</span>
						<span className="plan-card-title">{plan.title}</span>
						<span className="plan-card-status">{status}</span>
					</span>
				</summary>
				{open && (
					<div className="plan-card-body">
						{plan.basedOn && <Changes diff={diff} />}
						{!body && <p className="muted" aria-live="polite">Loading…</p>}
						{body && !body.ok && <p className="error" role="alert">{body.error}</p>}
						{body?.ok && <PlanText text={body.text} codeOpen />}
						{current && (
							<div className="plan-card-approve">
								{revisionFor ? (
									<>
										<button type="button" className="button button-small button-primary" disabled={approving !== undefined} aria-busy={approving === plan.id || undefined}
											onClick={() => onApproveRevision(revisionFor.id, plan.id)}>
											{approving === plan.id ? "Approving…" : "Approve revision…"}
										</button>
										{error && <p className="error" role="alert">{error}</p>}
									</>
								) : <ApproveBuild {...approve} />}
							</div>
						)}
					</div>
				)}
			</details>
			{/* A refusal because the draft was replaced or cleared before the click: the card is folded by then. */}
			{!current && error && <p className="error" role="alert">{error}</p>}
		</div>
	);
}

/** Draw it with a key that changes when the plan becomes or stops being the draft: a draft opens, any other version folds. */
export function PlanCard({ onSized, ...props }: PlanCardProps) {
	const { plan } = props;
	const [open, setOpen] = useState(plan.status === "draft");
	const [body, setBody] = useState<PlanResult>();
	const [diff, setDiff] = useState<DiffResult>();
	const card = useRef<HTMLDivElement>(null);
	const folded = useRef(false);
	const sized = useRef(onSized);
	sized.current = onSized;

	// Read when it opens, so a folded plan reads nothing; opening it again retries a read that failed.
	useEffect(() => {
		if (!open) return;
		let live = true;
		if (!body?.ok) void window.lokkit.getPlan(plan.id).then((result) => live && setBody(result));
		if (plan.basedOn && !diff?.ok) void window.lokkit.diffPlan(plan.id).then((result) => live && setDiff(result));
		return () => {
			live = false;
		};
	}, [open, plan.id]);

	useEffect(() => {
		// What the user folds or opens leaves the view where they are reading.
		const watch = new ResizeObserver(() => !folded.current && sized.current?.());
		watch.observe(card.current!);
		return () => watch.disconnect();
	}, []);

	return (
		<div ref={card}>
			<PlanCardView {...props} open={open} body={body} diff={diff} onFold={() => (folded.current = true)} onOpen={setOpen} />
		</div>
	);
}
