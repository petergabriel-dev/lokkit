// The strip's fit rule and the ProjectsButton's words (ProjectTabs.md, "The fit rule"). Every number is the board's
// (boards/Main.dc.html), named here and in ProjectTabs.md. Pure: the strip page passes in its width.

/** The space kept for macOS's window buttons (`--size-window-buttons`), and in full screen, where they hide (`--space-4`). */
export const WINDOW_BUTTONS = 76;
export const WINDOW_BUTTONS_FULL_SCREEN = 16;
/** The + button's slot. */
export const ADD_SLOT = 32;
/** The ProjectsButton with words, and as the arrow alone. */
export const END_WITH_WORDS = 168;
export const END_ARROW = 48;
/** The gear's slot, at the strip's end: `--size-button` and a `--space-1` gap. */
export const GEAR_SLOT = 32;
/** `--size-tab-min` plus the `--space-1` gap. */
export const SLOT = 140;
export const GAP = 4;
/** `--size-tab-max`, and the width under which tabs are slim (strip.css's @container). */
export const TAB_MAX = 212;
export const SLIM_UNDER = 190;

export interface Fit {
	/** The tabs shown, by their index in strip order. */
	shown: number[];
	/** Each shown tab's width, at most TAB_MAX. */
	width: number;
	slim: boolean;
}

/**
 * Which tabs fit in a strip `width` px wide. `text`: the ProjectsButton has words without counting tabs that don't fit
 * (closed tabs that need the user or are working); tabs that don't fit give it words too. The first that fit are shown,
 * and the selected one always: if it isn't among them, it takes the last slot.
 */
export function fitTabs({ width, count, selected, text, fullScreen }: { width: number; count: number; selected: number; text: boolean; fullScreen: boolean }): Fit {
	const room = (words: boolean) => width - (fullScreen ? WINDOW_BUTTONS_FULL_SCREEN : WINDOW_BUTTONS) - ADD_SLOT - (words ? END_WITH_WORDS : END_ARROW) - GEAR_SLOT;
	const fits = (words: boolean) => Math.max(1, Math.floor((room(words) + GAP) / SLOT));
	const words = text || count > fits(text);
	const n = Math.min(count, fits(words));
	if (n <= 0) return { shown: [], width: 0, slim: false };
	const first = Array.from({ length: n }, (_, i) => i);
	const shown = selected >= n ? [...first.slice(0, -1), selected] : first;
	const tab = Math.floor(Math.min(TAB_MAX, (room(words) - GAP * (n - 1)) / n));
	return { shown, width: tab, slim: tab < SLIM_UNDER };
}

export interface Summary {
	/** Projects out of sight that need the user: tabs that don't fit, and closed tabs. */
	needs: number;
	/** Open tabs that don't fit. */
	more: number;
	/** Closed tabs still working. */
	background: number;
}

/** The ProjectsButton's words: the needs pill, the rest ("2 more · 1 working in background"), and its accessible name. */
export function projectsSummary({ needs, more, background }: Summary): { needs: string; words: string; name: string } {
	const pill = needs ? `${needs} ${needs === 1 ? "needs" : "need"} you` : "";
	const rest = [more ? `${more} more` : "", background ? `${background} working in background` : ""].filter(Boolean);
	return { needs: pill, words: rest.join(" · "), name: ["Projects", pill, ...rest].filter(Boolean).join(", ") };
}
