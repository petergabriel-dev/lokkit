// Home's work rows (M9b, Chat.md "WorkRow" and "ApproveBuildCard"): a Build's or a planner's state in
// Lokkit's words, with buttons that only open things, a planner's pending question as the same
// QuestionCard its thread shows, and the Approve Build card. Merge, Discard, Resume and Approve revision
// stay in the Build's own panel, its review and the Plans pane (invariants 1 and 4).
// Agent text (titles, labels, questions, previews) is plain React text: never markup, never a link (invariant 10).
import type { Cli, ProjectStateView } from "../main/policy.ts";
import { QuestionCard } from "./Chat.tsx";
import { BUILD_STATE_WORDS } from "./labels.ts";
import { ApproveBuild, type BuildChoice } from "./PlansPane.tsx";
import type { PlannerState, WorkItem } from "./work.ts";

export const PLANNER_STATE_WORDS: Readonly<Record<PlannerState, string>> = {
	planning: "Planning…", asking: "Asking you", replied: "Replied", idle: "Idle", ended: "Ended", closed: "Closed",
};

export interface WorkRowProps {
	item: WorkItem;
	connected: readonly Cli[];
	models?: ProjectStateView["models"];
	/** The plan whose Build is starting, if any. */
	approving?: string;
	/** Why this card's approval was refused. */
	approveError?: string;
	buildCap?: string;
	/** Refused answers, by question id. */
	questionErrors?: Readonly<Record<string, string>>;
	onOpenThread(thread: string): void;
	onOpenReview(buildId: string): void;
	onOpenPlan(planId: string): void;
	/** A planner's question, answered here: its own answer, through the window's session:answer. */
	onAnswer(session: string, questionId: string, answers: Record<string, string>): void;
	onApprove(planId: string, choice: BuildChoice): void;
}

/** One work row's state in words, as its group's label says it. */
export function workStateWords(item: WorkItem): string {
	switch (item.kind) {
		case "build":
			return `${BUILD_STATE_WORDS[item.state]} · ${item.done}/${item.total}`;
		case "planner":
			return PLANNER_STATE_WORDS[item.state];
		case "approve":
			return item.record.taskCount === 1 ? "1 task" : `${item.record.taskCount} tasks`;
	}
}

const button = (label: string, onClick: () => void) => <button type="button" className="button button-small" onClick={onClick}>{label}</button>;

export function WorkRow(props: WorkRowProps) {
	const { item } = props;
	const words = workStateWords(item);
	switch (item.kind) {
		case "build":
			return (
				<div className="chat-row">
					<div className="work-card" data-mode="build" role="group" aria-label={`Build: ${item.title}, ${words}`}>
						<div className="work-line">
							<span className="mode-word">Build</span>
							<span className="work-title">{item.title}</span>
							<span className="work-state">{words}</span>
							<span className="work-actions">
								{button("Open thread", () => props.onOpenThread(item.thread))}
								{item.state === "ready to review" && button("Open review", () => props.onOpenReview(item.build))}
								{item.revision !== undefined && button("Open plan", () => props.onOpenPlan(item.revision!))}
							</span>
						</div>
					</div>
				</div>
			);
		case "planner": {
			const session = item.session;
			// A planner still starting has no thread yet; a closed one only if it was saved.
			const open = session !== null && (item.state !== "closed" || item.saved);
			return (
				<div className="chat-row">
					<div className="work-card" data-mode="plan" role="group" aria-label={`Planner: ${item.label}, ${words}`}>
						<div className="work-line">
							<span className="mode-word">Plan</span>
							<span className="work-title">{item.label}</span>
							<span className="work-state">{words}</span>
							{open && <span className="work-actions">{button("Open thread", () => props.onOpenThread(session))}</span>}
						</div>
						{item.state === "asking" && session !== null && (
							<div className="work-body">
								<p className="work-from">From {item.label}</p>
								{item.questions.map((q) => (
									<QuestionCard key={q.id} id={q.id} questions={q.questions} answers={q.answers} error={props.questionErrors?.[q.id]}
										onAnswer={(id, answers) => props.onAnswer(session, id, answers)} />
								))}
							</div>
						)}
						{item.state === "replied" && item.preview !== undefined && <p className="work-preview">{item.preview}</p>}
					</div>
				</div>
			);
		}
		case "approve":
			return (
				<div className="chat-row">
					<div className="work-card" data-mode="build" role="group" aria-label={`Build requested: ${item.title}`}>
						<div className="work-line">
							<span className="work-label">Build requested</span>
							<span className="work-title">{item.title}</span>
							<span className="work-state">{words}</span>
							<span className="work-actions">{button("Read plan", () => props.onOpenPlan(item.plan))}</span>
						</div>
						<div className="work-body">
							<ApproveBuild plan={item.record} agent={item.request.cli} models={props.models} connected={props.connected} approving={props.approving}
								error={props.approveError} buildCap={props.buildCap} onApprove={props.onApprove} />
						</div>
					</div>
				</div>
			);
	}
}
