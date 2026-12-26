import type { Cli, UsageLimit } from "../main/policy.ts";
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
const DAY_MS = 86_400_000;

/** The limit a collapsed row shows: the 5-hour one, else the weekly one, else the first; one model's never stands in for all. */
export function glanceLimit(limits: readonly UsageLimit[]): UsageLimit | undefined {
	const whole = (window: UsageLimit["window"]) => limits.find((limit) => limit.window === window && !limit.scoped);
	return whole("5h") ?? whole("weekly") ?? limits[0];
}

export const leftWords = (left: number): string => (left <= 0 ? "Limit reached" : left < LOW ? `Low · ${left}% left` : `${left}% left`);

/** What follows "Resets": "in 2h 14m", "Monday, 8 AM" or "Jan 2, 8 AM", on the user's clock. "" with no time to come. */
export function resetWords(iso: string | undefined, now: Date, locale?: string, timeZone?: string): string {
	const date = new Date(iso ?? Number.NaN);
	const ms = date.getTime() - now.getTime();
	if (!(ms > 0)) return "";
	if (ms < DAY_MS) {
		const minutes = Math.max(1, Math.floor(ms / 60_000));
		return `in ${[[Math.floor(minutes / 60), "h"], [minutes % 60, "m"]].flatMap(([n, unit]) => (n ? [`${n}${unit}`] : [])).join(" ")}`;
	}
	const format = (options: Intl.DateTimeFormatOptions, tag = locale) => new Intl.DateTimeFormat(tag, { ...options, timeZone }).format(date);
	const day = format(ms < 6 * DAY_MS ? { weekday: "long" } : { month: "short", day: "numeric" });
	// A 24-hour clock always shows its minutes: "08" alone doesn't read as a time.
	const twelveHour = new Intl.DateTimeFormat(locale, { hour: "numeric" }).resolvedOptions().hour12;
	const time = !twelveHour ? { hour: "2-digit", minute: "2-digit" } as const : format({ minute: "numeric" }, "en-US") === "0" ? { hour: "numeric" } as const : { hour: "numeric", minute: "2-digit" } as const;
	return `${day}, ${format(time)}`;
}

/** The bar repeats the words beside it, so a screen reader skips it. `low` turns it amber: no script or inline style. */
const Bar = ({ left }: { left: number }) => <meter className="usage-bar" aria-hidden="true" min={0} max={100} low={LOW} optimum={100} value={left} />;

const Left = ({ left }: { left: number }) => <span className="usage-left" data-low={left < LOW || undefined}>{leftWords(left)}</span>;

interface UsageRowsProps {
	agents: readonly AgentUsage[];
	now: Date;
	onRetry(cli: Cli): void;
}

export function UsageRows({ agents, now, onRetry }: UsageRowsProps) {
	return (
		<section className="usage" aria-labelledby="usage-title">
			<h2 className="usage-title" id="usage-title">Usage</h2>
			<ul className="usage-list">
				{agents.map((agent) => <AgentRow key={agent.cli} agent={agent} now={now} onRetry={onRetry} />)}
			</ul>
		</section>
	);
}

function AgentRow({ agent: { cli, limits, at, failed }, now, onRetry }: { agent: AgentUsage; now: Date; onRetry(cli: Cli): void }) {
	const name = CLI_LABELS[cli];
	const glance = glanceLimit(limits ?? []);
	const updated = failed && limits && at ? ago(at, now).replace(/^(Just|Yesterday)/, (word) => word.toLowerCase()) : "";
	return (
		<li className="usage-agent" tabIndex={-1}>
			{limits && glance ? (
				<details className="usage-details">
					<summary className="usage-summary">
						<Glance name={name} limit={glance} now={now} />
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
function Glance({ name, limit, now }: { name: string; limit: UsageLimit; now: Date }) {
	const resets = resetWords(limit.resetsAt, now);
	const named = limit.window !== "5h" || limit.scoped;
	return (
		<span className="usage-row">
			<span className="usage-line">
				<span className="usage-name">{name}</span>
				<span className="usage-glance"><span className="visually-hidden">, {limit.label}, </span><Left left={limit.left} /></span>
			</span>
			<span className="usage-glance"><Bar left={limit.left} /></span>
			{(named || resets) && (
				<span className="usage-glance usage-reset">
					{named && <span className="usage-label" aria-hidden="true">{limit.label}</span>}
					{named && resets && <span aria-hidden="true"> · </span>}
					{resets && <><span className="visually-hidden">, </span>{named ? "resets" : "Resets"} {resets}</>}
				</span>
			)}
		</span>
	);
}
