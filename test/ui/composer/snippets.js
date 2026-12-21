// M11c T6 UI matrix: snippets and commands in the / list: insert as one undoable edit, mid-text, shared names, stale snippets, pointer, commands run once, refused, with arguments, cancelled, in flight. Run by run.sh; returns one PASS or FAIL line per check.
async page => {
  const out = [];
  const check = (name, got, want) => out.push(`${got === want ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${got === want ? "" : ` want ${JSON.stringify(want)}`}`);
  const read = () => page.evaluate(() => { const el = document.querySelector('[role="textbox"]'); return [...el.childNodes].map((n) => n.nodeType === 3 ? n.data : n.hasAttribute?.("data-pill") ? `[${n.textContent}]` : "").join(""); });
  const headings = () => page.evaluate(() => [...document.querySelectorAll(".mention-heading")].map((h) => h.textContent).join("|"));
  const listOpen = () => page.evaluate(() => !!document.querySelector(".mention-list"));
  const status = () => page.evaluate(() => document.querySelector('.chat-composer [role="status"]').textContent);
  const active = () => page.evaluate(() => { const id = document.querySelector('[role="textbox"]').getAttribute("aria-activedescendant"); return id ? document.getElementById(id)?.getAttribute("aria-label") ?? "?" : null; });
  const errorLine = () => page.evaluate(() => document.querySelector(".chat-composer-line.error")?.textContent ?? null);
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute("role"));
  const wait = (ms = 80) => page.waitForTimeout(ms);
  const clear = async () => { await page.keyboard.press("Meta+a"); await page.keyboard.press("Backspace"); await wait(30); };
  await page.locator('[role="textbox"]').click();
  // The four groups, in order.
  await page.keyboard.type("/");
  await wait();
  check("/ groups", await headings(), "Snippets|Claude Code commands|Skills|Actions");
  // A snippet by Enter: its text in place of the token, plain text, nothing opened or sent.
  await page.keyboard.type("stand");
  await wait();
  check("one match", await status(), "1 match");
  await page.keyboard.press("Enter");
  await wait();
  check("snippet inserted", await read(), "Yesterday:\nToday: /review @plan x");
  check("no list on its @ or /", await listOpen(), false);
  check("no pill from it", await page.evaluate(() => document.querySelectorAll("[data-pill]").length), 0);
  check("insert announced", await status(), "Inserted Daily standup.");
  check("nothing sent", await page.evaluate(() => window.sends.length), 0);
  // One undo brings the token back; redo inserts again.
  await page.keyboard.press("Meta+z");
  await wait(30);
  check("undo restores token", await read(), "/stand");
  await page.keyboard.press("Meta+Shift+z");
  await wait(30);
  check("redo inserts again", await read(), "Yesterday:\nToday: /review @plan x");
  // Mid-text: only the token goes.
  await clear();
  await page.keyboard.type("A  B");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("/dai");
  await wait();
  await page.keyboard.press("Enter");
  await wait();
  check("mid-text insert", await read(), "A Yesterday:\nToday: /review @plan x B");
  // A shared name: no active option, the line says why, Enter neither picks nor sends.
  await clear();
  await page.keyboard.type("/rev");
  await wait();
  check("shared: no active option", await active(), null);
  check("shared line", await page.evaluate(() => [...document.querySelectorAll(".mention-line")].at(-1)?.textContent), "3 items are named review. Choose one with ↑ or ↓.");
  check("shared announced", await status(), "3 matches 3 items are named review. Choose one with ↑ or ↓.");
  await page.keyboard.press("Enter");
  await wait(30);
  check("shared: Enter does nothing", await read(), "/rev");
  check("shared: Enter didn't send", await page.evaluate(() => window.sends.length), 0);
  await page.keyboard.press("ArrowDown");
  check("↓ to the first", await active(), "review, snippet");
  await page.keyboard.press("Enter");
  await wait();
  check("snippet picked after moving", await read(), "Please review this carefully.");
  // ↑ with none active goes to the last option.
  await clear();
  await page.keyboard.type("/rev");
  await wait();
  await page.keyboard.press("ArrowUp");
  check("↑ to the last", await active(), "review, project skill, .claude/skills/review");
  await page.keyboard.press("Escape");
  // Changed outside Lokkit after the list opened: nothing inserted, the draft kept.
  await clear();
  await page.keyboard.type("/rev");
  await wait();
  await page.keyboard.press("ArrowDown");
  await page.evaluate(() => { window.snippetRevision.review = "c".repeat(32); });
  await page.keyboard.press("Enter");
  await wait();
  check("stale snippet: error", await errorLine(), "review was deleted or changed. Open the list again.");
  check("stale snippet: draft kept", await read(), "/rev");
  await page.evaluate(() => { delete window.snippetRevision.review; });
  // Pointer pick.
  await clear();
  await page.keyboard.type("/dai");
  await wait();
  await page.locator(".mention-option", { hasText: "Daily standup" }).click();
  await wait();
  check("pointer pick", await read(), "Yesterday:\nToday: /review @plan x");
  check("focus stays in field", await focused(), "textbox");
  // A command with no arguments runs at once; only its token goes.
  await clear();
  await page.keyboard.type("keep /cont");
  await wait();
  check("command option", await active(), "/context, Claude Code command, Show how much of the context window this conversation uses.");
  await page.keyboard.press("Enter");
  await wait();
  check("ran once", JSON.stringify(await page.evaluate(() => window.commandsRun)), '[{"id":"claude.context","args":{}}]');
  check("token consumed only", await read(), "keep ");
  check("run announced", await status(), "Ran /context.");
  check("command not sent", await page.evaluate(() => window.sends.length), 0);
  // Refused: the server's words; the draft and token stay.
  await page.evaluate(() => { window.commandAnswer = { ok: false, error: "Commands run when Claude Code is idle. Nothing ran." }; });
  await page.keyboard.type("/cont");
  await wait();
  await page.keyboard.press("Enter");
  await wait();
  check("refused: error line", await errorLine(), "Commands run when Claude Code is idle. Nothing ran.");
  check("refused: draft kept", await read(), "keep /cont");
  // Cancelled at the native dialog: nothing shown, draft kept.
  await page.evaluate(() => { window.commandAnswer = { ok: false, error: "Canceled. Nothing ran.", canceled: true }; });
  await page.keyboard.press("Backspace");
  await page.keyboard.type("t");
  await wait();
  await page.keyboard.press("Enter");
  await wait();
  check("canceled: no error", await errorLine(), null);
  check("canceled: draft kept", await read(), "keep /cont");
  await page.evaluate(() => { window.commandAnswer = { ok: true }; });
  // Arguments: the CommandPrompt; Run sends them once, focus comes back to the field.
  await clear();
  await page.keyboard.type("x /comp");
  await wait();
  await page.keyboard.press("Enter");
  await wait();
  check("prompt open", await page.evaluate(() => document.querySelector("dialog.command-prompt[open] .dialog-title")?.textContent), "Run /compact");
  check("prompt focus on field", await page.evaluate(() => document.activeElement?.className), "dialog-input");
  await page.keyboard.type("Keep the names");
  await page.keyboard.press("Enter");
  await wait();
  check("prompt ran with args", JSON.stringify(await page.evaluate(() => window.commandsRun.at(-1))), '{"id":"claude.compact","args":{"instructions":"Keep the names"}}');
  check("prompt closed", await page.evaluate(() => !!document.querySelector("dialog.command-prompt")), false);
  check("prompt: token consumed", await read(), "x ");
  check("focus back in field", await focused(), "textbox");
  // Cancel: nothing ran, the draft and token kept, focus back.
  const before = await page.evaluate(() => window.commandsRun.length);
  await page.keyboard.type("/comp");
  await wait();
  await page.keyboard.press("Enter");
  await wait();
  await page.keyboard.press("Escape");
  await wait();
  check("prompt cancel: nothing ran", await page.evaluate(() => window.commandsRun.length), before);
  check("prompt cancel: draft kept", await read(), "x /comp");
  check("prompt cancel: focus back", await focused(), "textbox");
  // A refusal inside the prompt keeps it open with the values.
  await page.evaluate(() => { window.commandAnswer = { ok: false, error: "Claude Code can't run that command here. Nothing ran." }; });
  await page.keyboard.press("Backspace");
  await page.keyboard.type("p");
  await wait();
  await page.keyboard.press("Enter");
  await wait();
  await page.keyboard.type("Keep");
  await page.keyboard.press("Enter");
  await wait();
  check("prompt refusal shown", await page.evaluate(() => document.querySelector("dialog.command-prompt [role=alert]")?.textContent), "Claude Code can't run that command here. Nothing ran.");
  check("prompt values kept", await page.evaluate(() => document.querySelector("dialog.command-prompt input").value), "Keep");
  await page.keyboard.press("Escape");
  await wait();
  await page.evaluate(() => { window.commandAnswer = { ok: true }; });
  // In flight: the list closes, and Enter neither picks again nor sends until it settles.
  await clear();
  await page.evaluate(() => { window.holdCommand = true; });
  await page.keyboard.type("/cont");
  await wait();
  const runs = await page.evaluate(() => window.commandsRun.length);
  await page.keyboard.press("Enter");
  await wait(30);
  check("in flight: list closed", await listOpen(), false);
  await page.keyboard.press("Enter");
  await wait(30);
  check("in flight: one run", await page.evaluate(() => window.commandsRun.length), runs + 1);
  check("in flight: nothing sent", await page.evaluate(() => window.sends.length), 0);
  await page.evaluate(() => window.releaseCommand());
  await wait();
  check("settled: token consumed", await read(), "");
  await page.evaluate(() => { window.holdCommand = false; });
  return out.join("\n");
}
