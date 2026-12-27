// One file's diff, as numbered, signed, wrapping lines (Chat.md, "Chat previews"). It knows nothing of a chat row, so
// Build Review can reuse it. Every part is agent-written text and stays text: a changed word is a <mark> around a
// slice of it, never built HTML (invariant 10).
import type { DiffLine } from "./previewText.ts";

export function DiffView({ lines }: { lines: readonly DiffLine[] }) {
	return (
		<div className="diff">
			{lines.map((line, i) => (
				<div key={i} className="diff-l" data-m={line.kind}>
					<span className="diff-n">{line.n ?? ""}</span>
					<span className="diff-s">{line.sign}</span>
					<code data-in={line.indent}>
						{line.mark ? <>{line.text.slice(0, line.mark[0])}<mark>{line.text.slice(line.mark[0], line.mark[1])}</mark>{line.text.slice(line.mark[1])}</> : line.text}
					</code>
				</div>
			))}
		</div>
	);
}
