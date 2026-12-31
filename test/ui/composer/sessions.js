// §28 L1, L22, L24, L29: the whole window on fixtures: an agent that quits by itself, End planner against ⌘W, Escape and Close, Resume and Reply after a restart. Run by run.sh; returns one PASS or FAIL line per check.
async page => {
  const HEADER = "123e4567-e89b-42d3-a456-426614174000", PLANNER = "123e4567-e89b-42d3-a456-426614174002";
  const out = [];
  const check = (name, got, want) => out.push(`${JSON.stringify(got) === JSON.stringify(want) ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(want) ? "" : ` want ${JSON.stringify(want)}`}`);
  const wait = (ms = 120) => page.waitForTimeout(ms);
  const lk = (fn, arg) => page.evaluate(fn, arg);
  const count = (name) => lk((n) => window.lk.count(n), name);
  const focus = () => lk(() => { const at = document.activeElement; return at.getAttribute("role") === "textbox" ? "field" : at === document.body ? "body" : at.ariaLabel ?? at.textContent.trim(); });
  const rows = () => lk(() => [...document.querySelectorAll(".centre main:not([hidden]) .work-card")].map((row) => row.getAttribute("aria-label")));
  const modal = page.locator("dialog.worker-modal");
  // The worker's actions are in "…" (.worker-more); they are in the page while the pane is closed, too.
  const header = () => lk(() => [...document.querySelectorAll("dialog.worker-modal .worker-more .worker-act")].map((b) => b.textContent));
  const MORE = "Details and actions";
  const act = async (name) => {
    if (!(await modal.locator(".worker-more").evaluate((p) => p.matches(":popover-open")))) { await modal.getByRole("button", { name: MORE }).focus(); await page.keyboard.press("Enter"); }
    await modal.locator(".worker-more").getByRole("button", { name }).focus();
  };
  const said = () => lk(() => [...document.querySelectorAll('dialog.worker-modal [role="status"]')].map((s) => s.textContent).filter(Boolean));
  await wait(200);

  // After a restart: the latest conversation's saved planner is one Closed row; the other conversation's isn't here.
  check("one closed row, its own", await rows(), ["Planner: Plan the header, Closed"]);
  check("nothing needs you", await page.locator(".thread-needs").count(), 0);

  // L1: resumed, then its agent quits by itself with a message half typed.
  await page.getByRole("button", { name: "Resume", exact: true }).focus();
  await page.keyboard.press("Enter");
  await wait(250);
  check("focus in the field once it runs", await focus(), "field");
  await page.keyboard.type("half typed");
  await lk((id) => window.lk.exit(id), HEADER);
  await wait();
  const centre = page.locator(".centre main:not([hidden])");
  check("ended, with Resume at once", [await centre.locator(".panel-status").textContent(), await centre.locator(".chat-composer-ended").textContent()], [" · ended", "This conversation has ended.Resume"]);
  // L46: the focus and its ring stay on the field, read-only now: no key changes the draft, sends or resumes. Tab goes on to Resume.
  const input = centre.getByRole("textbox");
  const ring = () => centre.locator(".chat-composer").evaluate((el) => getComputedStyle(el).outlineStyle);
  check("ended while typing: focus and ring on the field, read-only", [await focus(), await ring(), await input.getAttribute("contenteditable"), await input.getAttribute("aria-readonly"), await input.getAttribute("aria-disabled")], ["field", "solid", "false", "true", null]);
  const asks = async () => [await count("send"), await count("resumeThread")];
  const had = await asks();
  await page.keyboard.type("xy z");
  for (const key of ["Enter", "Backspace", "Meta+z", "Control+z", "Meta+Shift+z", "Meta+a", "Meta+x", "Meta+v", "Escape"]) await page.keyboard.press(key);
  await lk(() => { const data = new DataTransfer(); data.setData("text/plain", "pasted"); document.querySelector('.centre main:not([hidden]) [role="textbox"]').dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true })); });
  await wait();
  check("no key changes the draft, sends or resumes", [await input.textContent(), await focus(), await asks()], ["half typed", "field", had]);
  const stops = [];
  for (let i = 0; i < 6 && stops.at(-1) !== "Resume"; i++) { await page.keyboard.press("Tab"); stops.push(await focus()); }
  check("Tab goes on to Resume", [stops.at(-1), stops.includes("body")], ["Resume", false]);
  await lk(() => { window.lk.answers.resumeThread = { ok: false, error: "No agent." }; });
  await centre.getByRole("button", { name: "Resume" }).focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await wait();
  check("a refusal: said once, focus on Resume, draft kept, asked once", [await centre.getByRole("alert").allTextContents(), await focus(), await centre.getByRole("textbox").textContent(), await count("resumeThread")], [["No agent."], "Resume", "half typed", 2]);
  await page.keyboard.press("Enter");
  await wait(250);
  check("resumed: same draft, focus in the field, transcript once", [await centre.getByRole("textbox").textContent(), await focus(), await centre.getByText("The header is fixed.").count(), await centre.getByRole("alert").count()], ["half typed", "field", 1, 0]);

  // The server had to start the agent again for changed servers, and couldn't: why, once, and the message stays. Sent again, it goes.
  const RESTART = "Your connections changed, so Claude Code has to start again, and it didn't: Not signed in to Claude Code.";
  await lk((error) => { window.lk.answers.send = () => new Promise((go) => setTimeout(go, 300, { ok: false, error })); }, RESTART);
  await page.keyboard.press("Enter");
  await wait();
  check("while it starts again: the message is still there", await centre.getByRole("textbox").textContent(), "half typed");
  await wait(400);
  check("it didn't start: why, once, focus in the field, the message kept", [await centre.getByRole("alert").allTextContents(), await centre.getByRole("textbox").textContent(), await focus()], [[RESTART], "half typed", "field"]);
  await page.keyboard.press("Enter");
  await wait();
  check("sent again: it goes, and the reason is gone", [await centre.getByRole("alert").count(), await centre.getByRole("textbox").textContent(), await focus()], [0, "", "field"]);
  await page.keyboard.type("half typed");

  await page.keyboard.type("!");
  const typed = await input.textContent();
  await page.keyboard.press("Backspace");
  check("and the caret at its end", [typed, await input.textContent(), await input.getAttribute("aria-readonly")], ["half typed!", "half typed", null]);

  // Reply to the closed planner: refused, the text stays; then resumed once with the text.
  const row = page.getByRole("group", { name: /^Planner: Plan the header/ });
  await row.getByRole("button", { name: "Reply" }).click();
  await page.keyboard.type("Add tests");
  await lk(() => { window.lk.answers.resumeThread = { ok: false, error: "No agent." }; });
  await row.getByRole("button", { name: "Send to planner" }).click();
  await wait();
  check("a refused reply keeps its text", [await row.locator("textarea").inputValue(), await row.getByRole("alert").textContent()], ["Add tests", "Lokkit couldn't resume the planner: No agent."]);
  const before = await count("resumeThread");
  await row.getByRole("button", { name: "Send to planner" }).dblclick();
  await wait(250);
  check("resumed once with the text", [await count("resumeThread") - before, await lk(() => window.lk.calls.findLast((c) => c.name === "resumeThread").args[1])], [1, "Add tests"]);
  check("still one row", await rows(), ["Planner: Plan the header, answered"]);

  // L22: its reply reads as words.
  await lk((id) => { window.lk.emit(id, { type: "status", status: "working" }); window.lk.emit(id, { type: "text", id: "z", text: "## Done\n- **Two** tests in [the file](a/b.ts)" }); window.lk.emit(id, { type: "status", status: "idle" }); }, PLANNER);
  await wait();
  check("a plain excerpt", await row.locator(".work-preview").textContent(), "Done\nTwo tests in the file");

  // Reply to the planner, which runs now: to its own session alone, never the conversation's. Refused, the box keeps the text.
  const since = await lk(() => window.lk.calls.length);
  const went = () => lk((n) => window.lk.calls.slice(n).filter((c) => ["send", "sendParts", "resumeThread"].includes(c.name)).map((c) => [c.name, c.args[0], c.args[1]]), since);
  await row.getByRole("button", { name: "Reply" }).click();
  await page.keyboard.type("And the docs");
  await lk(() => { window.lk.answers.send = { ok: false, error: "The planner is busy." }; });
  await row.getByRole("button", { name: "Send to planner" }).click();
  await wait();
  check("Reply to a running planner, refused: the text stays, with the reason", [await row.locator("textarea").evaluateAll((all) => all.map((el) => el.value)), await row.getByRole("alert").allTextContents()], [["And the docs"], ["The planner is busy."]]);
  const refusedOnce = (await went()).length;
  await row.getByRole("button", { name: "Send to planner" }).click({ timeout: 2000 }).catch(() => {});
  await wait();
  check("sent again: one message, to the planner's session alone, and no resume", [refusedOnce, (await went()).slice(1), await row.locator("textarea").count()], [1, [["send", PLANNER, "And the docs"]], 0]);

  // ⌘W (the menu's close-session), Escape and Close hide the modal and end nothing.
  for (const how of ["menu", "Escape", "Close"]) {
    await row.getByRole("button", { name: "Open" }).click();
    await wait();
    if (how === "menu") await lk(() => window.lk.menu({ type: "close-session" }));
    else if (how === "Escape") await page.keyboard.press("Escape");
    else await modal.getByRole("button", { name: "Close" }).click();
    await wait();
    check(`${how} hides it and ends nothing`, [await modal.isVisible(), await count("close")], [false, 0]);
  }

  // End planner, by keyboard, from "…": only the planner, once; the draft stays; focus on "…"; said once.
  await row.getByRole("button", { name: "Open" }).click();
  await wait();
  await modal.getByRole("textbox").click();
  await page.keyboard.type("later");
  check("a running planner", await header(), ["End planner"]);
  await act("End planner");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  check("ending", await header(), ["Ending…"]);
  await wait();
  check("ended", [await header(), await focus(), await said(), await modal.isVisible(), await lk(() => window.lk.calls.filter((c) => c.name === "close").map((c) => c.args[0]))], [["Resume planner"], MORE, ["Planner ended."], true, [PLANNER]]);
  check("its transcript and draft stay", [await modal.locator(".chat-composer-ended").textContent(), await modal.getByRole("textbox").textContent()], ["This planner has ended.", "later"]);
  check("the conversation still runs", await lk((id) => window.lk.open.has(id), HEADER), true);

  // Resume planner from "…": refused, then once.
  await lk(() => { window.lk.answers.resumeThread = { ok: false, error: "No agent." }; });
  await act("Resume planner");
  await page.keyboard.press("Enter");
  await wait();
  check("a refusal: said once, focus on …", [await modal.getByRole("alert").allTextContents(), await focus()], [["No agent."], MORE]);
  await act("Resume planner");
  await page.keyboard.press("Enter");
  await wait(250);
  check("resumed in the modal", [await header(), await focus(), await modal.getByRole("textbox").textContent(), await modal.getByRole("alert").count()], [["End planner"], "field", "later", 0]);

  // On another tab: no field there, so focus goes to "…" each way.
  await modal.getByRole("tab", { name: "Notes" }).click();
  await act("End planner");
  await page.keyboard.press("Enter");
  await wait();
  check("ended on Notes", [await focus(), await said()], [MORE, ["Planner ended."]]);
  // L46: the ended planner's field takes no focus by itself: the arrow keys stay on the tabs, through Chat and back.
  await modal.getByRole("tab", { name: "Notes" }).focus();
  const tabs = [];
  for (const key of ["ArrowLeft", "ArrowLeft", "ArrowRight", "ArrowRight"]) { await page.keyboard.press(key); await wait(); tabs.push(await focus()); }
  check("the arrow keys keep the focus on the tabs", [tabs[1], tabs[3]], ["Chat", "Notes"]);
  await act("Resume planner");
  await page.keyboard.press("Enter");
  await wait(250);
  check("resumed on Notes", [await focus(), await header()], [MORE, ["End planner"]]);
  await page.keyboard.press("Escape");
  await wait();

  // L28: with the worker window open, Session → Stop is for that worker.
  await row.getByRole("button", { name: "Open" }).click();
  await wait();
  await lk(() => window.lk.menu({ type: "stop" }));
  await wait();
  check("Session → Stop with the worker window open: that worker's turn, never the conversation's", await lk(() => window.lk.calls.filter((c) => c.name === "stop").map((c) => c.args[0])), [PLANNER]);
  await page.keyboard.press("Escape");
  await wait();
  // Behind another open dialog, ⌘W ends nothing: the conversation in view runs.
  await lk(() => { window.lk.state.git = structuredClone(window.lk.gitCases.main); window.lk.push(); window.lk.answers.gitSwitch = { ok: false, ask: { to: "map-tiles", how: "here", work: [{ kind: "build", title: "Quiet hours", state: "", done: 2, total: 5 }], along: 3 } }; });
  await wait();
  await page.locator(".git-branch").click();
  await page.locator(".branch-row", { hasText: "map-tiles" }).click();
  await wait(250);
  const ask = page.locator("dialog.switch-dialog[open]"), closed = await count("close");
  const asking = await ask.count();
  await lk(() => window.lk.menu({ type: "close-session" }));
  await wait();
  check("⌘W behind another dialog ends nothing, and the dialog stays", [asking, await ask.count(), await count("close") - closed, await lk((id) => window.lk.open.has(id), HEADER)], [1, 1, 0, true]);
  await page.keyboard.press("Escape");
  await lk(() => { delete window.lk.state.git; window.lk.push(); });
  await wait();

  // The other conversation shows only its own planner.
  await page.getByText("Fix the login", { exact: true }).first().click();
  await wait(250);
  check("no cross-conversation row", await rows(), ["Planner: Plan the login, Closed"]);
  // Closed, nothing in the window: its saved log, and Resume in the modal.
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await wait();
  check("a closed planner", [await header(), await modal.locator(".worker-ended").textContent()], [["Resume planner"], "This planner has ended."]);
  await act("Resume planner");
  await page.keyboard.press("Enter");
  await wait(250);
  check("resumed in place", [await header(), await focus()], [["End planner"], "field"]);
  return out.join("\n");
}
