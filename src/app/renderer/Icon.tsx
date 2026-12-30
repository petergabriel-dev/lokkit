/*!
The icons are from Lucide (lucide-static 1.96.0).

ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

arrow-down, arrow-up, check, chevron-down, chevron-right, code, ellipsis (Feather's more-horizontal), external-link, git-branch, plus, settings, square and x come from the Feather project:

The MIT License (MIT)

Copyright (c) 2013-present Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/

// Icons for everyday controls, the button that holds one, and its tooltip (Icon.md). An icon says nothing by itself:
// a button's name, hidden text or the words beside it do.
import { useId, type ComponentProps, type ReactNode } from "react";

const PATHS = {
	// The Git pane (GitPane.md): this and git-branch, from the Git handoff.
	"arrow-down": <><path d="M12 5v14" /><path d="m19 12-7 7-7-7" /></>,
	"arrow-up": <><path d="m5 12 7-7 7 7" /><path d="M12 19V5" /></>,
	check: <path d="M20 6 9 17l-5-5" />,
	// Orders (ADR-0042): the order line's three, from the Orders handoff.
	"circle-alert": <><circle cx="12" cy="12" r="10" /><path d="M12 8v4" /><path d="M12 16h.01" /></>,
	clock: <><circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" /></>,
	"chevron-down": <path d="m6 9 6 6 6-6" />,
	"chevron-right": <path d="m9 18 6-6-6-6" />,
	code: <><path d="m16 18 6-6-6-6" /><path d="m8 6-6 6 6 6" /></>,
	copy: <><rect width="14" height="14" x="8" y="8" rx="2" ry="2" /><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" /></>,
	ellipsis: <><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /><circle cx="5" cy="12" r="1" /></>,
	// Settings (ADR-0043): this and settings, from the Settings handoff.
	"external-link": <><path d="M15 3h6v6" /><path d="M10 14 21 3" /><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /></>,
	file: <><path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z" /><path d="M14 2v5a1 1 0 0 0 1 1h5" /></>,
	folder: <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />,
	"git-branch": <><path d="M6 3v12" /><circle cx="18" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><path d="M18 9a9 9 0 0 1-9 9" /></>,
	"git-merge": <><circle cx="18" cy="18" r="3" /><circle cx="6" cy="6" r="3" /><path d="M6 21V9a9 9 0 0 0 9 9" /></>,
	hammer: <><path d="m15 12-9.373 9.373a1 1 0 0 1-3.001-3L12 9" /><path d="m18 15 4-4" /><path d="m21.5 11.5-1.914-1.914A2 2 0 0 1 19 8.172v-.344a2 2 0 0 0-.586-1.414l-1.657-1.657A6 6 0 0 0 12.516 3H9l1.243 1.243A6 6 0 0 1 12 8.485V10l2 2h1.172a2 2 0 0 1 1.414.586L18.5 14.5" /></>,
	"loader-circle": <path d="M21 12a9 9 0 1 1-6.219-8.56" />,
	"maximize-2": <><path d="M15 3h6v6" /><path d="m21 3-7 7" /><path d="m3 21 7-7" /><path d="M9 21H3v-6" /></>,
	"panel-right": <><rect width="18" height="18" x="3" y="3" rx="2" /><path d="M15 3v18" /></>,
	paperclip: <path d="m16 6-8.414 8.586a2 2 0 0 0 2.829 2.829l8.414-8.586a4 4 0 1 0-5.657-5.657l-8.379 8.551a6 6 0 1 0 8.485 8.485l8.379-8.551" />,
	pencil: <><path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" /><path d="m15 5 4 4" /></>,
	plus: <><path d="M5 12h14" /><path d="M12 5v14" /></>,
	reply: <><path d="M20 18v-2a4 4 0 0 0-4-4H4" /><path d="m9 17-5-5 5-5" /></>,
	settings: <><path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915" /><circle cx="12" cy="12" r="3" /></>,
	"square-pen": <><path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" /><path d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z" /></>,
	"square-terminal": <><path d="m7 11 2-2-2-2" /><path d="M11 13h4" /><rect width="18" height="18" x="3" y="3" rx="2" ry="2" /></>,
	square: <rect width="18" height="18" x="3" y="3" rx="2" />,
	wrench: <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z" />,
	x: <><path d="M18 6 6 18" /><path d="m6 6 12 12" /></>,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof PATHS;

/** Drawn in the text's colour: 16 px in a button, 14 px in a line or pill, 12 px when small. */
export function Icon({ name, size = "button" }: { name: IconName; size?: "button" | "line" | "small" }) {
	return (
		<svg className="icon" data-icon={name} data-size={size} aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
			{PATHS[name]}
		</svg>
	);
}

/** Chromium shows the element with this id while the pointer or the keyboard is on the button. React has no type for it. */
const interestFor = (id: string) => ({ interestfor: id });

export interface IconButtonProps extends Omit<ComponentProps<"button">, "name" | "aria-label" | "children"> {
	icon: IconName;
	/** What the button does, or what is happening: its accessible name, and its tooltip. */
	name: string;
	/** The tooltip, where the name says more than the row beside it needs: "More". */
	tip?: string;
	/** Its keys, after the name in the tooltip and nowhere else. */
	shortcut?: string;
	tone?: "quiet" | "primary";
	round?: boolean;
	small?: boolean;
}

export function IconButton({ icon, name, tip = name, shortcut, tone = "quiet", round, small, className, ...rest }: IconButtonProps) {
	const id = useId();
	return (
		<>
			<button type="button" {...rest} {...interestFor(id)} aria-label={name}
				className={["button", `button-${tone}`, "button-icon", small && "button-small", round && "button-round", className].filter(Boolean).join(" ")}>
				<Icon name={icon} size={small ? "small" : "button"} />
			</button>
			{/* Beside the button, never in it: a click on the tooltip isn't a click on the button. */}
			<span id={id} popover="hint" className="tooltip" aria-hidden="true">{shortcut ? `${tip} ${shortcut}` : tip}</span>
		</>
	);
}

/**
 * Escape hides an open tooltip and does nothing else: the field would stop the agent, and a dialog would close. The next
 * one does what it always does. An Escape that ends an IME composition is the IME's.
 */
export function onTooltipKey(event: Pick<KeyboardEvent, "key" | "isComposing" | "preventDefault" | "stopImmediatePropagation">, tooltip = () => document.querySelector<HTMLElement>(".tooltip:popover-open")) {
	if (event.key !== "Escape" || event.isComposing) return;
	const open = tooltip();
	if (!open) return;
	event.preventDefault();
	event.stopImmediatePropagation();
	open.hidePopover();
}

// The window's own, in the capture phase: before the field, React and a dialog see the key.
globalThis.window?.addEventListener("keydown", onTooltipKey, true);
