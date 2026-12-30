// A command, edit, read or other tool call in the chat as one closed row that opens in place (Chat.md, "Chat previews
// (2026-12-27)"). The rules live in previewText.ts; this file only draws what they return. Everything an agent wrote
// stays React text (invariant 10), and no element sets a style attribute: a line's hanging indent comes from data-in.
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ChatRow } from "../main/policy.ts";
import { DiffView } from "./DiffView.tsx";
import { Icon, IconButton, type IconName } from "./Icon.tsx";
import { codePreview, indentOf, previewOf, visible, type PreviewBlock } from "./previewText.ts";

/** How long "Copied" shows after a copy. */
const COPIED_MS = 1600;

/** A tool's icon, by the tool's own name; one Lokkit has none for is a wrench beside its name (D9). */
export function toolIcon(name: string): IconName {
	switch (name) {
		case "Read": return "file";
		case "Edit": case "Write": case "NotebookEdit": return "pencil";
		case "Bash": case "Shell": return "square-terminal";
		default: return "wrench";
	}
}

/**
 * Puts `text` on the clipboard from a click. The async Clipboard API is refused (main.ts refuses every permission), so a
 * one-time `copy` listener fills the event that the copy command fires. The only execCommand in src/app.
 * ponytail: execCommand is deprecated on the web; if Electron drops it, the replacement is a checked main-process
 * channel, which loosens a deliberate rule and needs Peter's approval first.
 */
export function copyText(text: string): boolean {
	let set = false;
	const onCopy = (event: ClipboardEvent) => {
		event.preventDefault();
		if (event.clipboardData) {
			event.clipboardData.setData("text/plain", text);
			set = true;
		}
	};
	document.addEventListener("copy", onCopy);
	try {
		return document.execCommand("copy") && set;
	} catch {
		return false;
	} finally {
		document.removeEventListener("copy", onCopy);
	}
}

/** D16: the transcript's following, told when a row opens or shows all its lines. Outside a Transcript it does nothing. */
export const Following = createContext<{ opened(): void }>({ opened: () => {} });

/**
 * After the user opens a row or shows all its lines, once the new height is laid out, tell the transcript. Never on
 * mount: a plan's code starts open (D14) inside the same commit as the transcript's own follow, which must win.
 */
export function useOpened(open: boolean) {
	const { opened } = useContext(Following);
	const mounted = useRef(false);
	useLayoutEffect(() => {
		if (mounted.current && open) opened();
		mounted.current = true;
	}, [open]);
}

/** A row's one status region: a Copy inside it says "Copied" there, once. */
const Said = createContext<(() => void) | null>(null);

/** A quiet icon button named per the Copy table; "Copied" with a check for 1.6 s, or "Couldn't copy" with the icon kept. */
export function CopyButton({ name, text }: { name: string; text: string }) {
	const [done, setDone] = useState<"copied" | "failed" | null>(null);
	const [own, setOwn] = useState(0);
	const say = useContext(Said);
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
	useEffect(() => () => clearTimeout(timer.current), []);
	const copy = () => {
		const ok = copyText(text);
		setDone(ok ? "copied" : "failed");
		if (ok) {
			if (say) say();
			else setOwn((n) => n + 1);
		}
		clearTimeout(timer.current);
		timer.current = setTimeout(() => setDone(null), COPIED_MS);
	};
	const button = <IconButton icon={done === "copied" ? "check" : "copy"} name={done === "copied" ? "Copied" : done === "failed" ? "Couldn't copy" : name}
		{...(done === "copied" ? { className: "preview-copied" } : {})} onClick={copy} />;
	if (say) return button;
	return <>{button}<span className="visually-hidden" role="status">{own > 0 && done === "copied" && <span key={own}>Copied</span>}</span></>;
}

/** One part of an open row: an optional label with its own Copy, then wrapping lines or a diff, then "Show all N lines". */
export function Block(block: PreviewBlock) {
	const [all, setAll] = useState(false);
	useOpened(all);
	const tail = "lines" in block && block.tail === true;
	const items: readonly unknown[] = "diff" in block ? block.diff : block.lines;
	const shown = all ? { lines: items, total: items.length, cut: false } : visible(items, tail);
	const more = shown.cut && (
		<button type="button" className={tail ? "preview-more preview-more-top" : "preview-more"} onClick={() => setAll(true)}>{`Show all ${shown.total} lines`}</button>
	);
	return (
		<div className="preview-block">
			{(block.label !== undefined || (tail && more)) && (
				<div className="preview-label">
					<span>{block.label}</span>
					{tail && more}
					{block.copy && <CopyButton name={block.copy.name} text={block.copy.text} />}
				</div>
			)}
			<div className="preview-body">
				{"diff" in block
					? <DiffView lines={shown.lines as typeof block.diff} />
					: (shown.lines as string[]).map((line, i) => <div key={i} className="preview-l"><code data-in={indentOf(line)}>{line}</code></div>)}
				{"diff" in block && block.truncated && <div className="preview-l preview-note"><code>… truncated</code></div>}
			</div>
			{!tail && more}
		</div>
	);
}

