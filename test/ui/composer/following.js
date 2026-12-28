// §28 L3, L11, L19, L34: the transcript follows its last row until the user scrolls up, on fixtures in the whole window: the Composer growing, the window's size, streaming, sends accepted and refused, a card further up, and how questions ended. Run by run.sh; returns one PASS or FAIL line per check.
async page => {
  const HEADER = "123e4567-e89b-42d3-a456-426614174000";
  const out = [];
  const check = (name, got, want) => out.push(`${JSON.stringify(got) === JSON.stringify(want) ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(want) ? "" : ` want ${JSON.stringify(want)}`}`);
  const wait = (ms = 80) => page.waitForTimeout(ms);
  const pane = page.locator(".centre main:not([hidden]) .chat-transcript");
  const field = page.locator(".centre main:not([hidden]) [role=textbox]");
  const gap = () => pane.evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight));
  const top = () => pane.evaluate((el) => Math.round(el.scrollTop));
  const row = (id, text = "x") => page.evaluate(([h, id, text]) => window.lk.emit(h, { type: "text", id, text }), [HEADER, id, text]);
  const by = (n) => pane.evaluate((el, n) => { el.scrollTop += n; }, n);
  const start = async () => {
    await page.reload(); await wait(250);
    await page.evaluate((h) => { for (let i = 0; i < 40; i++) window.lk.logs[h].push({ type: "text", id: `t${i}`, text: `Line ${i}` }); }, HEADER);
    await page.getByRole("button", { name: "Resume", exact: true }).click(); await wait(300);
  };
  const grow = async (lines) => { await field.click(); for (let i = 0; i < lines; i++) { await page.keyboard.type("line"); await page.keyboard.press("Shift+Enter"); } await wait(); };

  await start();
  check("starts at the bottom", await gap(), 0);
  await grow(6);
  check("the Composer grew: still at the bottom", await gap(), 0);
  await by(1); await row("r1"); await wait();
  check("and the next row is followed", await gap(), 0);
  const size = page.viewportSize();
  await page.setViewportSize({ width: 900, height: 500 }); await wait();
  check("a smaller window", await gap(), 0);
  await row("r2", "tall\n\n".repeat(20)); await wait();
  check("a tall row", await gap(), 0);
  await page.setViewportSize(size); await wait();
  check("the window back", await gap(), 0);
  for (let i = 1; i < 12; i++) { await row("s1", "streamed text\n\n".repeat(i)); await page.keyboard.type("w"); }
  await wait();
  check("typing while a reply streams", await gap(), 0);

  // The user scrolls up: rows, a size change and a refused send leave the view alone.
  await by(-300); await wait();
  let at = await top();
  await row("r3"); await row("s2", "more\n\n".repeat(9)); await wait();
  check("scrolled up: new rows leave it", await top(), at);
  await grow(1);
  check("so does the Composer's size", await top(), at);
  await page.evaluate(() => { window.lk.answers.send = false; });
  await page.keyboard.press("Enter"); await wait();
  check("a refused send leaves it, with the text", [await top(), (await field.textContent()).includes("line")], [at, true]);
  // An accepted one, by keyboard: its row shows and the view follows again.
  await page.evaluate((h) => { window.lk.answers.send = () => { window.lk.emit(h, { type: "user", id: "u9", text: "My message" }); return true; }; }, HEADER);
  await page.keyboard.press("Enter"); await wait();
  check("an accepted send shows its row", [await gap(), await pane.locator(".chat-user").last().textContent()], [0, "My message"]);
  await row("r4", "after\n\n".repeat(9)); await wait();
  check("and follows again", await gap(), 0);
  await by(-300); await wait(); await by(296); await wait(); await row("r5"); await wait();
  check("scrolled back to within 8 px: follows", await gap(), 0);
  // A scroll up in the same frame as a streamed row still counts.
  at = await page.evaluate((h) => { const el = document.querySelector(".centre main:not([hidden]) .chat-transcript"); el.scrollTop -= 200; const at = el.scrollTop; window.lk.emit(h, { type: "text", id: "s3", text: "raced" }); return Math.round(at); }, HEADER);
  await wait(); await row("r6"); await wait();
  check("a scroll up isn't lost to a row that arrives with it", await top(), at);
  await by(9999); await wait();
  // Rows dropped at the top, at the transcript's limit, aren't the user scrolling.
  await page.evaluate((h) => { for (let i = 0; i < 2100; i++) window.lk.emit(h, { type: "text", id: `m${i}`, text: `Many ${i}` }); }, HEADER);
  await wait(900);
  for (let i = 0; i < 5; i++) { await row(`n${i}`, "one more\n\n".repeat(3)); await wait(60); }
  check("past the row limit it still follows", [await gap(), await page.getByText("Earlier rows hidden").count()], [0, 1]);

  // D16: opening a row at the end while rows arrive keeps the view on it; "Show all" too; scrolling to the end follows again.
  await start();
  const lines = (n) => Array.from({ length: n }, (_, i) => `out ${i}`).join("\n");
  await page.evaluate(([h, detail]) => window.lk.emit(h, { type: "tool", id: "d16", name: "Bash", summary: "npm test", state: "ok", detail }), [HEADER, lines(12)]);
  await wait();
  check("D16: a closed row at the end is followed", await gap(), 0);
  await pane.locator(".preview-line").last().click(); await wait();
  at = await top();
  const pushed = await gap();
  await row("d1", "after\n\n".repeat(6)); await wait();
  check("D16: opening it pushed the end out, and the next row leaves the view there", [pushed >= 8, await top()], [true, at]);
  await by(9999); await wait(); await row("d2"); await wait();
  check("D16: scrolled to the end, it follows again", await gap(), 0);
  await page.evaluate(([h, detail]) => window.lk.emit(h, { type: "tool", id: "d17", name: "Read", summary: "a.md", state: "ok", detail }), [HEADER, lines(40)]);
  await wait();
  await pane.locator(".preview-line").last().click(); await wait();
  await by(9999); await wait();
  check("D16: an open row at the end, scrolled to, is followed", await gap(), 0);
  await pane.getByRole("button", { name: "Show all 40 lines" }).click(); await wait();
  at = await top();
  await row("d3"); await wait();
  check("D16: Show all pushed the end out: the next row leaves the view there", [await top(), (await gap()) >= 8], [at, true]);

  // L19, L3: how each question ended, by its own id; after a reopen the same, in the same order.
  await start();
  await page.evaluate((h) => {
    const ask = (id) => ({ type: "question", id, questions: [{ question: `Which ${id}?`, header: "Pick", multiSelect: false, options: [{ label: "A", description: "" }, { label: "B", description: "" }] }] });
    for (const e of [ask("q1"), ask("q2"), ask("q3")]) window.lk.emit(h, e);
  }, HEADER);
  await wait();
  const cards = pane.locator(".chat-question");
  const state = () => cards.evaluateAll((all) => all.map((c) => `${c.querySelector(".chat-question-answer")?.textContent ?? "open"}${c.querySelector("input:checked") ? " picked" : ""}${c.querySelector("button") ? " Submit" : ""}`));
  await cards.nth(0).getByRole("radio", { name: "A" }).check();
  await page.evaluate((h) => { for (const e of [{ type: "settled", id: "q1", how: "chat" }, { type: "user", id: "u1", text: "Neither" }, { type: "settled", id: "q2", how: "withdrawn" }, { type: "user", id: "u2", text: "Unrelated" }]) window.lk.emit(h, e); }, HEADER);
  await wait();
  check("each question's end; an unrelated message ends none", await state(), ["Answered in chat", "Not answered", "open Submit"]);

  // L35: a message sent while a question is open says so under it, in view, and once in the status region, until it ends.
  await start();
  await page.evaluate((h) => { for (const e of [{ type: "status", status: "waiting" }, { type: "question", id: "w1", questions: [{ question: "Which?", header: "Pick", multiSelect: false, options: [{ label: "A", description: "" }, { label: "B", description: "" }] }] }]) window.lk.emit(h, e); window.lk.answers.send = () => { window.lk.emit(h, { type: "user", id: "w2", text: "By the way" }); return true; }; }, HEADER);
  await wait();
  await field.click(); await page.keyboard.type("By the way"); await page.keyboard.press("Enter"); await wait();
  const line = "This message waits for your answer to the question above.";
  const waits = pane.locator(".chat-waits");
  const said = () => page.locator(".centre main:not([hidden]) [role=status]").evaluateAll((all, line) => all.filter((el) => el.textContent === line).length, line);
  check("a message behind a question: its line, in view, said once", [await waits.allTextContents(), await gap(), await said()], [[line], 0, 1]);
  check("the card still takes the answer", await cards.last().getByRole("radio", { name: "A" }).isEnabled(), true);
  await page.evaluate((h) => window.lk.emit(h, { type: "settled", id: "w1", how: "answered", answers: { "Which?": "A" } }), HEADER); await wait();
  check("answered: the line goes", await waits.count(), 0);

  // L41: a card answered here keeps the user's own marks, even where its saved text reads as another option.
  await page.evaluate((h) => window.lk.emit(h, { type: "question", id: "m1", questions: [{ question: "Which ones?", header: "Pick", multiSelect: true, options: [{ label: "A", description: "" }, { label: "B", description: "" }] }] }), HEADER); await wait();
  const many = cards.last();
  await many.getByRole("checkbox", { name: "A" }).check();
  await many.getByRole("checkbox", { name: "Other" }).check();
  await many.getByRole("textbox").fill("B, but later");
  await many.getByRole("button", { name: "Submit" }).click(); await wait();
  await page.evaluate((h) => window.lk.emit(h, { type: "settled", id: "m1", how: "answered", answers: { "Which ones?": "A, B, but later" } }), HEADER); await wait();
  check("answered here: the user's own marks", [await many.locator("input:checked").evaluateAll((all) => all.map((i) => i.closest("label").querySelector(".chat-question-label").textContent)), await many.getByRole("textbox").inputValue(), await many.locator(".chat-question-answer").textContent()], [["A", "Other"], "B, but later", "Answered: A, B, but later"]);

  // "needs you ↓" while scrolled up: the view stays; choosing it shows the row.
  await start();
  await page.evaluate(() => window.lk.opened("123e4567-e89b-42d3-a456-426614174002")); await wait();
  await by(-9999); await wait();
  await page.evaluate(() => window.lk.emit("123e4567-e89b-42d3-a456-426614174002", { type: "status", status: "waiting" }));
  await page.evaluate(() => window.lk.emit("123e4567-e89b-42d3-a456-426614174002", { type: "question", id: "pq", questions: [{ question: "Which plan?", header: "Pick", multiSelect: false, options: [{ label: "A", description: "" }, { label: "B", description: "" }] }] }));
  await wait();
  const marker = page.getByRole("button", { name: "needs you ↓" });
  check("a row that needs you: the view stays, the marker shows", [await top(), await marker.count()], [0, 1]);
  await marker.press("Enter", { timeout: 3000 }).catch(() => {}); await wait();
  check("choosing it shows the row", [await top() > 0, await marker.count(), await pane.locator(".chat-work").last().evaluate((el) => { const r = el.firstElementChild.getBoundingClientRect(), p = el.closest(".chat-transcript").getBoundingClientRect(); return r.bottom <= p.bottom + 1; })], [true, 0, true]);

  // L39: a message typed in the planner's own chat while its question is open: the row keeps the question until it ends.
  const PLANNER = "123e4567-e89b-42d3-a456-426614174002";
  const asks = async () => [await pane.locator(".chat-work .work-state").last().textContent(), await pane.locator(".chat-work .chat-question").count()];
  await page.evaluate((p) => window.lk.emit(p, { type: "user", id: "pu", text: "By the way" }), PLANNER); await wait();
  check("a message typed to the planner: its row still asks", await asks(), ["Asking you", 1]);
  await page.evaluate((p) => { window.lk.emit(p, { type: "settled", id: "pq", how: "answered", answers: { "Which plan?": "A" } }); window.lk.emit(p, { type: "status", status: "working" }); }, PLANNER); await wait();
  check("answered: its row stops asking", await asks(), ["Planning…", 0]);
  return out.join("\n");
}
