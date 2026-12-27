import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Cli, ModelOption, UsageLimit, UsageResult } from "../main/policy.ts";
import { ago, CLI_LABELS } from "./labels.ts";

// The Usage panel (UsagePanel.md): how much of each connected agent's plan limit is left, and when it resets.

/** What the panel knows of one agent. No `limits` and not `failed`: still being read for the first time. */
export interface AgentUsage {
	cli: Cli;
	limits?: UsageLimit[];
	/** When the limits were read. */
	at?: string;
	/** The last read failed; `limits`, if any, are the ones before it. */
	failed?: boolean;
}

/** A limit under this many percent left is low. */
const LOW = 20;
export const isLow = (left: number): boolean => left < LOW;
const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
/** An agent's limits are read again after this long, whatever happens. */
const REFRESH_MS = 5 * MINUTE_MS;

/** The agent and model of the conversation in view, or the new one's; no `model`: the agent's default, which Lokkit can't name. */
export interface Using {
	cli: Cli;
	model?: Pick<ModelOption, "id" | "label">;
}

const words = (text: string) => ` ${text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(" ")} `;

/** Whether a limit holds for the model in use: an unscoped one always; a scoped one when the model's label or id has the scope's name, word for word. */
export function limitApplies(limit: UsageLimit, model?: Using["model"]): boolean {
	if (!limit.scoped) return true;
	const scope = words(limit.label.slice(limit.label.indexOf(" · ") + 3));
	return model !== undefined && scope.trim() !== "" && [model.label, model.id].some((name) => words(name).includes(scope));
}

/**
 * What a collapsed row shows. `limit`: the 5-hour one, else the weekly one, else the first; one model's never stands
 * in for all. A used-up limit takes its place, because it is what stops the work: of several, the last to reset.
 * `near`: another limit that is low, but not used up, while `limit` keeps the row, the lowest of them.
 */
export function glanceLimits(limits: readonly UsageLimit[], model?: Using["model"]): { limit?: UsageLimit; near?: UsageLimit } {
	const applying = limits.filter((limit) => limitApplies(limit, model));
	const whole = (window: UsageLimit["window"]) => limits.find((limit) => limit.window === window && !limit.scoped);
	const usual = whole("5h") ?? whole("weekly") ?? applying[0] ?? limits[0];
	const resets = (limit: UsageLimit) => Date.parse(limit.resetsAt ?? "") || 0;
	const [reached] = applying.filter((limit) => limit.left <= 0).sort((a, b) => resets(b) - resets(a));
	if (reached && reached !== usual) return { limit: reached };
	const [near] = applying.filter((limit) => limit !== usual && limit.left > 0 && limit.left < LOW).sort((a, b) => a.left - b.left);
	return { ...(usual && { limit: usual }), ...(near && { near }) };
}

export const leftWords = (left: number): string => (left <= 0 ? "Limit reached" : left < LOW ? `Low · ${left}% left` : `${left}% left`);

/** What follows "Resets": "in 2h 14m", "Monday, 8 AM" ("Mon, 8 AM" when `short`) or "Jan 2, 8 AM", on the user's clock. "" with no time to come. */
export function resetWords(iso: string | undefined, now: Date, locale?: string, timeZone?: string, short = false): string {
	const date = new Date(iso ?? Number.NaN);
	const ms = date.getTime() - now.getTime();
	if (!(ms > 0)) return "";
	if (ms < DAY_MS) {
		const minutes = Math.max(1, Math.floor(ms / 60_000));
		return `in ${[[Math.floor(minutes / 60), "h"], [minutes % 60, "m"]].flatMap(([n, unit]) => (n ? [`${n}${unit}`] : [])).join(" ")}`;
	}
	const format = (options: Intl.DateTimeFormatOptions, tag = locale) => new Intl.DateTimeFormat(tag, { ...options, timeZone }).format(date);
	const day = format(ms < 6 * DAY_MS ? { weekday: short ? "short" : "long" } : { month: "short", day: "numeric" });
	// A 24-hour clock always shows its minutes: "08" alone doesn't read as a time.
	const twelveHour = new Intl.DateTimeFormat(locale, { hour: "numeric" }).resolvedOptions().hour12;
	const time = !twelveHour ? { hour: "2-digit", minute: "2-digit" } as const : format({ minute: "numeric" }, "en-US") === "0" ? { hour: "numeric" } as const : { hour: "numeric", minute: "2-digit" } as const;
	return `${day}, ${format(time)}`;
}

