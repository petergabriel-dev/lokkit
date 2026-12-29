// Orders for several features (GroupCard.md) in the whole window on fixtures (app.tsx's window.lk.groups): every state of
// the table, the card's place and width, the questions and holds with their answers, refusals and focus, typing while the
// state changes, folding by the window's height, stacks, an ended conversation, the message box whole beside eight pieces
// and three questions at 900×600, the keyboard alone, reduced motion, and the screenshots at 900×600, 900×701 and
// 1440×900, light and dark, glass and Reduce transparency, in out/ui-composer/shots. Run by run.sh; returns one PASS or
// FAIL line per check.
async page => {
  const out = [];
  const check = (name, got, want) => out.push(`${JSON.stringify(got) === JSON.stringify(want) ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(want) ? "" : ` want ${JSON.stringify(want)}`}`);
  const wait = (ms = 120) => page.waitForTimeout(ms);
  const cdp = await page.context().newCDPSession(page);
  const media = (features) => cdp.send("Emulation.setEmulatedMedia", { features });
  const groups = async (views, builds = {}) => { await page.evaluate(([v, b]) => window.lk.groups(v, b), [views, builds]); await wait(); };
  const calls = (name) => page.evaluate((n) => window.lk.calls.filter((c) => c.name === n).map((c) => c.args), name);
  const refuse = (name, error) => page.evaluate(([n, e]) => { window.lk.answers[n] = { ok: false, error: e }; }, [name, error]);
  const panel = page.locator(".centre main:not([hidden])");
  const card = panel.locator(".group-card");
  const li = (n) => card.locator(`[data-piece="${n}"]`);
  const row = (n) => li(n).locator(".group-row");
  const button = (scope, name) => scope.getByRole("button", { name, exact: true });
  const focus = () => page.evaluate(() => { const el = document.activeElement; return el?.getAttribute("aria-label") ?? el?.getAttribute("role") ?? el?.textContent.trim() ?? ""; });
  const HEADER = "123e4567-e89b-42d3-a456-426614174000";
  const P = (n) => `123e4567-e89b-42d3-a456-4266141750${String(n).padStart(2, "0")}`;
  const B = (n) => `b-0000000000c${n}`;
  const id = (n) => `g-${String(n).padStart(12, "0")}`;
  const modal = page.locator("dialog.worker-modal");
  await page.setViewportSize({ width: 1440, height: 900 });
  await wait(250);
  // ── A conversation that isn't open: the card above its bar, and Resume takes the focus after Cancel order. ──
  await groups([{ id: id(99), waits: true, pieces: [{ state: "place" }, { state: "place" }] }]);
  const bar = await panel.evaluate((el) => { const box = (s) => el.querySelector(s).getBoundingClientRect(); return box(".group-stack").bottom <= box(".past-bar").top && box(".group-stack").top >= box(".chat-transcript").bottom - 1; });
  check("not open: the card between the transcript and the bar", [bar, await card.locator(".order-words").textContent()], [true, "Waits until you open Fix the header"]);
  await button(card, "Cancel order").click(); await wait(250);
  check("not open, canceled: focus on Resume", [await card.count(), await focus()], [0, "Resume"]);

  await page.evaluate((h) => window.lk.opened(h), HEADER);
  await wait(250);

  // ── The table: every state's mark, words and line; the state is whole; what can't be opened has no open icon. ──
  const built = (n, extra) => ({ buildId: B(n), planner: P(n), done: 6, total: 6, ...extra });
  const half = [
    { state: "place" }, { state: "planning", planner: P(2) }, { state: "plan-check", planner: P(3) }, built(4, { state: "building", done: 4 }),
    built(5, { state: "paused", done: 2 }), built(6, { state: "next" }), built(7, { state: "behind" }), built(8, { state: "update" }),
  ];
  const rest = [
    built(1, { state: "conflict", with: ["Smoother map zoom"], files: ["src/map.ts"] }), built(2, { state: "fixing" }), built(3, { state: "check" }), built(4, { state: "tests", with: ["Smoother map zoom"] }),
    built(5, { state: "ready" }), built(6, { state: "needs", at: "t1", reason: "The test command failed (exit 1)" }), built(7, { state: "done" }), { state: "out" },
  ];
  const table = () => card.locator("li").evaluateAll((items) => items.map((el) => {
    const state = el.querySelector(".group-state");
    return [el.querySelector(".group-mark .icon")?.dataset.icon ?? el.querySelector(".group-mark").textContent, state.textContent, el.querySelector(".group-note")?.textContent ?? "", !!el.querySelector('.group-row > [data-icon="maximize-2"]'), state.scrollWidth <= state.clientWidth + 1];
  }));
  const T = "loader-circle";
  await groups([{ id: id(1), pieces: half }]);
  check("states, 1", await table(), [["1", "Starts when another is done", "", false, true], ["2", "Planning…", "", true, true], [T, "Checking the plan", "", true, true], ["4", "Building · 4/6", "", true, true],
    ["5", "Paused", "Open it to go on.", true, true], ["clock", "Next to merge", "", true, true], ["clock", "Waits to merge", "", true, true], [T, "Bringing it up to date", "", true, true]]);
  await groups([{ id: id(2), pieces: rest }]);
  check("states, 2", await table(), [[T, "Fixing a conflict", "With Smoother map zoom, in src/map.ts", true, true], [T, "Fixing it", "", true, true], [T, "Being checked", "", true, true], [T, "Running the tests", "Together with Smoother map zoom, which is already on main", true, true],
    ["circle-alert", "Ready to review", "", true, true], ["circle-alert", "Needs you", "", true, true], ["check", "Merged", "", true, true], ["8", "Left out", "", false, true]]);
  const transcript = () => panel.locator(".chat-transcript .work-card").evaluateAll((all) => all.map((el) => el.getAttribute("aria-label")));
  check("the pieces have no row in the transcript, other work does", await transcript(), ["Planner: Plan the header, Closed"]);
  const same = await panel.evaluate((el) => {
    const box = (s) => el.querySelector(s).getBoundingClientRect(), card = box(".group-card"), composer = box(".chat-composer");
    return [Math.round(card.left - composer.left), Math.round(card.width - composer.width), Math.round(composer.top - card.bottom)];
  });
  check("the card: as wide as the message box, 8 px above it", same, [0, 0, 8]);
  check("the card's border while a piece needs the user", await card.evaluate((el) => { const p = document.createElement("i"); p.style.color = "var(--attention)"; el.append(p); const same = getComputedStyle(p).color === getComputedStyle(el).borderTopColor; p.remove(); return same; }), true);

  // ── Opening: Review once its Build is finished, else Chat; nothing for one that hasn't started. ──
  const tabOf = () => modal.getByRole("tab", { selected: true }).textContent();
  await row(3).click(); await wait(250);
  check("a finished Build opens on Review", await tabOf(), "Review");
  await page.keyboard.press("Escape"); await wait(250);
  check("closed, focus is back on the row", await focus(), "Piece 3, Being checked");
  await groups([{ id: id(1), pieces: half }]);
  await row(4).click(); await wait(250);
  check("a Build at work opens on Chat", await tabOf(), "Chat");
  await page.keyboard.press("Escape"); await wait(250);
  check("one that hasn't started: aria-disabled, and nothing opens", [await row(1).getAttribute("aria-disabled"), await row(1).click({ force: true }).then(() => wait(250)).then(() => modal.isVisible())], ["true", false]);

  // ── A question: the keyboard alone, a refusal, then sent; focus on the piece's row. ──
  const QUESTION = { at: "t1", reason: "Two plans disagree", question: "Which day does a stop at 00:30 belong to? Day view's plan puts it on the new day, and this plan puts it on the day before.", options: [{ label: "The new day", note: "Day view stays as it is, and sharing changes" }, { label: "The day before", note: "Sharing stays as it is, and Day view changes" }] };
  const three = (second) => [{ id: id(3), pieces: [built(1, { title: "Smoother map zoom", state: "done" }), built(2, { title: "Quiet hours", ...second }), built(3, { title: "Station search", state: "building", done: 4 })] }];
  await groups(three({ state: "needs", ...QUESTION }));
  await button(card, "Show less").focus();
  const walk = [];
  for (let i = 0; i < 6; i++) { await page.keyboard.press("Tab"); walk.push(await focus()); }
  check("Tab: the rows and what is under them, in reading order", [walk[0], walk[1], walk.slice(3)], ["Smoother map zoom, Merged", "Quiet hours, Needs you", ["Reply in your own words", "Station search, Building · 4/6", "Cancel order"]]);
  await li(2).getByRole("radio").first().focus();
  await page.keyboard.press("Space"); await page.keyboard.press("ArrowDown");
  await refuse("answerPiece", "This piece isn't waiting for an answer.");
  await page.keyboard.press("Tab"); await page.keyboard.press("Enter"); await wait(150);
  check("refused: the reason under the question, the choice and the focus stay", [await li(2).getByRole("alert").textContent(), await li(2).getByRole("radio").nth(1).isChecked(), await focus()], ["This piece isn't waiting for an answer.", true, "Submit"]);
  await page.evaluate(() => { window.lk.delay = 400; });
  await page.keyboard.press("Enter"); await wait(150);
  check("while it sends", await page.evaluate(() => { const el = document.activeElement; return [el.textContent, el.getAttribute("aria-disabled"), el.disabled]; }), ["Sending…", "true", false]);
  await page.keyboard.press("Enter"); await wait(500);
  await page.evaluate(() => { window.lk.delay = 30; });
  check("sent once more, once, and focus is on the piece's row", [await calls("answerPiece"), await focus()], [[[id(3), 2, "The day before"], [id(3), 2, "The day before"]], "Quiet hours, Being checked"]);

  // ── The user's own words: kept through updates and when the question comes; Escape; the limit; focus. ──
  const HOLD = { state: "needs", at: "t2", reason: "The test command failed (exit 1)" };
  await groups(three(HOLD));
  await button(li(2), "Reply in your own words").click(); await wait();
  check("the box takes the two buttons' place and the focus", [await li(2).locator(".group-under button").allTextContents(), await page.evaluate(() => document.activeElement.tagName)], [["Send", "Cancel"], "TEXTAREA"]);
  await page.keyboard.type("Use the ");
  await groups(three(HOLD).map((g) => ({ ...g, pieces: g.pieces.map((p) => (p.title === "Station search" ? { ...p, done: 5 } : p)) })));
  await page.keyboard.type("station's ");
  await groups(three({ ...HOLD, ...QUESTION, at: "t2" }));
  await page.keyboard.type("clock");
  check("typed through two updates, the second with the question", [await li(2).getByRole("textbox").inputValue(), await li(2).getByRole("radio").count(), await button(li(2), "Submit").count()], ["Use the station's clock", 2, 0]);
  await page.keyboard.press("Escape"); await wait();
  check("Escape: the buttons are back, focus on Reply in your own words", [await focus(), await button(li(2), "Submit").count()], ["Reply in your own words", 1]);
  await page.keyboard.press("Enter"); await wait();
  await li(2).getByRole("textbox").fill("x".repeat(2001)); await wait();
  check("too long: said, and Send is off", [await li(2).getByRole("alert").textContent(), await button(li(2), "Send").isDisabled()], ["This answer is too long.", true]);
  await li(2).getByRole("textbox").fill("The station's");
  await refuse("answerPiece", "This piece isn't waiting for an answer.");
  await button(li(2), "Send").click(); await wait(150);
  check("refused: the text and the focus stay", [await li(2).getByRole("textbox").inputValue(), await li(2).getByRole("alert").textContent(), await focus()], ["The station's", "This piece isn't waiting for an answer.", "Send"]);
  await button(li(2), "Send").click(); await wait(150);
  check("sent: focus on the row", [(await calls("answerPiece")).at(-1), await focus()], [[id(3), 2, "The station's"], "Quiet hours, Being checked"]);

  // ── A hold's Try again, and the folder's; Cancel order. ──
  await groups(three(HOLD));
  check("a hold: its reason as a sentence", await li(2).locator(".group-why").textContent(), "The test command failed (exit 1).");
  await refuse("retryGroup", "This piece isn't held any more.");
  await button(li(2), "Try again").click(); await wait(150);
  check("Try again refused", [await li(2).getByRole("alert").textContent(), await focus()], ["This piece isn't held any more.", "Try again"]);
  await button(li(2), "Try again").click(); await wait(150);
  check("Try again: the row", [(await calls("retryGroup")).at(-1), await focus()], [[id(3), 2], "Quiet hours, Being checked"]);
  const folder = { folder: "The project has 2 files that aren't committed", pieces: [built(1, { state: "next" }), built(2, { state: "building", done: 1 })] };
  await groups([{ id: id(4), ...folder }]);
  const line = card.locator(".order-line");
  check("the folder isn't ready: its reason, Try again and Cancel order", [await line.locator(".order-words").textContent(), await line.locator("button").allTextContents(), await line.getAttribute("title")], ["The project has 2 files that aren't committed.", ["Try again", "Cancel order"], "From your message: “Build these three and merge each one when it's ready”"]);
  await button(line, "Try again").click(); await wait(150);
  check("Try again: the folder is looked at", [(await calls("retryGroup")).at(-1), await line.locator(".order-words").textContent()], [[id(4), null], "One at a time into main, as each is ready"]);
  await refuse("cancelOrder", "That order has already ended.");
  await button(line, "Cancel order").click(); await wait(150);
  check("Cancel order refused: said under the line", [await card.locator(".order-error").textContent(), await focus()], ["That order has already ended.", "Cancel order"]);
  await button(line, "Cancel order").click(); await wait(200);
  check("Cancel order: the group's id, the card goes, the pieces' rows are back, focus in the message box", [(await calls("cancelOrder")).at(-1), await card.count(), (await transcript()).filter((label) => label.startsWith("Build: Piece")).length, await focus()], [[id(4)], 0, 2, await panel.locator(".chat-composer").getByRole("textbox").evaluate((el) => el.getAttribute("aria-label") ?? "textbox")]);

  // ── What a piece's own Build and planner ask, as their rows would. ──
  await groups(three({ state: "needs", done: 3 }), { [B(2)]: { needsUser: { reason: "Which colour is the badge", at: "t" }, ready: false } });
  check("its Build's reason and Reply", [await li(2).locator(".group-why").textContent(), await li(2).locator(".group-under button").evaluateAll((all) => all.map((b) => b.getAttribute("aria-label")))], ["Which colour is the badge.", ["Reply"]]);
  await button(li(2), "Reply").click(); await wait();
  await page.evaluate((id) => { window.lk.answers.resumeThread = { ok: true, session: { id, cli: "claude", mode: "build", version: "1.0", expectedVersion: "1.0" } }; }, `th-${B(2)}`);
  await page.keyboard.type("Blue");
  await button(li(2), "Send to Build").click(); await wait(200);
  check("a reply goes to the Build itself, and focus to the row", [(await calls("resumeThread")).at(-1), await focus()], [[`th-${B(2)}`, "Blue"], "Quiet hours, Needs you"]);
  await groups(three({ state: "needs", done: 3 }), { [B(2)]: { ready: false, planChange: { reason: "Task 4 needs the index first", at: "t", delivered: true } } });
  check("a plan change", [await li(2).locator(".group-why").textContent(), await li(2).locator(".group-under button").evaluateAll((all) => all.map((b) => b.getAttribute("aria-label") ?? b.textContent))], ["Task 4 needs the index first.", ["Dismiss", "Reply"]]);
  const planning = [{ id: id(5), pieces: [{ title: "Quiet hours", state: "needs", planner: P(9) }, { title: "Station search" }] }];
  await groups(planning);
  await page.evaluate((p) => {
    window.lk.opened(p);
    window.lk.emit(p, { type: "status", status: "waiting" });
    window.lk.emit(p, { type: "question", id: "q1", questions: [{ question: "Which sound?", header: "Sound", multiSelect: false, options: [{ label: "None", description: "" }, { label: "Soft", description: "At night" }] }] });
  }, P(9));
  await wait();
  check("its planner's question, on the card and not in the transcript", [await li(1).locator(".chat-question-text").textContent(), await panel.locator(".chat-transcript .chat-question").count()], ["Which sound?", 0]);
  await li(1).getByRole("radio").nth(1).check();
  await button(li(1), "Submit").click(); await wait();
  await page.evaluate((p) => {
    window.lk.emit(p, { type: "settled", id: "q1", how: "answered", answers: { "Which sound?": "Soft" } });
    window.lk.emit(p, { type: "status", status: "working" });
  }, P(9));
  await groups(planning.map((g) => ({ ...g, pieces: [{ ...g.pieces[0], state: "planning" }, g.pieces[1]] })));
  check("answered: to the planner itself, and focus on the row", [(await calls("answer")).at(-1), await focus()], [[P(9), "q1", { "Which sound?": "Soft" }], "Quiet hours, Planning…"]);

  // ── Announcements: once, and only what is new. ──
  await groups([{ id: id(6), pieces: [built(1, { title: "Quiet hours", state: "tests" }), built(2, { title: "Station search", state: "needs", ...QUESTION })] }]);
  const news = card.locator('[aria-live="polite"]');
  const first = await news.textContent();
  await groups([{ id: id(6), pieces: [built(1, { title: "Quiet hours", state: "done" }), built(2, { title: "Station search", state: "needs", ...QUESTION })] }]);
  check("said: only that a piece merged or needs the user", [first, await news.textContent(), await card.locator('[role="status"]').count()], ["", "Quiet hours merged.", 0]);

  // ── Folding: by the window's height as the card appears, never by a resize; the user's pick stays. ──
  const folded = () => card.evaluateAll((all) => all.map((el) => el.querySelector(".group-head button").getAttribute("aria-expanded") === "false"));
  const going = [built(1, { title: "Smoother map zoom", state: "done" }), built(2, { title: "Quiet hours", state: "tests", with: ["Smoother map zoom"] }), built(3, { title: "Station search", state: "building", done: 4 })];
  await page.setViewportSize({ width: 900, height: 700 });
  await groups([{ id: id(7), pieces: going }]);
  check("700 px high: folded, with the summary and the order line", [await folded(), await card.locator(".group-summary").textContent(), await card.locator("li").count(), await line.count(), await button(card, "Show all 3").count()], [[true], "Quiet hours: running the tests · 1 building", 0, 1, 1]);
  await page.setViewportSize({ width: 900, height: 701 });
  check("a resize changes nothing", await folded(), [true]);
  await groups([{ id: id(8), pieces: going }]);
  check("701 px high: open", await folded(), [false]);
  await page.setViewportSize({ width: 900, height: 600 });
  await wait();
  check("open at 600: the rows scroll inside, the message box is whole", await panel.evaluate((el) => { const c = el.querySelector(".chat-composer").getBoundingClientRect(); return [getComputedStyle(el.querySelector(".group-list")).maxHeight, c.bottom <= innerHeight, c.height > 80]; }), ["240px", true, true]);
  await button(card, "Show less").click(); await wait();
  check("folded by the user: focus stays on the button", [await folded(), await focus()], [[true], "Show all 3"]);
  await groups([{ id: id(8), pieces: going.map((p) => ({ ...p, state: "done" })) }]);
  check("and stays folded through an update", await folded(), [true]);
  await groups([{ id: id(8), pieces: [going[0], { ...going[1], state: "needs", ...QUESTION }, going[2]] }]);
  check("folded, a piece needs the user: it shows, the order line doesn't", [await card.locator("li").evaluateAll((all) => all.map((el) => el.dataset.piece)), await line.count(), await card.locator(".group-summary").textContent()], [["2"], 0, "1 building"]);
  await li(2).getByRole("radio").first().check();
  await button(li(2), "Submit").click(); await wait(200);
  check("answered while folded: its row is gone, focus on the fold button", [await card.locator("li").count(), await focus()], [0, "Show all 3"]);

  // ── Two orders at once: the older starts folded. ──
  await page.setViewportSize({ width: 1440, height: 900 });
  await groups([{ id: id(9), pieces: going }, { id: id(10), pieces: half.slice(0, 3) }]);
  check("stacked, oldest first: only the newest is open, 8 px apart", [await folded(), await card.evaluateAll(([a, b]) => Math.round(b.getBoundingClientRect().top - a.getBoundingClientRect().bottom))], [[true, false], 8]);

  // ── The worst case at 900×600: eight pieces with 80-character titles and three questions; the message box stays whole. ──
  const LONG = "A piece whose title has as many characters as Lokkit lets one have, all eighty of";
  const worst = Array.from({ length: 8 }, (_, n) => built(n + 1, { title: `${LONG}`.slice(0, 80), ...(n < 3 ? { state: "needs", ...QUESTION, at: `w${n}`, question: `${QUESTION.question} `.repeat(3).trim() } : { state: n === 3 ? "place" : "update" }) }));
  await page.setViewportSize({ width: 900, height: 600 });
  await groups([{ id: id(11), pieces: worst }]);
  const whole = () => panel.evaluate((el) => {
    const r = (s) => el.querySelector(s).getBoundingClientRect(), composer = r(".chat-composer"), centre = el.getBoundingClientRect(), stack = r(".group-stack");
    const box = el.querySelector(".group-list");
    return { composer: composer.bottom <= centre.bottom && composer.height > 80 && composer.top >= stack.bottom, card: stack.top >= r(".panel-header").bottom - 1, sideways: box.scrollWidth <= box.clientWidth && el.scrollWidth <= el.clientWidth, scrolls: box.scrollHeight > box.clientHeight };
  });
  const FITS = { composer: true, card: true, sideways: true, scrolls: true };
  check("900×600, folded: three questions scroll in the card, the message box is whole", [await folded(), await whole()], [[true], FITS]);
  await button(card, "Show all 8").click(); await wait();
  check("900×600, open: eight pieces scroll in the card, the message box is whole", await whole(), FITS);
  check("a long title is cut, its state is not", await row(5).evaluate((el) => { const name = el.querySelector(".group-name"), state = el.querySelector(".group-state"); return [name.scrollWidth > name.clientWidth, getComputedStyle(name).textOverflow, state.scrollWidth <= state.clientWidth + 1]; }), [true, "ellipsis", true]);
  await button(li(3), "Reply in your own words").click(); await wait();
  check("the box in the third question scrolls into view", await li(3).getByRole("textbox").evaluate((el) => { const box = el.closest(".group-list").getBoundingClientRect(), r = el.getBoundingClientRect(); return r.top >= box.top - 1 && r.bottom <= box.bottom + 1; }), true);
  await groups([{ id: id(12), pieces: worst }, { id: id(13), pieces: worst.map((p) => ({ ...p, buildId: undefined, planner: undefined })) }]);
  check("two such orders: the stack scrolls, the message box is whole", await panel.evaluate((el) => { const c = el.querySelector(".chat-composer").getBoundingClientRect(), s = el.querySelector(".group-stack"); return [c.bottom <= el.getBoundingClientRect().bottom, c.height > 80, s.scrollHeight > s.clientHeight]; }), [true, true, true]);

  // ── The transcript keeps following its end as the card grows. ──
  await page.setViewportSize({ width: 1440, height: 900 });
  await groups([]);
  await page.evaluate((h) => { for (let i = 0; i < 40; i++) window.lk.emit(h, { type: "text", id: `long${i}`, text: `Line ${i}. ${"More of it. ".repeat(12)}` }); }, HEADER);
  await wait(250);
  const atEnd = () => panel.locator(".chat-transcript").evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight < 2);
  const ends = [await atEnd()];
  await groups([{ id: id(14), pieces: half }]); await wait(); ends.push(await atEnd());
  await button(card, "Show less").click(); await wait(); ends.push(await atEnd());
  await button(card, "Show all 8").click(); await wait(); ends.push(await atEnd());
  check("a transcript at its end stays there as the card appears, folds and opens", ends, [true, true, true, true]);

  // ── Motion. ──
  await groups([{ id: id(15), pieces: going }]);
  const motion = () => card.evaluate((el) => [getComputedStyle(el.querySelector('.group-mark [data-icon="loader-circle"]')).animationName, getComputedStyle(el.querySelector(".group-head .icon")).transitionDuration !== "0s"]);
  await media([{ name: "prefers-reduced-motion", value: "no-preference" }]);
  const moves = await motion();
  await media([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await wait();
  check("the loader turns and the chevron moves; under reduced motion both stand still", [moves, await motion()], [["order-spin", true], ["none", false]]);

  // ── Screenshots. ──
  let shots = 0;
  const views = {
    going: [{ pieces: going }],
    asks: [{ pieces: [going[0], { ...going[1], state: "needs", ...QUESTION }, going[2]] }],
    hold: [{ pieces: [going[0], { ...going[1], ...HOLD }, { ...going[2], state: "ready", done: 6 }] }],
    states: [{ pieces: half }], more: [{ pieces: rest }],
    folder: [{ folder: folder.folder, pieces: folder.pieces }],
    stack: [{ pieces: going }, { pieces: half.slice(0, 3) }],
    worst: [{ pieces: worst }],
  };
  let next = 100;
  for (const [w, h] of [[900, 600], [900, 701], [1440, 900]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const scheme of ["light", "dark"]) {
      for (const rt of ["no-preference", "reduce"]) {
        await media([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-transparency", value: rt }, { name: "prefers-reduced-motion", value: "reduce" }]);
        for (const [name, list] of Object.entries(views)) {
          await groups(list.map((g) => ({ id: id(next++), ...g })));
          await page.screenshot({ path: `shots/groups-${w}x${h}-${scheme}-${rt === "reduce" ? "solid" : "glass"}-${name}.png` });
          shots += 1;
        }
      }
    }
  }
  await page.setViewportSize({ width: 900, height: 600 });
  await groups([{ id: id(next++), pieces: [going[0], { ...going[1], state: "needs", ...QUESTION }, going[2]] }]);
  await button(card, "Show all 3").click();
  await row(2).focus();
  await page.keyboard.press("Shift+Tab"); await page.keyboard.press("Tab");
  await page.screenshot({ path: "shots/groups-900x600-focus.png" });
  await row(3).hover();
  await page.screenshot({ path: "shots/groups-900x600-hover.png" });
  await media([]);
  check("screenshots taken", shots, 96);

  // ── An ended conversation: the card above its bar; Cancel order puts the focus on Resume. ──
  await page.setViewportSize({ width: 1440, height: 900 });
  await groups([{ id: id(next++), waits: true, pieces: [{ state: "plan-check", planner: P(3) }, built(6, { state: "behind" })] }]);
  await page.evaluate((h) => window.lk.exit(h, 0), HEADER); await wait(200);
  const endedAt = await panel.evaluate((el) => el.querySelector(".group-card").getBoundingClientRect().bottom <= el.querySelector(".past-bar, .chat-composer").getBoundingClientRect().top);
  check("ended: the card above the bar, waiting for the conversation to open", [endedAt, await line.locator(".order-words").textContent(), await table().then((t) => t.map((r) => r[0]))], [true, "Waits until you open Fix the header", ["clock", "clock"]]);
  await page.screenshot({ path: "shots/groups-1440x900-ended.png" });
  await button(line, "Cancel order").click(); await wait(250);
  check("ended, canceled: focus on Resume", await focus(), "Resume");
  return out.join("\n");
}
