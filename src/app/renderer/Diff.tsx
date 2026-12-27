// The shared diff view and its Copy (docs/design/components/DiffView.md). Paths and lines are agent text: React
// text only, changed words as <mark> around text, and per-line values in data attributes, never a style attribute.
import { useEffect, useId, useState } from "react";
import type { DiffFile, DiffPart } from "./diff.ts";
import { IconButton } from "./Icon.tsx";

/** Lines per block: each block is laid out only when near the view (content-visibility). */
const BLOCK = 500;

/**
 * Puts `text` on the clipboard as plain text, from the page: `navigator.clipboard` is refused in Lokkit and
 * `copy:command` takes only fixed names (DiffView.md, "Copy"). The only way the page copies text.
 */
export function copyText(text: string, doc: Document = document): boolean {
	const put = (event: ClipboardEvent) => {
		event.preventDefault();
		event.clipboardData?.setData("text/plain", text);
	};
	doc.addEventListener("copy", put, { once: true });
	try {
		// ponytail: execCommand is deprecated on the web; if Electron drops it, the replacement is a checked
		// `copy:text` channel in main, which loosens a deliberate rule, so ask first (chat previews handoff §4.3).
		return doc.execCommand("copy");
	} catch {
		return false;
	} finally {
		doc.removeEventListener("copy", put);
	}
}

/** Copy, as a quiet icon button: "Copied" with a check, or "Couldn't copy", for 1.6 s. */
export function CopyButton({ text, name }: { text: string; name: string }) {
	const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
	const [press, setPress] = useState(0);
	useEffect(() => {
		if (state === "idle") return;
		const timer = setTimeout(() => setState("idle"), 1600);
		return () => clearTimeout(timer);
	}, [state, press]);
	return (
		<>
			<IconButton icon={state === "copied" ? "check" : "copy"} name={state === "copied" ? "Copied" : state === "failed" ? "Couldn't copy" : name}
				className="diff-copy" onClick={() => {
					setState(copyText(text) ? "copied" : "failed");
					setPress((n) => n + 1);
				}} />
			<span className="visually-hidden" role="status">{state === "copied" ? "Copied" : ""}</span>
		</>
	);
}

const SIGN = { add: "+", del: "−", ctx: " " } as const;

function Part({ part }: { part: DiffPart }) {
	if (part.kind === "gap" || part.kind === "note") {
		const words = part.kind === "gap" ? `${part.count} unchanged line${part.count === 1 ? "" : "s"}` : part.text;
		return <div className="diff-line" data-m={part.kind}><span className="diff-n" /><span className="diff-s" /><code>{words}</code></div>;
	}
	const [from, to] = part.mark ?? [0, 0];
	return (
		<div className="diff-line" data-m={part.kind}>
			<span className="diff-n">{part.n}</span>
			<span className="diff-s">{SIGN[part.kind]}</span>
			<code data-in={part.indent}>
				{part.mark ? <>{part.text.slice(0, from)}<mark>{part.text.slice(from, to)}</mark>{part.text.slice(to)}</> : part.text}
			</code>
		</div>
	);
}

/** One file of a diff as a block: its head, its lines in blocks of at most 500, and what the cut left out. */
export function DiffFileView({ file, copyName = "Copy new code" }: { file: DiffFile; copyName?: string }) {
	const heading = useId();
	const blocks: DiffPart[][] = [];
	for (let i = 0; i < file.parts.length; i += BLOCK) blocks.push(file.parts.slice(i, i + BLOCK));
	return (
		<section className="diff-file" aria-labelledby={heading}>
			<header className="diff-head">
				<h4 id={heading} className="diff-path">{file.path}</h4>
				{file.label && <span className="diff-label">{file.label}</span>}
				{file.adds !== undefined && <span className="diff-counts"><span className="diff-plus">+{file.adds}</span> <span className="diff-minus">−{file.dels}</span></span>}
				{file.copy !== undefined && <CopyButton text={file.copy} name={copyName} />}
			</header>
			{file.missing ? <p className="diff-note">Diff left out: truncated at the size limit.</p>
				: file.note ? <p className="diff-note">{file.note}</p>
				: blocks.map((block, i) => (
					<div key={i} className="diff-block" data-rows={block.length}>
						{block.map((part, j) => <Part key={j} part={part} />)}
					</div>
				))}
			{file.cut && <p className="diff-note diff-cut">Diff truncated.</p>}
		</section>
	);
}

/** A diff that couldn't be read into files: its whole text, wrapped. */
export function RawDiff({ text }: { text: string }) {
	return <pre className="diff-raw">{text}</pre>;
}