/** The bar repeats the words beside it, so a screen reader skips it. `low` turns it amber: no script or inline style. */
const Bar = ({ left }: { left: number }) => <meter className="usage-bar" aria-hidden="true" min={0} max={100} low={LOW} optimum={100} value={left} />;

const Left = ({ left }: { left: number }) => <span className="usage-left" data-low={left < LOW || undefined}>{leftWords(left)}</span>;

/** One agent's limits, and when this window last asked for them. */
interface UsageRead extends Omit<AgentUsage, "cli"> {
	asked: number;
	/** How many of the agent's turns had ended by then. */
	turns: number;
}

/**
 * Whether to read an agent now, asked at each check (a minute tick, a focus, an agent connecting): at once with no
 * read yet, then at most once a minute: after 5 minutes, a turn's end, or a shown reset time that has passed since.
 * A hidden window reads nothing.
 */
export function usageDue(last: Pick<UsageRead, "asked" | "turns" | "limits" | "at"> | undefined, turns: number, now: number, visible: boolean): boolean {
	if (!visible) return false;
	if (!last) return true;
	const since = now - last.asked;
	if (since < MINUTE_MS) return false;
	const read = Date.parse(last.at ?? "");
	return since >= REFRESH_MS || turns > last.turns || (last.limits ?? []).some(({ resetsAt }) => {
		const reset = Date.parse(resetsAt ?? "");
		return read < reset && reset <= now;
	});
}

type Turns = Partial<Record<Cli, number>>;

/** The window's answers and its reads. `changed` runs when there is something new to draw. */
export function usageReads(read: (cli: Cli) => Promise<UsageResult>, changed: () => void) {
	const reads = new Map<Cli, UsageRead>();
	async function ask(cli: Cli, turns: number, now: number) {
		const own: UsageRead = { ...reads.get(cli), asked: now, turns };
		reads.set(cli, own);
		const answer = await read(cli).catch(() => ({ ok: false as const }));
		// Signed out since, or read again: this answer may be another account's, or older.
		if (reads.get(cli) !== own) return;
		if (answer.ok) Object.assign(own, { limits: answer.limits, at: answer.at, failed: false });
		else own.failed = true;
		changed();
	}
	return {
		check(connected: readonly Cli[], turns: Turns, now: number, visible: boolean) {
			for (const cli of reads.keys()) if (!connected.includes(cli)) reads.delete(cli);
			for (const cli of connected) if (usageDue(reads.get(cli), turns[cli] ?? 0, now, visible)) void ask(cli, turns[cli] ?? 0, now);
		},
		/** Try again: at once, from "Checking…". */
		retry(cli: Cli, turns: Turns, now: number) {
			reads.delete(cli);
			void ask(cli, turns[cli] ?? 0, now);
			changed();
		},
		agents: (connected: readonly Cli[]): AgentUsage[] => connected.map((cli) => ({ cli, ...reads.get(cli) })),
	};
}

/** Checks again each time the page shows: a hidden tab's page reads nothing until then. Answers its removal. */
export function whenShown(page: Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">, check: () => void): () => void {
	const shown = () => {
		if (page.visibilityState === "visible") check();
	};
	page.addEventListener("visibilitychange", shown);
	return () => page.removeEventListener("visibilitychange", shown);
}

/** What the panel and the agent pickers show: the signed-in agents' limits, and the time they are told against. */
interface Usage {
	agents: readonly AgentUsage[];
	now: Date;
	/** Try again: reads an agent at once. */
	retry(cli: Cli): void;
}

const UsageContext = createContext<Usage>({ agents: [], now: new Date(), retry: () => {} });

/** The window's usage; no agents without a provider. */
export const useUsage = (): Usage => useContext(UsageContext);

interface UsageProviderProps {
	/** The agents signed in. */
	connected: readonly Cli[];
	/** How many turns of each agent have ended in this window. */
	turns: Turns;
	children: ReactNode;
}

/**
 * Reads the limits for as long as the window shows a project, whatever is on screen. It passes `children` through, so
 * a tick or an answer redraws only what calls useUsage(), never the app around it.
 */
