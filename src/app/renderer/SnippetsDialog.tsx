// M11c T7: the user's snippets (SnippetsDialog.md): one native <dialog> with a list and an editor, the
// conflict Alert and the discard guard. showModal() traps focus; Escape is Back from the editor and Close
// from the list. Every change names the revision Lokkit read, and the server refuses a stale one: Lokkit
// never overwrites a change it didn't read. Snippets are the user's text, shown as plain text (invariant 10).
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { SnippetListResult, SnippetRead, SnippetRemoved, SnippetSaved } from "../main/policy.ts";
import { changedOutside, cleanName, copyName, deletedOutside, discardQuestion, nameError, SNIPPET_HELP, SNIPPETS_EMPTY, textError } from "./snippetForm.ts";

/** What the dialog asks of the server; `window.lokkit` gives each. */
export interface SnippetsApi {
	list(): Promise<SnippetListResult>;
	read(name: string): Promise<SnippetRead>;
	create(name: string, text: string): Promise<SnippetSaved>;
	save(name: string, revision: string, text: string, newName?: string): Promise<SnippetSaved>;
	remove(name: string, revision: string): Promise<SnippetRemoved>;
	reveal(): Promise<{ ok: true } | { ok: false; error: string }>;
}

export interface SnippetsDialogProps {
	open: boolean;
	/** Save as Snippet: opens on a new snippet's editor with this text. */
	initialText?: string;
	/** A new request while open (a second Save as Snippet): goes through the discard guard. */
	request?: number;
	snippets: SnippetsApi;
	onClose(): void;
}

interface Editing {
	/** The saved snippet's name and revision; undefined for a new one. */
	saved?: { name: string; revision: string; text: string };
	name: string;
	text: string;
	/** The text a new snippet opened with: leaving it unchanged loses nothing. */
	initial: string;
	/** Opened by Save as Snippet: Cancel closes the dialog. */
	quick: boolean;
}

type Conflict = { kind: "changed" | "deleted"; name: string };
const exists = (error: string) => /^A snippet named .+ already exists\.$/.test(error);

