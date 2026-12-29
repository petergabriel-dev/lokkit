// Orders for several features (GroupCard.md) in the whole window on fixtures (app.tsx's window.lk.groups): every state of
// the table, the card's place and width, the questions and holds with their answers, refusals and focus, typing while the
// state changes, folding by the window's height, stacks, an ended conversation, the message box whole beside eight pieces
// and three questions at 900×600, the keyboard alone, reduced motion, and the screenshots at 900×600, 900×701 and
// 1440×900, light and dark, glass and Reduce transparency, in out/ui-composer/shots. Then one large feature (ADR-0050): its
// head, rows and order line, the question about the whole, a merged row and a piece's window, with their own screenshots.
// Run by run.sh; returns one PASS or FAIL line per check.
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
    const box = el.querySelector(".group-list") ?? el.querySelector(".group-card");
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

  // ── One large feature: where each piece and the whole stand, as the pictures 02 to 06 have it. ──
  await page.setViewportSize({ width: 1440, height: 900 });
  const TRIPS = ["Trips and stops", "Day view", "Share a trip", "Trip reminders"];
  const feature = (states, more = {}) => [{ branch: "trip-planner", feature: { title: "trip planner", base: "main" }, said: "Add a trip planner: pick stations for each day, see all their tides together, and share the trip. Plan it, build it, and merge it when it's done.",
    pieces: states.map((s, i) => ({ title: TRIPS[i], ...s })), ...more }];
  const merged = (n) => built(n, { state: "done" });
  const all = [1, 2, 3, 4].map(merged);
  const ASKS = { state: "needs", reason: "The tests failed", at: "w1", question: "The whole keeps a trip's times in UTC, and main's new widget shows local time. Which one should both use?", options: [{ label: "Local time", note: "The trips change, as the user reads them" }, { label: "UTC", note: "The widget changes" }] };
  const features = {
    base: feature([built(1, { state: "building", done: 2, total: 5 }), ...[2, 3, 4].map(() => ({ state: "after", after: [1] }))]),
    side: feature([merged(1), built(2, { state: "building", done: 4, total: 5 }), built(3, { state: "building", done: 2, total: 4 }), { state: "planning", planner: P(4) }]),
    line: feature([merged(1), merged(2), built(3, { state: "conflict", with: ["Day view"], files: ["src/trips/trip.ts"] }), built(4, { state: "next" })]),
    stuck: feature([merged(1), merged(2), built(3, { state: "needs", ...QUESTION }), merged(4)]),
    tests: feature(all, { whole: { state: "tests" } }),
    asks: feature(all, { whole: ASKS }),
    hold: feature(all, { whole: { state: "needs", reason: "The setup command failed (exit 1)", at: "w2" } }),
    eight: feature([], { feature: { title: `${"trip planner that keeps every station and every tide of ".repeat(2)}`.slice(0, 80), base: "main" }, whole: undefined, pieces: Array.from({ length: 8 }, (_, n) => ({ title: LONG.slice(0, 80), ...(n < 2 ? built(n + 1, { state: n ? "building" : "done", done: 4 }) : { state: "after", after: Array.from({ length: n }, (_, i) => i + 1) }) })) }),
  };
  let own = 300;
  const show = async (name, more = {}) => { const at = id(own++); await groups(features[name].map((g) => ({ id: at, ...g, ...more }))); return at; };
  const words = () => line.locator(".order-words").textContent();
  await show("base");
  check("a feature's head: the badge, its title and the count, and its name", [(await card.locator(".group-head > span").allTextContents()).slice(0, 3), await card.getAttribute("aria-label")], [["Feature", "Trip planner", "0 of 4 merged"], "Trip planner, feature"]);
  check("what waits for another says for which, and doesn't open", [(await table())[1], await row(2).getAttribute("aria-disabled"), await words()], [["2", "Starts after 1", "", false, true], "true", "One at a time into trip-planner, then all of it into main"]);
  await show("line");
  await row(1).click(); await wait(250);
  check("a merged row opens Chat", await tabOf(), "Chat");
  await page.keyboard.press("Escape"); await wait(250);
  await row(3).click(); await wait(250);
  check("a finished one still opens Review", await tabOf(), "Review");
  await page.keyboard.press("Escape"); await wait(250);
  const same9 = id(own++);
  const steps = [];
  for (const state of ["next", "update", "check", "tests", "merge"]) { await groups(feature(all, { id: same9, whole: { state } })); steps.push([await line.locator(".icon").first().getAttribute("data-icon"), await words()]); }
  check("the whole, step by step", steps, [["clock", "Next to go into main"], [T, "Bringing in the latest main"], [T, "Fix the header is checking all 4 together before main"], [T, "Lokkit is testing all 4 together before main"], [T, "Merging all 4 into main"]]);
  const spins = () => line.locator(".icon").first().evaluate((el) => getComputedStyle(el).animationName);
  await media([{ name: "prefers-reduced-motion", value: "no-preference" }]);
  const turned = await spins();
  await media([{ name: "prefers-reduced-motion", value: "reduce" }]); await wait();
  check("its loader turns, and stands still under reduced motion", [turned, await spins()], ["order-spin", "none"]);
  await media([]);

  // The question about the whole: announced and counted once; the keyboard, a refusal, typing through an update; then the order line.
  const needing = () => page.evaluate(() => window.lk.calls.filter((c) => c.name === "reportTab").at(-1)?.args[0].needs ?? 0);
  const had = await needing();
  await groups(feature(all, { id: same9, whole: ASKS }));
  check("said once, and counted once in the tab and the conversation", [await news.textContent(), await needing() - had, /1 needs you/i.test(await page.getByRole("button", { name: /Fix the header/ }).first().textContent())], ["Trip planner needs you.", 1, true]);
  const about = card.locator(".group-whole");
  check("under its own heading, above the order line, which stays while open", [await card.getByRole("heading", { name: "The whole feature" }).count(), await about.evaluate((el) => el.nextElementSibling.className), await line.count()], [1, "order", 1]);
  check("its mark and state line up with the rows'", await card.evaluate((el) => { const at = (s) => Math.round(el.querySelector(s).getBoundingClientRect().left); return at(".group-whole .group-mark") - at("[data-piece='1'] .group-mark"); }), 0);
  await about.getByRole("radio").first().focus();
  await page.keyboard.press("Space"); await page.keyboard.press("ArrowDown");
  await refuse("answerPiece", "The feature isn't waiting for an answer.");
  await page.keyboard.press("Tab"); await page.keyboard.press("Enter"); await wait(150);
  check("refused: the reason, the choice and the focus stay", [await about.getByRole("alert").textContent(), await about.getByRole("radio").nth(1).isChecked(), await focus()], ["The feature isn't waiting for an answer.", true, "Submit"]);
  await page.keyboard.press("Enter"); await wait(200);
  const onLine = () => page.evaluate(() => document.activeElement.className);
  check("sent without a piece: the focus is on the order line", [(await calls("answerPiece")).at(-1), await about.count(), await onLine(), await words()], [[same9, null, "UTC"], 0, "order-line", "Fix the header is checking all 4 together before main"]);
  await groups(feature(all, { id: same9, whole: { ...ASKS, at: "w3", question: undefined, options: undefined } }));
  await button(about, "Reply in your own words").click(); await wait();
  check("the box's own label", await about.getByRole("textbox", { name: "Your answer about the whole feature" }).count(), 1);
  await page.keyboard.type("Use local ");
  await groups(feature(all, { id: same9, whole: { ...ASKS, at: "w3" } }));
  await page.keyboard.type("time");
  check("typed through the question's arrival", await about.getByRole("textbox").inputValue(), "Use local time");
  await page.keyboard.press("Escape"); await wait();
  await groups(feature(all, { id: same9, whole: features.hold[0].whole }));
  await button(about, "Try again").click(); await wait(200);
  check("Try again: about the whole, and the focus on the order line", [(await calls("retryGroup")).at(-1), await onLine()], [[same9, null], "order-line"]);
  await groups(feature(all, { id: same9, whole: { ...ASKS, at: "w4" } }));
  await button(card, "Show less").click(); await wait();
  check("folded: the question shows, the order line and the rows don't, and there is no summary", [await about.count(), await line.count(), await card.locator("li").count(), await card.locator(".group-summary").count()], [1, 0, 0, 0]);
  await about.getByRole("radio").first().check(); await button(about, "Submit").click(); await wait(200);
  check("answered while folded: the order line is there, with the focus", [await line.count(), await onLine()], [1, "order-line"]);

  // A piece's window: the feature's branch in the order line, in Review's bar and behind "…".
  const BRANCH = "a-trip-planner-with-forty-characters-now";
  const window3 = async (branch) => {
    const at = id(own++);
    await groups(features.line.map((g) => ({ ...g, id: at, branch, pieces: g.pieces.map((p) => (p.title === "Share a trip" ? built(3, { title: p.title, state: "next" }) : p)) })));
    await page.evaluate(([b, branch, group]) => {
      const commits = [1, 2, 3, 4].map((n) => ({ sha: String(n).repeat(40), title: `Share a trip: part ${n}`, kind: "task", files: [{ status: "M", path: "src/share.ts" }], diff: `diff --git a/src/share.ts b/src/share.ts\n--- a/src/share.ts\n+++ b/src/share.ts\n@@ -1,2 +1,2 @@\n export const share = 1;\n-const part = 0;\n+const part = ${n};\n`, truncated: false }));
      window.lk.reviews[b] = { ok: true, review: { head: "a".repeat(40), title: "Share a trip", baseBranch: branch, branch: `lokkit/${b}`, baseMoved: false, commits, uncommitted: [], leftOut: [], docs: { errors: [], warnings: [] }, merge: { kind: "ff", regenerate: false, duplicateAdrs: [] } } };
      window.lk.state.orders = [{ id: "o-000000000001", phase: "line", build: true, merge: true, plan: `p-${b.slice(2)}`, buildId: b, conversation: "Fix the header", conversationId: "123e4567-e89b-42d3-a456-426614174000", said: "Add a trip planner", group, branch, after: "Day view" }];
      window.lk.push();
    }, [B(3), branch, at]);
    await wait();
    if (await row(3).count() === 0) await button(card, "Show all 4").click();
    await row(3).click(); await wait(250);
  };
  await window3("trip-planner");
  const detail = modal.locator(".worker-more dl > div");
  const terms = async () => { await modal.getByRole("button", { name: "Details and actions" }).click(); await wait(); const got = await detail.evaluateAll((all) => all.map((el) => [el.querySelector("dt").textContent, el.querySelector("dd").textContent])); return got.at(-1); };
  check("a piece's window names the feature's branch", [await modal.locator(".order-words").textContent(), await modal.getByText("4 commits, ready to go into trip-planner").count(), await terms()], ["Next to merge into trip-planner", 1, ["Merges into", "trip-planner"]]);
  await page.keyboard.press("Escape"); await page.keyboard.press("Escape"); await wait(250);
  let taken = 0;
  for (const [w, h] of [[900, 600], [1440, 900]]) for (const scheme of ["light", "dark"]) for (const rt of ["no-preference", "reduce"]) {
    await page.setViewportSize({ width: w, height: h });
    await media([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-transparency", value: rt }, { name: "prefers-reduced-motion", value: "reduce" }]);
    await window3(BRANCH);
    const [, value] = await terms();
    const cut = await detail.last().evaluate((el) => el.querySelector("dd").scrollWidth > el.querySelector("dd").clientWidth || el.querySelector("dt").scrollWidth > el.querySelector("dt").clientWidth);
    if (value !== BRANCH || cut) check(`${w} ${scheme} ${rt}: the branch wraps in the details`, [value, cut], [BRANCH, false]);
    await page.screenshot({ path: `shots/feature-${w}x${h}-${scheme}-${rt === "reduce" ? "solid" : "glass"}-window.png` }); taken++;
    await page.keyboard.press("Escape"); await page.keyboard.press("Escape"); await wait(250);
  }
  await page.evaluate(() => { window.lk.state.orders = []; });
  for (const [w, h] of [[900, 600], [900, 701], [1440, 900]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const scheme of ["light", "dark"]) for (const rt of ["no-preference", "reduce"]) {
      await media([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-transparency", value: rt }, { name: "prefers-reduced-motion", value: "reduce" }]);
      for (const name of Object.keys(features)) {
        await show(name);
        await page.screenshot({ path: `shots/feature-${w}x${h}-${scheme}-${rt === "reduce" ? "solid" : "glass"}-${name}.png` }); taken++;
      }
    }
  }
  check("screenshots of a feature taken", taken, 104);
  await page.setViewportSize({ width: 900, height: 600 });
  const fits = {};
  for (const name of ["eight", "asks", "stuck", "tests"]) {
    await show(name);
    const got = [await whole()];
    await button(card, `Show all ${name === "eight" ? 8 : 4}`).click(); await wait();
    got.push(await whole());
    fits[name] = got.every((g) => g.composer && g.card && g.sideways);
    if (name !== "tests") await page.screenshot({ path: `shots/feature-900x600-open-${name}.png` });
  }
  check("900×600, folded and open: the message box is whole and nothing scrolls sideways", fits, { eight: true, asks: true, stuck: true, tests: true });
  await show("eight");
  check("the feature's title is cut, its count is not", await card.evaluate((el) => { const t = el.querySelector(".group-title"), n = el.querySelector(".group-progress"); return [t.scrollWidth > t.clientWidth, getComputedStyle(t).textOverflow, n.scrollWidth <= n.clientWidth + 1, el.scrollWidth <= el.clientWidth]; }), [true, "ellipsis", true, true]);
  await media([]);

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
