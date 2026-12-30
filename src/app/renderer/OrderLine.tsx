// The order line (OrderLine.md, ADR-0042): what the user ordered a conversation to do with a plan or a Build, in
// Lokkit's words, in the worker window and on the chat's rows. Main says the phase; the line never works one out.
// `said`, `reason` and the conversation's name are plain React text: never markup, never a link (invariant 10).
import { useId, useState } from "react";
import type { OrderView } from "../main/policy.ts";
import { Icon, type IconName } from "./Icon.tsx";

export interface OrderLineProps {
	order: OrderView;
	/** The window shows the user's message beside the words; a row doesn't, as the message is right above it. */
	withSaid: boolean;
	/** Cancel order: resolves to Lokkit's refusal in words, or nothing once canceled. */
	onCancel(id: string): Promise<string | undefined>;
	/** Open conversation: closes the window, selects that conversation and resumes it if it isn't live. */
	onOpen(conversationId: string): void;
	/** Where focus goes once a button takes the line away: the selected tab, or the row's Open button. */
	focusAfter(): void;
}

const more = ([first, ...rest]: readonly string[]): string => `${first}${rest.length ? ` and ${rest.length} more` : ""}`;

/** Beside a conflict: whose code it's with and where, by what is known; a correction names neither. */
function conflictWith({ with: others = [], files = [], conversation }: OrderView): string {
	const place = [...(others.length ? [`with ${more(others)}`] : []), ...(files.length ? [`in ${more(files)}`] : [])].join(", ");
	return `${place ? `${place[0]!.toUpperCase()}${place.slice(1)}. ` : ""}Then ${conversation} checks it.`;
}

/** A phase's icon, words and the text of its own beside them, if it has one; `attention` for waits, away, dirty, held and stopped. A piece of an order for several names its branch. */
export function orderWords(order: OrderView): { icon: IconName; words: string; beside?: string; attention?: true } {
	const onBuild = order.buildId !== undefined;
	switch (order.phase) {
		case "open":
			if (onBuild) return { icon: "git-merge", words: order.group ? `Merges into ${order.branch} when it's done` : `Merges when it's done${order.branch !== undefined ? ` and you're back on ${order.branch}` : ""}` };
			return { icon: "git-merge", words: `Builds when the plan is saved${!order.merge ? "" : order.group ? `, then merges into ${order.branch}` : ", then merges when it's done"}` };
		case "away":
			return { icon: "clock", words: `Waits until you're back on ${order.branch}`, attention: true };
		case "dirty":
			return { icon: "clock", words: `Waits until the files on ${order.branch} are committed`, attention: true };
		case "place":
			return { icon: "clock", words: "Builds when another is done" };
		case "held":
			return { icon: "circle-alert", words: `Can't ${onBuild ? "merge" : "build"} until you decide`, beside: order.reason ?? "", attention: true };
		case "line":
			return { icon: "clock", words: `Next to merge into ${order.branch}`, beside: `After ${order.after}` };
		case "behind":
			return { icon: "clock", words: `Waits to merge into ${order.branch}`, beside: `After ${order.after}` };
		case "update":
			return { icon: "loader-circle", words: "Bringing it up to date", beside: `With ${order.branch}` };
		case "conflict":
			return { icon: "loader-circle", words: "Fixing a conflict before it merges", beside: conflictWith(order) };
		case "next":
			return { icon: "git-merge", words: `${order.conversation} checks it next` };
		case "checks":
			return { icon: "loader-circle", words: onBuild ? `${order.conversation} is checking it before it merges` : `${order.conversation} is checking the plan before it builds` };
		case "tests":
			return { icon: "loader-circle", words: "Lokkit is running the tests before it merges" };
		case "waits":
			return { icon: "clock", words: `Waits until you open ${order.conversation}`, beside: onBuild ? "It checks the Build there, then merges it." : "It checks the plan there, then builds it.", attention: true };
		case "stopped": {
			const reason = order.reason ?? "";
			const sentence = !reason || /[.!?…]$/.test(reason) ? reason : `${reason}.`;
			return { icon: "circle-alert", words: "Order stopped", beside: `${sentence ? `${sentence} ` : ""}${order.merge ? "Nothing was merged." : "Nothing was built."}`, attention: true };
		}
	}
}

export function OrderLine({ order, withSaid, onCancel, onOpen, focusAfter }: OrderLineProps) {
	const id = useId();
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<string>();
	const { icon, words, beside, attention } = orderWords(order);
	const said = `From your message: “${order.said}”`;
	const text = beside ?? (withSaid ? `“${order.said}”` : undefined);
	const cancel = async () => {
		// aria-disabled, not disabled, so it keeps focus: a second press does nothing.
		if (pending) return;
		setPending(true);
		setError(undefined);
		const refused = await onCancel(order.id);
		setPending(false);
		if (refused === undefined) focusAfter();
		else setError(refused);
	};
	return (
		<div className="order">
			<div className="order-line" role="status" data-phase={order.phase} data-attention={attention} title={said} aria-describedby={`${id}-said`}>
				<Icon name={icon} size="line" />
				<span className="order-words">{words}</span>
				{text !== undefined && <span className="order-beside">{text}</span>}
				<span id={`${id}-said`} className="visually-hidden">{said}</span>
				{order.phase !== "stopped" && (order.group === undefined || order.phase === "waits") && (
					<span className="order-actions">
						{order.phase === "waits" && (
							<button type="button" className="button button-quiet" onClick={() => {
								onOpen(order.conversationId);
								focusAfter();
							}}>Open conversation</button>
						)}
						{/* A piece's would end the whole order: that button is on the card (GroupCard.md). */}
						{order.group === undefined && <button type="button" className="button button-quiet" aria-disabled={pending || undefined} aria-busy={pending || undefined} onClick={() => void cancel()}>Cancel order</button>}
					</span>
				)}
			</div>
			{error !== undefined && <p className="order-error" role="alert">{error}</p>}
		</div>
	);
}