export function SnippetsDialog({ open, initialText, request = 0, snippets, onClose }: SnippetsDialogProps) {
	const dialog = useRef<HTMLDialogElement>(null);
	const heading = useId();
	const ids = useId();
	const [list, setList] = useState<Extract<SnippetListResult, { ok: true }> | null>(null);
	const [listError, setListError] = useState<string>();
	const [editing, setEditing] = useState<Editing | null>(null);
	const [touched, setTouched] = useState({ name: false, text: false });
	const [nameTaken, setNameTaken] = useState<string>();
	const [editorError, setEditorError] = useState<string>();
	const [conflict, setConflict] = useState<Conflict | null>(null);
	const [guard, setGuard] = useState<(() => void) | null>(null);
	const [busy, setBusy] = useState(false);
	const [saving, setSaving] = useState(false);
	const focusRow = useRef<string | null>(null);
	const nameField = useRef<HTMLInputElement>(null);
	const textField = useRef<HTMLTextAreaElement>(null);
	const copy = useRef<HTMLButtonElement>(null);
	// The field an editor opens on, or goes to once the button used is gone; any other change leaves the focus alone (L5).
	const [focusOn, setFocusOn] = useState<{ field: "name" | "text" }>();
	const keep = useRef<HTMLButtonElement>(null);
	const firstRow = useRef<HTMLButtonElement>(null);
	const newButton = useRef<HTMLButtonElement>(null);

	const dirty = editing !== null && (editing.saved
		? cleanName(editing.name) !== editing.saved.name || editing.text !== editing.saved.text
		: editing.name.trim() !== "" || editing.text !== editing.initial);

	const loadList = async (focus?: string) => {
		setList(null);
		setListError(undefined);
		focusRow.current = focus ?? null;
		try {
			const result = await snippets.list();
			if (!result.ok) return setListError(result.error);
			setList({ ...result, snippets: [...result.snippets].sort((a, b) => a.name.localeCompare(b.name)) });
		} catch {
			setListError("Lokkit couldn't list your snippets.");
		}
	};
	const showList = (focus?: string) => {
		setEditing(null);
		setConflict(null);
		setGuard(null);
		void loadList(focus);
	};
	const edit = (next: Editing, field?: "name" | "text") => {
		setEditing(next);
		if (field) setFocusOn({ field });
		setTouched({ name: false, text: false });
		setNameTaken(undefined);
		setEditorError(undefined);
		setConflict(null);
		setGuard(null);
	};
	const newSnippet = (text = "", quick = false) => edit({ name: "", text, initial: text, quick }, "name");

	const lastRequest = useRef(request);
	// Opened: fresh each time; nothing is cached across opens. Only `open` opens or closes it.
	useEffect(() => {
		const element = dialog.current;
		if (!element) return;
		if (open && !element.open) {
			// This opening is the request: the effect below mustn't act on it again.
			lastRequest.current = request;
			if (initialText !== undefined) newSnippet(initialText, true);
			else showList();
			element.showModal();
		} else if (!open && element.open) {
			element.close();
			setEditing(null);
			setGuard(null);
		}
	}, [open]);
	// A second Save as Snippet while open: nothing unsaved is lost without a Discard.
	useEffect(() => {
		if (!open || request === lastRequest.current) return;
		lastRequest.current = request;
		const go = () => (initialText !== undefined ? newSnippet(initialText, true) : showList());
		if (dirty) setGuard(() => go);
		else go();
	}, [request]);

	// Focus: the Name field in the editor; the row left, else the first row, in the list; Keep Editing in the guard.
	useEffect(() => {
		if (open && focusOn) (focusOn.field === "name" ? nameField : textField).current?.focus();
	}, [focusOn, open]);
	useEffect(() => {
		if (!open || editing || !list) return;
		const name = focusRow.current;
		focusRow.current = null;
		const row = name ? dialog.current?.querySelector<HTMLButtonElement>(`button[data-snippet="${CSS.escape(name)}"]`) : null;
		(row ?? firstRow.current ?? newButton.current)?.focus();
	}, [list, editing === null, open]);
	useEffect(() => {
		if (guard) keep.current?.focus();
	}, [guard !== null]);

	const leave = (then: () => void) => (dirty ? setGuard(() => then) : then());
	const back = () => leave(() => showList(editing?.saved?.name));
	const cancel = () => leave(() => (editing?.quick ? onClose() : showList(editing?.saved?.name)));
	const escape = () => {
		if (busy) return;
		if (guard) return setGuard(null);
		if (editing) back();
		else onClose();
	};

	const open1 = async (name: string) => {
		setBusy(true);
		try {
			const result = await snippets.read(name);
			if (!result.ok) {
				// The reload clears the last error, so this one comes after it.
				return void loadList().then(() => setListError(result.error));
			}
			edit({ saved: { name: result.name, revision: result.revision, text: result.text }, name: result.name, text: result.text, initial: result.text, quick: false }, "name");
		} catch {
			setListError("Lokkit couldn't read that snippet.");
		} finally {
			setBusy(false);
		}
	};

	/** The editor now shows a saved snippet: the one just created or saved. */
	const savedAs = (name: string, revision: string, text: string, quick: boolean, field?: "text") =>
		edit({ saved: { name, revision, text }, name, text, initial: text, quick }, field);

	/** A stale save, rename or delete: the file changed or went since it was read. */
	const conflicted = async (name: string) => {
		const now = await snippets.read(name).catch(() => null);
		setConflict({ kind: now?.ok ? "changed" : "deleted", name });
	};

	const fail = (error: string) => (exists(error) ? setNameTaken(error) : setEditorError(error));

	const save = async (event: FormEvent) => {
		event.preventDefault();
		if (!editing || !canSave) return;
		const name = cleanName(editing.name);
		const { text, saved, quick } = editing;
		setSaving(true);
		setBusy(true);
		setEditorError(undefined);
		setNameTaken(undefined);
		try {
			const result = saved
				? await snippets.save(saved.name, saved.revision, text, name !== saved.name ? name : undefined)
				: await snippets.create(name, text);
			if (result.ok) return savedAs(result.name, result.revision, text, quick);
			if (result.conflict && saved) return await conflicted(saved.name);
			fail(result.error);
		} catch {
			setEditorError("Lokkit couldn't save the snippet.");
		} finally {
			setSaving(false);
			setBusy(false);
		}
	};

	const reload = async () => {
		if (!conflict) return;
		setBusy(true);
		setEditorError(undefined);
		try {
			const result = await snippets.read(conflict.name);
			if (!result.ok) {
				// Gone meanwhile: there's nothing to reload, so its button goes too.
				copy.current?.focus();
				return setConflict({ kind: "deleted", name: conflict.name });
			}
			savedAs(result.name, result.revision, result.text, editing?.quick ?? false, "text");
		} catch {
			setEditorError("Lokkit couldn't read that snippet.");
		} finally {
			setBusy(false);
		}
	};

	// Your text as a new snippet, "<name> copy", "<name> copy 2"…: never over another file.
	const saveCopy = async () => {
		if (!conflict || !editing) return;
		setBusy(true);
		setEditorError(undefined);
		try {
			const listed = await snippets.list();
			const taken = new Set(listed.ok ? listed.snippets.map((s) => s.name) : []);
			for (let tries = 0; tries < 20; tries++) {
				const name = copyName(conflict.name, taken);
				const result = await snippets.create(name, editing.text);
				if (result.ok) return savedAs(result.name, result.revision, editing.text, editing.quick, "text");
				if (!exists(result.error)) return setEditorError(result.error);
				taken.add(name);
			}
			setEditorError("Lokkit couldn't find a free name for the copy.");
		} catch {
			setEditorError("Lokkit couldn't save the copy.");
		} finally {
			setBusy(false);
		}
	};

	// Confirmed natively by the server, at the revision shown; a Cancel changes nothing.
	const remove = async () => {
		const saved = editing?.saved;
		if (!saved) return;
		setBusy(true);
		setEditorError(undefined);
		try {
			const result = await snippets.remove(saved.name, saved.revision);
			if (result.ok) return showList();
			if (result.canceled) return;
			if (result.conflict) return await conflicted(saved.name);
			setEditorError(result.error);
		} catch {
			setEditorError("Lokkit couldn't delete the snippet.");
		} finally {
			setBusy(false);
		}
	};

	const reveal = async () => {
		const result = await snippets.reveal().catch(() => ({ ok: false as const, error: "Finder couldn't open the snippets folder." }));
		setListError(result.ok ? undefined : result.error);
	};

	const nameProblem = editing ? (touched.name || editing.saved ? nameError(editing.name) : undefined) ?? nameTaken : undefined;
	const textProblem = editing && (touched.text || editing.saved || editing.text !== "") ? textError(editing.text) : undefined;
	const canSave = editing !== null && !busy && nameError(editing.name) === undefined && textError(editing.text) === undefined
		&& (!editing.saved || cleanName(editing.name) !== editing.saved.name || editing.text !== editing.saved.text);
	const title = editing ? editing.saved?.name ?? "New Snippet" : "Snippets";
	// L5: while a request is in flight a button does nothing but keeps its focus, so it's never `disabled`.
	const off = { "aria-disabled": busy || undefined };
	const idle = (then: () => void) => () => {
		if (!busy) then();
	};
	const loading = !editing && list === null && listError === undefined;

	return (
		<dialog ref={dialog} className="dialog snippets-dialog" aria-labelledby={heading} aria-busy={loading || saving || undefined} onCancel={(event) => {
			// Escape: Back from the editor (through the guard), Close from the list.
			event.preventDefault();
			escape();
		}} onClose={() => {
			// Chromium lets a page refuse only so many Escapes in a row: then one closes the dialog
			// anyway, after onCancel ran. While `open` holds it comes back as it was, so no edit is lost.
			if (!open || !dialog.current || dialog.current.open) return;
			dialog.current.showModal();
			(guard ? keep : nameField).current?.focus();
		}}>
			{!editing ? (
				<div className="dialog-form">
					<h2 id={heading} className="dialog-title">{title}</h2>
					{list && (
						<p className="snippets-folder">
							<span className="snippets-path">{`Saved in ${list.folder}`}</span>
							<button type="button" className="button button-small button-quiet" onClick={() => void reveal()}>Show in Finder</button>
						</p>
					)}
					{loading && <p className="dialog-help">Loading…</p>}
					{list && list.snippets.length === 0 && <p className="dialog-help">{SNIPPETS_EMPTY}</p>}
					{list && list.snippets.length > 0 && (
						<ul className="snippets-list" aria-label="Snippets">
							{list.snippets.map((item, i) => (
								<li key={item.name}>
									<button ref={i === 0 ? firstRow : undefined} type="button" className="snippets-row" data-snippet={item.name} {...off} onClick={idle(() => void open1(item.name))}>
										{item.name}
									</button>
								</li>
							))}
						</ul>
					)}
					{list && list.skipped.length > 0 && (
						<>
							<h3 id={`${ids}-skipped`} className="snippets-subhead">Not loaded</h3>
							<ul className="snippets-skipped" aria-labelledby={`${ids}-skipped`}>
								{list.skipped.map((skip) => (
									<li key={skip.file}><span className="snippets-path">{skip.file}</span> {skip.reason}</li>
								))}
							</ul>
						</>
					)}
					{listError && <p className="error" role="alert">{listError}</p>}
					<div className="dialog-actions">
						<button ref={newButton} type="button" className="button button-small" {...off} onClick={idle(() => newSnippet())}>New Snippet…</button>
						<button type="button" className="button button-small button-quiet" onClick={onClose}>Close</button>
					</div>
				</div>
			) : (
				<form className="dialog-form" onSubmit={(event) => void save(event)}>
					<div className="snippets-top">
						<button type="button" className="button button-small button-quiet" {...off} onClick={idle(back)}>Back</button>
					</div>
					<h2 id={heading} className="dialog-title">{title}</h2>
					{conflict && (
						<div className="dialog-warning snippets-conflict" role="alert">
							<p>{conflict.kind === "changed" ? changedOutside(conflict.name) : deletedOutside(conflict.name)}</p>
							<div className="snippets-conflict-actions">
								{conflict.kind === "changed" && <button type="button" className="button button-small" {...off} onClick={idle(() => void reload())}>Reload</button>}
								<button ref={copy} type="button" className="button button-small" {...off} onClick={idle(() => void saveCopy())}>Save a Copy</button>
							</div>
						</div>
					)}
					<label className="dialog-field">
						<span>Name</span>
						<input ref={nameField} type="text" name="snippetName" autoComplete="off" className="dialog-input" value={editing.name} readOnly={busy} spellCheck={false} autoCapitalize="off" autoCorrect="off"
							aria-invalid={nameProblem ? true : undefined} {...(nameProblem ? { "aria-describedby": `${ids}-name` } : {})}
							onChange={(event) => {
								setEditing({ ...editing, name: event.target.value });
								setTouched((t) => ({ ...t, name: true }));
								setNameTaken(undefined);
							}} />
					</label>
					{nameProblem && <p id={`${ids}-name`} className="snippets-field-error">{nameProblem}</p>}
					<label className="dialog-field">
						<span>Text</span>
						<textarea ref={textField} name="snippetText" autoComplete="off" className="dialog-input snippets-text" value={editing.text} readOnly={busy}
							aria-invalid={textProblem ? true : undefined} aria-describedby={textProblem ? `${ids}-help ${ids}-text` : `${ids}-help`}
							onChange={(event) => {
								setEditing({ ...editing, text: event.target.value });
								setTouched((t) => ({ ...t, text: true }));
							}} />
					</label>
					<p id={`${ids}-help`} className="dialog-help">{SNIPPET_HELP}</p>
					{textProblem && <p id={`${ids}-text`} className="snippets-field-error">{textProblem}</p>}
					{editorError && <p className="error" role="alert">{editorError}</p>}
					{guard ? (
						<div className="dialog-actions snippets-guard">
							<p className="snippets-guard-question" role="alert">{discardQuestion(editing.saved?.name ?? (cleanName(editing.name) || "this snippet"))}</p>
							<button ref={keep} type="button" className="button button-small" onClick={() => setGuard(null)}>Keep Editing</button>
							<button type="button" className="button button-small" onClick={() => {
								const then = guard;
								setGuard(null);
								then();
							}}>Discard</button>
						</div>
					) : (
						<div className="dialog-actions">
							{editing.saved && <button type="button" className="button button-small button-danger snippets-delete" {...off} onClick={idle(() => void remove())}>Delete…</button>}
							<button type="button" className="button button-small" {...off} onClick={idle(cancel)}>Cancel</button>
							<button type="submit" className="button button-small button-primary" aria-disabled={!canSave || undefined} aria-busy={saving || undefined}>{saving ? "Saving…" : "Save"}</button>
						</div>
					)}
				</form>
			)}
		</dialog>
	);
}