export function UsageProvider({ connected, turns, children }: UsageProviderProps) {
	const [now, setNow] = useState(() => new Date());
	const [reads] = useState(() => usageReads((cli) => window.lokkit.getUsage(cli), () => setNow(new Date())));
	const check = useRef(() => {});
	check.current = () => {
		reads.check(connected, turns, Date.now(), document.visibilityState === "visible");
		setNow(new Date());
	};
	useEffect(() => check.current(), [connected]);
	useEffect(() => {
		let timer = window.setTimeout(tick, MINUTE_MS);
		// Set again after each check, so a tick is never a few milliseconds short of the one-minute floor.
		function tick() {
			check.current();
			timer = window.setTimeout(tick, MINUTE_MS);
		}
		const focused = () => check.current();
		window.addEventListener("focus", focused);
		const hidden = whenShown(document, () => check.current());
		return () => {
			window.clearTimeout(timer);
			window.removeEventListener("focus", focused);
			hidden();
		};
	}, []);
	return <UsageContext value={{ agents: reads.agents(connected), now, retry: (cli) => reads.retry(cli, turns, Date.now()) }}>{children}</UsageContext>;
}

/** With no agent signed in, nothing is drawn. */
export function UsagePanel({ using }: { using?: Using }) {
	const { agents, now, retry } = useUsage();
	return agents.length ? <UsageRows agents={agents} now={now} using={using} onRetry={retry} /> : null;
}

interface UsageRowsProps {
	agents: readonly AgentUsage[];
	now: Date;
	using?: Using;
	onRetry(cli: Cli): void;
}

export function UsageRows({ agents, now, using, onRetry }: UsageRowsProps) {
	return (
		<section className="usage" aria-labelledby="usage-title">
			<h2 className="usage-title" id="usage-title">Usage</h2>
			<ul className="usage-list">
				{agents.map((agent) => <AgentRow key={agent.cli} agent={agent} now={now} model={agent.cli === using?.cli ? using.model : undefined} onRetry={onRetry} />)}
			</ul>
		</section>
	);
}

function AgentRow({ agent: { cli, limits, at, failed }, now, model, onRetry }: { agent: AgentUsage; now: Date; model?: Using["model"]; onRetry(cli: Cli): void }) {
	const name = CLI_LABELS[cli];
	const { limit: glance, near } = glanceLimits(limits ?? [], model);
	const updated = failed && limits && at ? ago(at, now).replace(/^(Just|Yesterday)/, (word) => word.toLowerCase()) : "";
	return (
		<li className="usage-agent" tabIndex={-1}>
			{limits && glance ? (
				<details className="usage-details">
					<summary className="usage-summary">
						<Glance name={name} limit={glance} near={near} now={now} />
					</summary>
					<ul className="usage-limits">
						{limits.map((limit) => {
							const resets = resetWords(limit.resetsAt, now);
							return (
								<li key={limit.label}>
									<span className="usage-line"><span className="usage-label" title={limit.label}>{limit.label}</span> <Left left={limit.left} /></span>
									<Bar left={limit.left} />
									{resets && <span className="usage-reset">Resets {resets}</span>}
								</li>
							);
						})}
					</ul>
				</details>
			) : (
				<p className="usage-plain">
					<span className="usage-name">{name}</span> <span className="usage-state">{limits ? "No limits reported" : failed ? "Couldn't read limits" : "Checking…"}</span>
				</p>
			)}
			{updated && <p className="usage-updated">Updated {updated}</p>}
			{failed && !limits && (
				<button type="button" className="button button-small usage-retry" aria-label={`Try again: ${name}`} onClick={(event) => {
					// The button goes with the failure, so the focus stays on its row.
					event.currentTarget.closest<HTMLElement>(".usage-agent")?.focus();
					onRetry(cli);
				}}>Try again</button>
			)}
		</li>
	);
}

/** A row's summary, read as "Claude Code, 5 hours, 72% left, resets in 2h 14m". Open, only the name is left: the limits are under it. */
function Glance({ name, limit, near, now }: { name: string; limit: UsageLimit; near?: UsageLimit; now: Date }) {
	const resets = resetWords(limit.resetsAt, now, undefined, undefined, true);
	return (
		<span className="usage-row">
			<span className="usage-line">
				<span className="usage-name">{name}</span>
				<span className="usage-glance"><span className="visually-hidden">, {limit.label}, </span><Left left={limit.left} /></span>
			</span>
			<span className="usage-glance"><Bar left={limit.left} /></span>
			<span className="usage-glance usage-reset">
				<span className="usage-label" aria-hidden="true">{limit.label}</span>
				{resets && <><span aria-hidden="true"> · </span><span className="visually-hidden">, </span>resets {resets}</>}
			</span>
			{near && (
				<span className="usage-glance usage-near">
					<span className="visually-hidden">, </span><span className="usage-label" title={near.label}>{near.label}</span><span className="usage-near-left">{`: ${near.left}% left`}</span>
				</span>
			)}
		</span>
	);
}
