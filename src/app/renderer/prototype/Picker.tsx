// ponytail: plan B's prototype harness (task 1), removed in task 11. The picker spec's wiring, written
// with React state. Deviations from its contract: nothing remounts on a switch and there's no replay,
// because remounting would drop live terminals; ←/→ work only while focus is in the picker, so the
// Plans tabs keep them.
import { useEffect, useLayoutEffect, useRef, useState } from "react";

const DIRECTIONS = ["Ledger", "Studio", "Signal"] as const;

function apply(index: number): void {
	document.documentElement.dataset.direction = DIRECTIONS[index]!.toLowerCase();
}

const fromUrl = Number.parseInt(new URLSearchParams(location.search).get("v") ?? "", 10);
const initial = fromUrl >= 1 && fromUrl <= DIRECTIONS.length ? fromUrl - 1 : 0;
// Before the app renders, so the first terminal is created with this direction's tokens.
apply(initial);

export function Picker() {
	const [current, setCurrent] = useState(initial);
	const [ready, setReady] = useState(false);
	const at = useRef(initial);
	const nav = useRef<HTMLElement>(null);
	const highlight = useRef<HTMLSpanElement>(null);
	const items = useRef<(HTMLButtonElement | null)[]>([]);

	const choose = (index: number) => {
		if (index < 0 || index >= DIRECTIONS.length) return;
		at.current = index;
		setCurrent(index);
		apply(index);
		const url = new URL(location.href);
		url.searchParams.set("v", String(index + 1));
		history.replaceState(null, "", url);
		// Open terminals read their theme again; nothing remounts, so no buffer is lost.
		window.dispatchEvent(new Event("lokkit:tokens"));
	};

	useLayoutEffect(() => {
		const move = () => {
			const item = items.current[current];
			if (!item || !highlight.current) return;
			highlight.current.style.width = `${item.offsetWidth}px`;
			highlight.current.style.transform = `translateX(${item.offsetLeft}px)`;
		};
		move();
		window.addEventListener("resize", move);
		return () => window.removeEventListener("resize", move);
	}, [current]);

	// The slide is enabled only after first paint, so load doesn't animate.
	useEffect(() => {
		let inner = 0;
		const outer = requestAnimationFrame(() => {
			inner = requestAnimationFrame(() => setReady(true));
		});
		return () => {
			cancelAnimationFrame(outer);
			cancelAnimationFrame(inner);
		};
	}, []);

	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
			const target = event.target instanceof HTMLElement ? event.target : null;
			if (target && nav.current?.contains(target) && (event.key === "ArrowRight" || event.key === "ArrowLeft")) {
				event.preventDefault();
				const step = event.key === "ArrowRight" ? 1 : DIRECTIONS.length - 1;
				const next = (at.current + step) % DIRECTIONS.length;
				choose(next);
				items.current[next]?.focus();
				return;
			}
			// xterm takes keys through a textarea, so typing in a terminal never switches.
			if (target && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable)) return;
			const number = Number.parseInt(event.key, 10);
			if (number >= 1 && number <= DIRECTIONS.length) choose(number - 1);
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, []);

	return (
		<nav className="proto-picker" aria-label="Prototype variants" ref={nav} data-ready={ready ? "" : undefined}>
			<span className="proto-picker-highlight" aria-hidden="true" ref={highlight} />
			{DIRECTIONS.map((name, index) => (
				<button key={name} type="button" className="proto-picker-item" ref={(item) => { items.current[index] = item; }}
					data-active={index === current ? "" : undefined} aria-current={index === current ? "true" : undefined}
					onClick={() => choose(index)}>
					{name}
				</button>
			))}
		</nav>
	);
}
