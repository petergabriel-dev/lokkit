// Plans and notes (PlansPane.md "Lokkit UI"), in the whole window on fixtures: hidden at the start, its groups, folding,
// the focus with ⇧F6 and "← Plans", a plan that stops needing the user, the pane over the chat at 900×600, words that are
// only text, and 100 plans with 200 notes. Run by run.sh; returns one PASS or FAIL line per check.
async page => {
  const HEADER = "123e4567-e89b-42d3-a456-426614174000", LOGIN = "123e4567-e89b-42d3-a456-426614174001", PLANNER = "123e4567-e89b-42d3-a456-426614174002", OTHER = "123e4567-e89b-42d3-a456-426614174003";
  const out = [];
  const check = (name, got, want) => out.push(`${JSON.stringify(got) === JSON.stringify(want) ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(want) ? "" : ` want ${JSON.stringify(want)}`}`);
  const wait = (ms = 100) => page.waitForTimeout(ms);
  page.setDefaultTimeout(5000);
  const url = page.url();
  const load = async () => { await page.goto("about:blank"); await page.goto(url); await wait(200); };
  const pane = page.locator("aside.pane");
  const toggle = page.locator(".panel-toggle:visible");
  const menu = async (type) => { await page.evaluate((type) => window.lk.menu({ type }), type); await wait(); };
  const focused = () => page.evaluate(() => { const el = document.activeElement; return el.dataset.planId ?? el.getAttribute("aria-label") ?? (el.textContent.trim() || el.tagName); });
  const groups = () => pane.locator(".pane-group").evaluateAll((all) => all.map((g) => [g.querySelector("h3").textContent, ...[...g.querySelectorAll(".pane-row-title")].map((t) => t.textContent)]));
  const fold = (name) => pane.getByRole("button", { name, exact: true });
  const fill = async (extra = {}) => {
    await page.evaluate(({ HEADER, LOGIN, PLANNER, OTHER, extra }) => {
      const { lk } = window, at = (m) => `2026-12-22T10:${String(m).padStart(2, "0")}:00.000Z`;
      const plan = (id, m, more = {}) => ({ id, thread: "old", title: id, status: "draft", sha256: "x", bytes: 1, taskCount: 6, createdAt: at(m), ...more });
      const build = (id, plan, more = {}) => ({ id, plan, thread: `t-${id}`, cli: "claude", status: "active", baseBranch: "main", branch: "b", done: 3, total: 6, ticks: [], ready: false, live: true, conversation: HEADER, ...more });
      const note = (id, thread, m, type = "decision", text = `Note ${id}`) => ({ id, thread, type, text, createdAt: at(m) });
      lk.state.plans = [
        plan("Quiet hours", 1, { thread: PLANNER }), plan("Map zoom", 2, { status: "active", conversation: LOGIN }), plan("Station search", 3, { status: "active", conversation: HEADER }),
        plan("Offline tides", 4, { thread: OTHER }), plan("Adopted", 5), plan("Shipped", 6, { status: "completed", conversation: HEADER }), plan("Dropped", 7, { status: "cleared" }),
      ];
      lk.texts.Adopted = lk.texts.Dropped = "# A plan\n\nIts text.";
      lk.state.builds = [build("b-1", "Map zoom", { ready: true, done: 6, conversation: LOGIN }), build("b-2", "Station search"), build("b-3", "Shipped", { status: "merged", mergedAt: at(30) })];
      lk.state.notes = [note("n1", PLANNER, 1), note("n2", PLANNER, 2, "constraint"), note("n3", "t-b-2", 3), note("n4", LOGIN, 9, "preference"), note("n5", HEADER, 4, "requirement")];
      Object.assign(lk.state, extra);
      lk.push();
    }, { HEADER, LOGIN, PLANNER, OTHER, extra });
    await wait();
  };

  // Hidden when the window opens; the header's button, the menu and ⇧F6 show it; crossing 1,200 px hides it.
  for (const [w, h] of [[1680, 1050], [1280, 800], [1200, 800], [900, 600]]) {
    await page.setViewportSize({ width: w, height: h }); await load(); await fill();
    const start = await pane.count();
    await toggle.click(); await wait(); const pressed = await pane.count();
    await menu("toggle-plans"); const again = await pane.count();
    check(`${w}×${h}: hidden, then shown, then hidden`, [start, pressed, again], [0, 1, 0]);
  }
  await page.setViewportSize({ width: 1280, height: 800 }); await load(); await fill();
  await page.locator(".thread-item").filter({ hasText: "Fix the header" }).click(); await wait();
  await menu("focus-plans");
  check("⇧F6 shows it, on the first plan", await focused(), "Map zoom");
  await page.setViewportSize({ width: 1100, height: 800 }); await wait();
  check("crossing 1,200 px hides it", await pane.count(), 0);
  await page.setViewportSize({ width: 1280, height: 800 }); await wait();

  // Its groups: this conversation's plans first, then the newest; what is folded isn't drawn.
  check("the groups", await groups(), [["Needs you 1", "Map zoom"], ["In progress 1", "Station search"], ["Drafts 3", "Quiet hours", "Adopted", "Offline tides"], ["Done 1"], ["Cleared 1"], ["Notes without a plan 2"]]);
  check("a row: its state, its conversation, its bar and its Build", await pane.locator(".pane-list > li").nth(1).evaluate((li) => [li.querySelector(".pane-row-meta").textContent, li.querySelectorAll(".task-bar i[data-done]").length, li.querySelector(".pane-build").ariaLabel]), ["Building · 3/6 · Fix the header", 3, "Open its Build"]);
  check("nothing to press but opening and folding", await pane.getByRole("button").evaluateAll((all) => all.filter((b) => !b.matches(".pane-row, .pane-fold, .pane-build")).length), 0);
  await fold("2 notes on Quiet hours").click(); await wait(250);
  const row = pane.locator(".pane-list > li").nth(2);
  check("its notes: newest first, each with its type", [await row.locator(".note-text").allTextContents(), (await row.locator(".note-time").allTextContents()).map((t) => t.split(" · ")[0]), await fold("2 notes on Quiet hours").getAttribute("aria-expanded")], [["Note n2", "Note n1"], ["Constraint", "Decision"], "true"]);
  check("the arrow has turned", await fold("2 notes on Quiet hours").locator(".icon").evaluate((el) => getComputedStyle(el).transform), "matrix(0, 1, -1, 0, 0, 0)");
  await fold("Notes without a plan 2").click(); await wait();
  check("notes without a plan: this conversation's first", (await pane.locator(".pane-loose li").allTextContents()).map((t) => t.replace(/ · (?!Fix)[^·]*(?=Note)/, " | ")), ["Requirement · Fix the header | Note n5", "Preference · Fix the login | Note n4"]);

  // The keyboard: a row, its Build, then its notes.
  await pane.locator(".pane-row").nth(1).focus();
  const stops = [];
  for (let i = 0; i < 3; i++) { await page.keyboard.press("Tab"); stops.push(await focused()); }
  check("Tab: its Build, its notes, the next plan", stops, ["Open its Build", "1 note on Station search", "Quiet hours"]);
  await fold("Done 1").focus(); await page.keyboard.press("Enter"); await wait();
  check("Return unfolds Done", [await focused(), (await groups())[3]], ["Done 1", ["Done 1", "Shipped"]]);

  // A plan with no planner opens in place; "← Plans" goes back to its row, also in a group folded or changed meanwhile.
  await pane.locator('[data-plan-id="Adopted"]').click(); await wait();
  check("opened in place, read-only", [await pane.locator(".plan-title").textContent(), await pane.locator(".plan button").allTextContents()], ["Adopted", ["← Plans"]]);
  await page.evaluate(() => { window.lk.state.plans.find((p) => p.id === "Adopted").status = "cleared"; window.lk.push(); }); await wait();
  await pane.getByRole("button", { name: "← Plans" }).click(); await wait();
  check("← Plans: its group unfolds, and the focus is on its row", [await focused(), (await groups()).find(([g]) => g.startsWith("Cleared"))], ["Adopted", ["Cleared 2", "Dropped", "Adopted"]]);
  await pane.locator('[data-plan-id="Quiet hours"]').click(); await wait(250);
  check("a planner's plan opens its window", await page.locator("dialog.worker-modal").evaluate((el) => el.open), true);
  await page.keyboard.press("Escape"); await wait(200);
  check("and closing it comes back to the row", await focused(), "Quiet hours");
  await page.locator(".thread-item").filter({ hasText: "Fix the login" }).click(); await wait();
  check("another conversation in view: its plans come first", (await groups())[2], ["Drafts 2", "Offline tides", "Quiet hours"]);

  // The count and the group agree, and a requested Build moves its plan.
  const count = () => page.locator(".threads .thread-item").evaluateAll((all) => all.reduce((n, el) => n + Number(/(\d+) needs? you/.exec(el.textContent)?.[1] ?? 0), 0));
  check("as many as the conversations count", [await count(), (await groups())[0][0]], [1, "Needs you 1"]);
  await page.evaluate((HEADER) => { Object.assign(window.lk.state.plans.find((p) => p.id === "Quiet hours"), { conversation: HEADER, buildRequest: { cli: "claude", at: "2026-12-22T10:10:00.000Z" } }); window.lk.push(); }, HEADER); await wait();
  check("a requested Build needs the user, in both", [await count(), (await groups())[0]], [2, ["Needs you 2", "Map zoom", "Quiet hours"]]);

  // With both columns hidden, F6 and ⇧F6 show neither behind the worker window; without it, F6 shows Conversations.
  await load(); await fill();
  await page.getByRole("group", { name: /^Planner: Plan the header/ }).getByRole("button", { name: "Open", exact: true }).click(); await wait(250);
  await menu("toggle-threads");
  const columns = async () => [await page.locator("dialog.worker-modal").evaluate((el) => el.open), await page.locator(".left").count(), await pane.count()];
  const hidden = await columns();
  await menu("focus-threads"); await menu("focus-plans"); const behind = await columns();
  await page.keyboard.press("Escape"); await wait(200); await menu("focus-threads");
  check("F6 and ⇧F6 with the worker window open show neither column", [hidden, behind, await columns()], [[true, 0, 0], [true, 0, 0], [false, 1, 0]]);

  // Over the chat at 900×600: Escape and the x close it and return the focus.
  await page.setViewportSize({ width: 900, height: 600 }); await load(); await fill();
  await toggle.focus(); await page.keyboard.press("Enter"); await wait();
  check("900×600: over the chat, whole, with an x", await pane.evaluate((el) => { const r = el.getBoundingClientRect(); return [getComputedStyle(el).position, r.width, r.right <= 900 && r.bottom <= 600 && r.top >= 0, el.querySelector(".pane-head button").ariaLabel, el.querySelector(".pane-body").scrollHeight > el.querySelector(".pane-body").clientHeight]; }), ["fixed", 340, true, "Hide plans and notes", true]);
  await menu("focus-plans"); await page.keyboard.press("Escape"); await wait();
  check("Escape closes it, back to its button", [await pane.count(), await focused()], [0, "Show plans and notes"]);
  await page.keyboard.press("Enter"); await wait(); await pane.getByRole("button", { name: "Hide plans and notes" }).click(); await wait();
  check("so does the x", [await pane.count(), await focused()], [0, "Show plans and notes"]);

  // Nothing yet, and only what folds.
  await page.setViewportSize({ width: 1280, height: 800 }); await load();
  await menu("focus-plans");
  check("nothing yet: the words, and the focus on the pane", [await pane.locator(".pane-body").textContent(), await focused()], ["No plans or notes yet.", "Plans and notes"]);
  await fill({ plans: [], builds: [] }); await menu("focus-plans");
  check("only notes: the focus on the first fold", await focused(), "Notes without a plan 5");

  // Hostile and long words, and many of them.
  const bad = `<img src=x onerror="window.paneRan=1"> <b>bold</b> [a](https://example.com) ${"unbroken".repeat(30)}`;
  await fill();
  await page.evaluate(({ bad, PLANNER }) => {
    const { state } = window.lk, at = (i) => new Date(Date.UTC(2026, 10, 1, 0, i)).toISOString();
    state.plans = Array.from({ length: 100 }, (_, i) => ({ id: `p${i}`, thread: i ? `t${i}` : PLANNER, title: i ? `Plan ${i}` : bad, status: ["draft", "completed", "cleared"][i % 3], sha256: "x", bytes: 1, taskCount: 1, createdAt: at(i ? i : 999) }));
    state.builds = [];
    state.notes = Array.from({ length: 200 }, (_, i) => ({ id: `n${i}`, thread: i < 100 ? PLANNER : "gone", type: "lesson", text: i ? `Note ${i}` : bad, createdAt: at(i ? i : 999) }));
    window.lk.push();
  }, { bad, PLANNER }); await wait(200);
  check("100 plans, 200 notes: the counts", (await groups()).map(([name]) => name), ["Drafts 34", "Done 33", "Cleared 33", "Notes without a plan 100"]);
  const ms = await page.evaluate(async () => {
    const start = performance.now();
    for (const button of document.querySelectorAll(".pane-group > h3 > .pane-fold, .pane-list > li:first-child > .pane-fold")) button.click();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return performance.now() - start;
  });
  check("everything unfolded, well within a second", [await pane.locator(".pane-row").count(), await pane.locator(".note-text").count(), ms < 1000], [100, 200, true]);
  check("words are only text, and nothing widens the pane", await pane.evaluate((el) => { const body = el.querySelector(".pane-body"); return [body.querySelectorAll("img, a, b").length, "paneRan" in window, body.scrollWidth <= body.clientWidth, el.offsetWidth, [...el.querySelectorAll("button")].every((b) => b.offsetHeight >= 24)]; }), [0, false, true, 340, true]);
  return out.join("\n");
}
