// M11b T8 UI matrix: a draft its owner holds: pills, undo, emoji, paste, copy, IME, the preview, Enter. Run by run.sh; returns one PASS or FAIL line per check.
async page => {
  const out = [];
  const read = () => page.evaluate(() => window.draft.map((p) => (p.type === "text" ? p.text : `[${p.type}]`)).join(""));
  const field = page.locator('[role="textbox"]');
  const caretAt = (n) => page.evaluate((n) => {
    const el = document.querySelector('[role="textbox"]'); el.focus();
    // Draft position n as the Composer maps it: text by offset, a pill as one.
    let pos = 0; const sel = getSelection();
    for (const [i, node] of [...el.childNodes].entries()) {
      if (node.nodeType === 3) { if (n <= pos + node.data.length) { sel.collapse(node, n - pos); return; } pos += node.data.length; }
      else if (node.hasAttribute?.("data-pill")) { if (n <= pos) { sel.collapse(el, i); return; } pos += 1; }
      else { sel.collapse(el, i); return; }
    }
  }, n);
  const check = (name, got, want) => out.push(`${got === want ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${got === want ? "" : ` want ${JSON.stringify(want)}`}`);
  check("seed", await read(), "Use [skill] on [object] please");
  // Backspace right after the skill pill takes it whole.
  await caretAt(5); await page.waitForTimeout(30); await page.keyboard.press("Backspace");
  check("backspace pill", await read(), "Use  on [object] please");
  await page.keyboard.press("Meta+z");
  check("undo restores pill", await read(), "Use [skill] on [object] please");
  await page.keyboard.press("Meta+Shift+z");
  check("redo", await read(), "Use  on [object] please");
  await page.keyboard.press("Meta+z");
  // Delete before the object pill takes it whole.
  await caretAt(9); await page.waitForTimeout(30); await page.keyboard.press("Delete");
  check("delete pill", await read(), "Use [skill] on  please");
  await page.keyboard.press("Meta+z");
  // Typing at the end, a run as one undo step; an emoji backspaced whole.
  const end = (await page.evaluate(() => window.draft.reduce((s, p) => s + (p.type === "text" ? p.text.length : 1), 0)));
  await caretAt(end); await page.waitForTimeout(30);
  await page.keyboard.type(" now");
  await page.keyboard.insertText("👨‍👩‍👧");
  check("typed", await read(), "Use [skill] on [object] please now👨‍👩‍👧");
  await page.keyboard.press("Backspace");
  check("emoji whole", await read(), "Use [skill] on [object] please now");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("line2");
  check("shift+enter newline", await read(), "Use [skill] on [object] please now\nline2");
  // Paste: HTML is never read, plain text only, and "/review" stays text.
  await page.evaluate(() => {
    const dt = new DataTransfer(); dt.setData("text/html", "<b>BOLD</b><img src=x>"); dt.setData("text/plain", " /review @plan x");
    document.querySelector('[role="textbox"]').dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  check("paste plain only", await read(), "Use [skill] on [object] please now\nline2 /review @plan x");
  check("no pill from paste", await page.evaluate(() => window.draft.filter((p) => p.type !== "text").length), 2);
  check("no html in field", await page.evaluate(() => document.querySelector('[role="textbox"] b, [role="textbox"] img') === null), true);
  // Copy: plain text.
  const copied = await page.evaluate(() => {
    const el = document.querySelector('[role="textbox"]'); const sel = getSelection(); sel.selectAllChildren(el);
    const dt = new DataTransfer(); el.dispatchEvent(new ClipboardEvent("copy", { clipboardData: dt, bubbles: true, cancelable: true }));
    return [dt.getData("text/plain"), dt.getData("text/html")];
  });
  check("copy plain", copied[0], "Use /review on @plan M11b composer please now\nline2 /review @plan x");
  check("copy no html", copied[1], "");
  // IME: a real composition through CDP; nothing changes the draft until it commits, then it's one insert.
  const cdp = await page.context().newCDPSession(page);
  const len = await page.evaluate(() => window.draft.reduce((s, p) => s + (p.type === "text" ? p.text.length : 1), 0));
  await caretAt(len); await page.waitForTimeout(30);
  await cdp.send("Input.imeSetComposition", { text: "に", selectionStart: 1, selectionEnd: 1 });
  await cdp.send("Input.imeSetComposition", { text: "にほ", selectionStart: 2, selectionEnd: 2 });
  check("ime composing: draft untouched", (await read()).endsWith("@plan x"), true);
  await cdp.send("Input.insertText", { text: "日本" });
  await page.waitForTimeout(50);
  check("ime commit", await read(), "Use [skill] on [object] please now\nline2 /review @plan x日本");
  check("ime: field matches draft", await page.evaluate(() => document.querySelector('[role="textbox"]').textContent.endsWith("@plan x日本")), true);
  check("ime: focus kept", await page.evaluate(() => document.activeElement?.getAttribute("role")), "textbox");
  await page.keyboard.type("!");
  check("typing after ime", (await read()).endsWith("日本!"), true);
  // Preview: Enter on the object's button opens it, never sends; Escape returns focus to the button.
  const sendsBefore = await page.evaluate(() => window.sends.length);
  await page.locator(".inline-pill-open").focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(50);
  check("preview open", await page.evaluate(() => document.querySelector("dialog.snapshot-preview")?.open), true);
  check("preview focus on Close", await page.evaluate(() => document.activeElement?.textContent), "Close");
  check("enter on pill didn't send", await page.evaluate(() => window.sends.length), sendsBefore);
  check("preview text", await page.evaluate(() => document.querySelector(".snapshot-summary").textContent), "Plan p-0123456789ab: M11b composer\nStatus: active\nTasks: 9");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(50);
  check("preview closed", await page.evaluate(() => document.querySelector("dialog.snapshot-preview") === null), true);
  check("focus back on pill button", await page.evaluate(() => document.activeElement?.className), "inline-pill-open");
  // Enter in the field sends the draft as it is.
  await field.focus(); await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  check("enter sends", await page.evaluate(() => window.sends.length), sendsBefore + 1);
  check("sent draft has pills", await page.evaluate(() => window.sends.at(-1).sent.filter((p) => p.type !== "text").map((p) => p.type).join()), "skill,object");
  return out.join("\n");
}