/** A tool call as a preview row: closed at first, a failed one too (D1); open, its blocks; Copy always in view (D9). `ran`: false for a file's changes that no tool made, which show no result. */
export function ToolPreview({ row, ran = true }: { row: Extract<ChatRow, { kind: "tool" }>; ran?: boolean }) {
	const [open, setOpen] = useState(false);
	const [lineCut, setLineCut] = useState(false);
	useOpened(open);
	const [said, setSaid] = useState(0);
	const line = useRef<HTMLSpanElement>(null);
	const icon = toolIcon(row.name);
	// A row is replaced whole when it changes, so this runs once per text, never on an unrelated render.
	const data = useMemo(() => previewOf(row, icon, lineCut), [row, icon, lineCut]);
	const toggle = () => {
		// The Command block also shows when the closed line is visibly cut at the moment it opens.
		if (!open && line.current) setLineCut(line.current.scrollWidth > line.current.clientWidth);
		setOpen(!open);
	};
	return (
		<Said.Provider value={() => setSaid((n) => n + 1)}>
			<div className="preview" data-open={open}>
				<div className="preview-head">
					<button type="button" className="preview-line" aria-expanded={open} onClick={toggle}>
						<Icon name={icon} size="line" />
						<span className={icon === "wrench" ? "preview-name" : "visually-hidden"}>{row.name}</span>
						<span className="preview-text" ref={line}>{data.line}</span>
						<span className="preview-meta">
							{data.meta && data.meta.plus > 0 && <span className="preview-plus">{`+${data.meta.plus}`}</span>}
							{data.meta && data.meta.minus > 0 && <span className="preview-minus">{`−${data.meta.minus}`}</span>}
							{!ran ? null : row.state === "ok" ? <><Icon name="check" size="line" /><span className="visually-hidden">ok</span></>
								: <span className={row.state === "failed" ? "preview-failed" : undefined}>{row.state}</span>}
							<span className="preview-chevron"><Icon name="chevron-down" size="line" /></span>
						</span>
					</button>
					{data.copy && <CopyButton name={data.copy.name} text={data.copy.text} />}
				</div>
				{open && data.blocks.map((block, i) => <Block key={i} {...block} />)}
				<span className="visually-hidden" role="status">{said > 0 && <span key={said}>Copied</span>}</span>
			</div>
		</Said.Provider>
	);
}

/**
 * Code in a reply or a plan as a preview row: closed, with its D3 line and "N lines" (open in a plan, D14). One line is
 * shown whole, with no toggle (D2). Never keyed by its text, so a block still streaming in keeps its open state.
 */
export function CodePreview({ code, open: startOpen = false }: { code: string; open?: boolean }) {
	const [open, setOpen] = useState(startOpen);
	useOpened(open);
	const [said, setSaid] = useState(0);
	const data = useMemo(() => codePreview(code), [code]);
	const copy = code === "" ? null : <CopyButton name="Copy code" text={code} />;
	return (
		<Said.Provider value={() => setSaid((n) => n + 1)}>
			<div className="preview" data-open={open && !data.whole}>
				<div className="preview-head">
					{data.whole ? (
						<div className="preview-line">
							<Icon name="code" size="line" />
							<span className="visually-hidden">Code</span>
							<span className="preview-text preview-text-whole">{data.line}</span>
						</div>
					) : (
						<button type="button" className="preview-line" aria-expanded={open} onClick={() => setOpen(!open)}>
							<Icon name="code" size="line" />
							<span className="visually-hidden">Code</span>
							<span className="preview-text">{data.line}</span>
							<span className="preview-meta">
								<span>{data.count}</span>
								<span className="preview-chevron"><Icon name="chevron-down" size="line" /></span>
							</span>
						</button>
					)}
					{copy}
				</div>
				{open && !data.whole && <Block lines={data.lines} />}
				<span className="visually-hidden" role="status">{said > 0 && <span key={said}>Copied</span>}</span>
			</div>
		</Said.Provider>
	);
}
