// M11c T7 UI matrix: Save as Snippet (selection, whole draft, pills only, the / action) and the SnippetsDialog: list, editor,
// rename, Back and the discard guard, Cancel, delete (cancelled and confirmed), conflicts (Reload, Save a Copy, deleted), duplicates.
// Run by run.sh on ?dialog; returns one PASS or FAIL line per check.
async page => {
  const out = [];
  const check = (name, got, want) => out.push(`${got === want ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${got === want ? "" : ` want ${JSON.stringify(want)}`}`);
  const wait = (ms = 60) => page.waitForTimeout(ms);
  const draftText = () => page.evaluate(() => window.draft.map((p) => (p.type === "text" ? p.text : `[${p.type}]`)).join(""));
  const open = () => page.evaluate(() => !!document.querySelector("dialog.snippets-dialog[open]"));
  const title = () => page.evaluate(() => document.querySelector("dialog.snippets-dialog .dialog-title")?.textContent ?? null);
  const nameValue = () => page.evaluate(() => document.querySelector("dialog.snippets-dialog input.dialog-input")?.value ?? null);
  const textValue = () => page.evaluate(() => document.querySelector("dialog.snippets-dialog textarea")?.value ?? null);
  const rows = () => page.evaluate(() => [...document.querySelectorAll("dialog.snippets-dialog .snippets-row")].map((r) => r.textContent).join("|"));
  const focused = () => page.evaluate(() => document.activeElement?.textContent || document.activeElement?.className || document.activeElement?.tagName);
  const button = (label) => page.locator("dialog.snippets-dialog button", { hasText: new RegExp(`^${label}$`) });
  const store = () => page.evaluate(() => JSON.stringify([...window.store].map(([n, s]) => [n, s.text])));
  const seed = await draftText();
  check("seed", seed, "Use [skill] on [object] please");
  // Selection: only the selected text, as text.
  await page.locator('[role="textbox"]').click({ position: { x: 4, y: 4 } });
  await page.evaluate(() => {
    const el = document.querySelector('[role="textbox"]');
    const last = [...el.childNodes].filter((n) => n.nodeType === 3).at(-1);
    const range = document.createRange(); range.setStart(last, 1); range.setEnd(last, 7);
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
  });
  await wait();
  await page.evaluate(() => window.menu("save-snippet"));
  await wait();
  check("quick-save opens the editor", await title(), "New Snippet");
  check("selection only", await textValue(), "please");
  check("name empty, focused", [await nameValue(), await page.evaluate(() => document.activeElement?.className)].join(","), ",dialog-input");
  check("draft untouched", await draftText(), seed);
  await button("Cancel").click();
  await wait();
  check("quick Cancel closes", await open(), false);
  // Whole draft when nothing is selected; pills and their words left out.
  await page.evaluate(() => { const el = document.querySelector('[role="textbox"]'); el.focus(); getSelection().collapse(el, el.childNodes.length - 1); });
  await wait();
  await page.evaluate(() => window.menu("save-snippet"));
  await wait();
  check("whole draft, no pills", await textValue(), "Use  on  please");
  // Quick-save: a name, Save; the editor stays on it; the draft stays.
  await page.locator("dialog.snippets-dialog input.dialog-input").fill("From draft");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await wait();
  check("saved once", await store(), '[["standup","Yesterday:\\nToday:"],["From draft","Use  on  please"]]');
  check("editor on it", await title(), "From draft");
  check("draft still untouched", await draftText(), seed);
  await button("Cancel").click();
  await wait();
  // Pills only: no text, Save off.
  await page.evaluate(() => window.setDraft([window.draft[1]]));
  await wait();
  await page.evaluate(() => window.menu("save-snippet"));
  await wait();
  check("pills only: empty text", await textValue(), "");
  await page.locator("dialog.snippets-dialog input.dialog-input").fill("x");
  check("pills only: Save off", await button("Save").isDisabled(), true);
  // Reopen with unsaved edits: the guard, then the new request.
  await page.evaluate(() => window.setDraft([{ type: "text", text: "fresh text" }]));
  await page.evaluate(() => window.menu("save-snippet"));
  await wait();
  check("reopen guard", await page.evaluate(() => document.querySelector(".snippets-guard-question")?.textContent), "Discard your changes to x?");
  check("Keep Editing focused", await focused(), "Keep Editing");
  await button("Discard").click();
  await wait();
  check("reopened on new text", await textValue(), "fresh text");
  await button("Cancel").click();
  await wait();
  // The / action: its token goes, the editor opens on the rest.
  await page.evaluate(() => window.setDraft([{ type: "text", text: "Ship it " }]));
  await page.locator('[role="textbox"]').click({ position: { x: 4, y: 4 } });
  await page.keyboard.press("End");
  await page.keyboard.type("/save");
  await wait();
  await page.keyboard.press("Enter");
  await wait();
  check("/ action opens editor", await textValue(), "Ship it ");
  await button("Cancel").click();
  await wait();
  // The list: fresh, sorted, the folder, Not loaded, Show in Finder.
  await page.evaluate(() => window.menu("snippets"));
  await wait();
  check("list title", await title(), "Snippets");
  check("rows sorted", await rows(), "From draft|standup");
  check("first row focused", await focused(), "From draft");
  check("folder", await page.evaluate(() => document.querySelector(".snippets-folder .snippets-path")?.textContent), "Saved in /Users/me/Library/Application Support/Lokkit/snippets");
  check("not loaded", await page.evaluate(() => document.querySelector(".snippets-skipped")?.textContent), "notes.md~ Its name has characters Lokkit doesn't use.");
  await button("Show in Finder").click();
  await wait();
  check("revealed", await page.evaluate(() => window.revealed), 1);
  // Open, rename and save.
  await page.locator(".snippets-row", { hasText: "standup" }).click();
  await wait();
  check("editor title", await title(), "standup");
  check("its text", await textValue(), "Yesterday:\nToday:");
  check("Save off until changed", await button("Save").isDisabled(), true);
  await page.locator("dialog.snippets-dialog input.dialog-input").fill("standup-2");
  await button("Save").click();
  await wait();
  check("renamed", await store(), '[["From draft","Use  on  please"],["standup-2","Yesterday:\\nToday:"]]');
  check("title follows", await title(), "standup-2");
  // Back with edits: the guard; Keep Editing keeps them; Discard goes back to the row left.
  await page.locator("dialog.snippets-dialog textarea").fill("Edited");
  await button("Back").click();
  await wait();
  check("guard on Back", await page.evaluate(() => document.querySelector(".snippets-guard-question")?.textContent), "Discard your changes to standup-2?");
  await button("Keep Editing").click();
  await wait();
  check("edits kept", await textValue(), "Edited");
  await page.keyboard.press("Escape");
  await wait();
  check("Escape goes through the guard", await page.evaluate(() => !!document.querySelector(".snippets-guard-question")), true);
  await button("Discard").click();
  await wait();
  check("back on the list", await title(), "Snippets");
  check("focus on the row left", await focused(), "standup-2");
  check("nothing saved by Discard", await store(), '[["From draft","Use  on  please"],["standup-2","Yesterday:\\nToday:"]]');
  // A name in use, in another case.
  await button("New Snippet…").click();
  await wait();
  await page.locator("dialog.snippets-dialog input.dialog-input").fill("STANDUP-2");
  await page.locator("dialog.snippets-dialog textarea").fill("dup");
  await button("Save").click();
  await wait();
  check("collision under Name", await page.evaluate(() => document.querySelector(".snippets-field-error")?.textContent), "A snippet named STANDUP-2 already exists.");
  check("Name invalid", await page.evaluate(() => document.querySelector("dialog.snippets-dialog input.dialog-input").getAttribute("aria-invalid")), "true");
  await button("Cancel").click();
  await wait();
  await button("Discard").click();
  await wait();
  // Delete: Cancel at the native dialog changes nothing; Delete removes it.
  await page.locator(".snippets-row", { hasText: "From draft" }).click();
  await wait();
  await page.evaluate(() => { window.confirmDelete = false; });
  await button("Delete…").click();
  await wait();
  check("delete cancelled: still there", await store(), '[["From draft","Use  on  please"],["standup-2","Yesterday:\\nToday:"]]');
  check("delete cancelled: still editing", await title(), "From draft");
  await page.evaluate(() => { window.confirmDelete = true; });
  await button("Delete…").click();
  await wait();
  check("deleted", await store(), '[["standup-2","Yesterday:\\nToday:"]]');
  check("back to list", await rows(), "standup-2");
  // Changed outside Lokkit: the conflict; Reload replaces your edits with the file's text.
  await page.locator(".snippets-row", { hasText: "standup-2" }).click();
  await wait();
  await page.locator("dialog.snippets-dialog textarea").fill("Mine");
  await page.evaluate(() => window.bump("standup-2", "Theirs"));
  await button("Save").click();
  await wait();
  check("conflict shown", await page.evaluate(() => document.querySelector(".snippets-conflict p")?.textContent), "standup-2 changed outside Lokkit since you opened it.");
  check("your text kept", await textValue(), "Mine");
  check("nothing overwritten", await store(), '[["standup-2","Theirs"]]');
  await button("Reload").click();
  await wait();
  check("reloaded", await textValue(), "Theirs");
  check("conflict cleared", await page.evaluate(() => !!document.querySelector(".snippets-conflict")), false);
  // Again, then Save a Copy: your text as "<name> copy".
  await page.locator("dialog.snippets-dialog textarea").fill("Mine again");
  await page.evaluate(() => window.bump("standup-2", "Theirs 2"));
  await button("Save").click();
  await wait();
  await button("Save a Copy").click();
  await wait();
  check("copy saved", await store(), '[["standup-2","Theirs 2"],["standup-2 copy","Mine again"]]');
  check("editor on the copy", await title(), "standup-2 copy");
  // Deleted outside: no Reload, Save a Copy only.
  await page.locator("dialog.snippets-dialog textarea").fill("Orphan");
  await page.evaluate(() => window.store.delete("standup-2 copy"));
  await button("Save").click();
  await wait();
  check("deleted conflict", await page.evaluate(() => document.querySelector(".snippets-conflict p")?.textContent), "standup-2 copy was deleted outside Lokkit.");
  check("no Reload", await button("Reload").count(), 0);
  await button("Save a Copy").click();
  await wait();
  check("copy of deleted: <name> copy", await store(), '[["standup-2","Theirs 2"],["standup-2 copy copy","Orphan"]]');
  // Deleted outside while the list shows: the click says so, and the message stays.
  await button("Back").click();
  await wait();
  await page.evaluate(() => window.store.delete("standup-2 copy copy"));
  await page.locator(".snippets-row", { hasText: "standup-2 copy copy" }).click();
  await wait(150);
  check("a gone snippet's click says why", await page.evaluate(() => document.querySelector("dialog.snippets-dialog [role=alert]")?.textContent), "standup-2 copy copy was deleted outside Lokkit.");
  check("and its row is gone", await rows(), "standup-2");
  await page.locator(".snippets-row").first().click();
  await wait();
  // Escape from the list closes the dialog.
  await button("Back").click();
  await wait();
  await page.keyboard.press("Escape");
  await wait();
  check("Escape closes from list", await open(), false);
  await page.evaluate(() => window.menu("snippets"));
  await wait();
  check("and it opens again", [await open(), await title()].join(), "true,Snippets");
  return out.join("\n");
}
