// §28 L2, L6, L7, CM8: how a command's end is said, in the whole window on fixtures: never at the pick, once at the end, not replaced by the session's end, and never for a log's rows; and the failed row's spacing. Run by run.sh; returns one PASS or FAIL line per check.
async page => {
  const HEADER = "123e4567-e89b-42d3-a456-426614174000";
  const out = [];
  const check = (name, got, want) => out.push(`${JSON.stringify(got) === JSON.stringify(want) ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(want) ? "" : ` want ${JSON.stringify(want)}`}`);
  const wait = (ms = 80) => page.waitForTimeout(ms);
  // What VoiceOver would hear: every text put into a status region or an alert.
  const heard = () => page.evaluate(() => window.heard.splice(0));
  const command = (id, state, more = {}) => page.evaluate(([h, e]) => window.lk.emit(h, e), [HEADER, { type: "command", id, name: "review", state, ...more }]);
  await wait(200);
  await page.evaluate((h) => {
    window.heard = [];
    new MutationObserver((list) => {
      const regions = new Set();
      for (const m of list) { const el = m.target.nodeType === 1 ? m.target : m.target.parentElement; const region = el?.closest('[role="status"], [role="alert"]'); if (region) regions.add(region); }
      for (const region of regions) if (region.textContent.trim()) window.heard.push(region.textContent.trim());
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
    window.lk.logs[h].push({ type: "command", id: "old", name: "review", state: "done" }, { type: "command", id: "old2", name: "review", state: "failed", error: "Then." });
    window.lk.answers.listCommands = () => ({ ok: true, idle: true, commands: [{ id: "claude.review", name: "review", description: "Review", args: [] }] });
    window.lk.answers.runCommand = { ok: true };
  }, HEADER);
  await page.getByRole("button", { name: "Resume", exact: true }).click();
  await wait(300);
  check("the log's rows show and aren't said", [await page.locator(".centre main:not([hidden]) .chat-tool-failed").count(), (await heard()).filter((t) => t.includes("review"))], [1, []]);
  const field = page.locator(".centre main:not([hidden]) [role=textbox]");
  await field.click();
  await page.keyboard.type("/review");
  await wait(150);
  await heard();
  await page.keyboard.press("Enter");
  await wait(150);
  check("picked: run once, no outcome said", [await page.evaluate(() => window.lk.count("runCommand")), (await heard()).filter((t) => /Ran|failed/.test(t))], [1, []]);
  await command("c1", "running"); await wait();
  check("running: nothing said", await heard(), []);
  await command("c1", "done"); await wait();
  check("done: said once", await heard(), ["Ran /review."]);
  await command("c2", "running"); await wait(); await command("c2", "done"); await wait();
  check("the same again is said again", await heard(), ["Ran /review."]);
  await command("c3", "running"); await wait(); await command("c3", "stopped"); await wait();
  check("stopped", await heard(), ["/review stopped."]);
  // The agent quits in the middle, all in one frame.
  await page.evaluate((h) => {
    const e = (state, more) => window.lk.emit(h, { type: "command", id: "c4", name: "review", state, ...more });
    e("running"); e("failed", { error: "The session ended before the command finished." }); window.lk.exit(h);
  }, HEADER);
  await wait();
  const said = await heard();
  check("a rapid exit: the failure and the end, each once", [said.filter((t) => t === "/review failed.").length, said.filter((t) => t === "Session ended").length], [1, 1]);
  check("the failure still stands", await page.locator(".centre main:not([hidden]) [role=status]").evaluateAll((all) => all.map((el) => el.textContent).filter((t) => /failed|ended$/.test(t))), ["Session ended", "/review failed."]);
  // L2: the space above and below the text, with no output and with it, one line and wrapped.
  await page.evaluate((h) => { const e = (id, more) => window.lk.emit(h, { type: "command", id, name: "review", state: "failed", ...more }); e("s1", { error: "Busy." }); e("s2", { error: "Busy.", detail: "log" }); e("s3", { error: "A long reason. ".repeat(20) }); e("s4", { error: "A long reason. ".repeat(20), detail: "log" }); }, HEADER);
  await wait();
  const spaces = await page.locator(".centre main:not([hidden]) .chat-tool-failed").evaluateAll((all) => all.slice(-4).map((line) => {
    const box = line.getBoundingClientRect(), range = document.createRange();
    range.selectNodeContents(line);
    const rects = [...range.getClientRects()];
    return [Math.round(Math.min(...rects.map((r) => r.top)) - box.top), Math.round(box.bottom - Math.max(...rects.map((r) => r.bottom)))];
  }));
  check("equal space above and below", spaces.map(([a, b]) => Math.abs(a - b) <= 1), [true, true, true, true]);
  out.push(`spaces ${JSON.stringify(spaces)}`);
  return out.join("\n");
}
