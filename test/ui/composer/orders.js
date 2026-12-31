// Orders (OrderLine.md): the order line in the whole window on fixtures (app.tsx's window.lk.orders): every phase's
// icon, words and buttons on each row kind and on each worker-window tab, Cancel order's focus, no Cancel order once
// stopped, an order that waits for its branch, a piece of a larger order in its window, a long reason wrapping and a long message cut, the turning icon stopping under reduced motion, and the
// screenshots at 900×600 and 1440×900, light and dark, glass and Reduce transparency, in out/ui-composer/shots. Run by
// run.sh; returns one PASS or FAIL line per check.
async page => {
  const out = [];
  const check = (name, got, want) => out.push(`${JSON.stringify(got) === JSON.stringify(want) ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(want) ? "" : ` want ${JSON.stringify(want)}`}`);
  const wait = (ms = 150) => page.waitForTimeout(ms);
  const cdp = await page.context().newCDPSession(page);
  const media = (features) => cdp.send("Emulation.setEmulatedMedia", { features });
  const orders = (phase, extra = {}) => page.evaluate(([phase, extra]) => window.lk.orders(phase, extra), [phase, extra]);
  const centre = page.locator(".centre main:not([hidden])");
  const ROWS = { build: /^Build: Ship search/, request: /^Build requested: Add filters/, planner: /^Planner: Plan the header/ };
  const row = (kind) => centre.getByRole("group", { name: ROWS[kind] });
  // A line's icon, its words, the text beside them, and its buttons.
  const line = (scope) => scope.locator(".order").first().evaluate((el) => [
    el.querySelector(".order-line > .icon")?.dataset.icon ?? null,
    el.querySelector(".order-words")?.textContent ?? null,
    el.querySelector(".order-beside")?.textContent ?? null,
    [...el.querySelectorAll(".order-actions button")].map((b) => b.textContent),
  ]);
  const focus = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent.trim() ?? "");
  await wait(250);

  // ── Every phase on each row kind: icon, words, buttons; the line closes the card; the row's state words. ──
  const C = "Fix the header";
  const PLAN = "It checks the plan there, then builds it.";
  const expected = {
    open: { build: ["git-merge", "Merges when it's done", null, ["Cancel order"]], request: ["git-merge", "Builds when the plan is saved", null, ["Cancel order"]], planner: ["git-merge", "Builds when the plan is saved, then merges when it's done", null, ["Cancel order"]] },
    next: { build: ["git-merge", `${C} checks it next`, null, ["Cancel order"]], request: ["git-merge", `${C} checks it next`, null, ["Cancel order"]], planner: ["git-merge", `${C} checks it next`, null, ["Cancel order"]] },
    checks: { build: ["loader-circle", `${C} is checking it before it merges`, null, ["Cancel order"]], request: ["loader-circle", `${C} is checking the plan before it builds`, null, ["Cancel order"]], planner: ["loader-circle", `${C} is checking the plan before it builds`, null, ["Cancel order"]] },
    tests: { build: ["loader-circle", "Lokkit is running the tests before it merges", null, ["Cancel order"]] },
    line: { build: ["clock", "Next to merge into main", "After Day view", ["Cancel order"]] },
    behind: { build: ["clock", "Waits to merge into main", "After Day view", ["Cancel order"]] },
    update: { build: ["loader-circle", "Bringing it up to date", "With main", ["Cancel order"]] },
    conflict: { build: ["loader-circle", "Fixing a conflict before it merges", `With Day view, in src/search/index.ts. Then ${C} checks it.`, ["Cancel order"]] },
    away: { build: ["clock", "Waits until you're back on main", null, ["Switch to main", "Cancel order"]], request: ["clock", "Waits until you're back on main", null, ["Switch to main", "Cancel order"]], planner: ["clock", "Waits until you're back on main", null, ["Switch to main", "Cancel order"]] },
    dirty: { build: ["clock", "Waits until the files on main are committed", null, ["Show files", "Cancel order"]] },
    waits: { build: ["clock", `Waits until you open ${C}`, "It checks the Build there, then merges it.", ["Open conversation", "Cancel order"]], request: ["clock", `Waits until you open ${C}`, PLAN, ["Open conversation", "Cancel order"]], planner: ["clock", `Waits until you open ${C}`, PLAN, ["Open conversation", "Cancel order"]] },
    stopped: { build: ["circle-alert", "Order stopped", "The Build needs you. Nothing was merged.", []], request: ["circle-alert", "Order stopped", "The Build needs you. Nothing was built.", []], planner: ["circle-alert", "Order stopped", "The Build needs you. Nothing was merged.", []] },
  };
  const words = { open: "Done · 3/3", next: "Done · 3/3", checks: "Done · 3/3", tests: "Done · 3/3", line: "Next to merge · 3/3", behind: "Waits to merge · 3/3", update: "Done · 3/3", conflict: "Fixing a conflict · 3/3", away: "Waiting for you · 3/3", dirty: "Waiting for you · 3/3", waits: "Waiting for you · 3/3", stopped: "Ready to review · 3/3" };
  for (const phase of Object.keys(expected)) {
    await orders(phase);
    await wait();
    // Only a Build has tests to run, or a place in the line.
    for (const kind of Object.keys(expected[phase])) {
      check(`${phase}, ${kind} row`, await line(row(kind)), expected[phase][kind]);
      check(`${phase}, ${kind} row: the card's last line, its message only in the title`, await row(kind).evaluate((card) => [card.lastElementChild.className, card.querySelector(".order-line").title]), ["order", `From your message: “${{ build: "merge it when it's done", request: "build it", planner: "plan it, build it and merge it" }[kind]}”`]);
    }
    check(`${phase}: the Build row's words`, await row("build").locator(".work-state").textContent(), words[phase]);
  }

  // ── The worker window: the line after the error and before the tabs, on every tab, with the user's message. ──
  await orders("open");
  await wait();
  const modal = page.locator("dialog.worker-modal");
  await row("build").getByRole("button", { name: "Open", exact: true }).click();
  await wait(250);
  for (const tab of ["Chat", "Plan & tasks", "Review"]) {
    await modal.getByRole("tab", { name: tab }).click();
    await wait(200);
    const placed = await modal.evaluate((el) => {
      const order = el.querySelector(".order"), tabs = el.querySelector('[role="tablist"]'), error = el.querySelector(".worker-error");
      return [!!order && !!(order.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING), !error || !!(error.compareDocumentPosition(order) & Node.DOCUMENT_POSITION_FOLLOWING)];
    });
    check(`window, ${tab}: after the error, before the tabs`, placed, [true, true]);
    check(`window, ${tab}: the line with the message`, await line(modal), ["git-merge", "Merges when it's done", "“merge it when it's done”", ["Cancel order"]]);
  }
  // Cancel order: at once, no confirmation; the line goes and focus moves to the selected tab.
  await modal.locator(".order").getByRole("button", { name: "Cancel order" }).click();
  await wait(250);
  check("window: Cancel order sends at once, the line goes, focus on the selected tab", [await page.evaluate(() => window.lk.calls.filter((c) => c.name === "cancelOrder").map((c) => c.args[0])), await modal.locator(".order").count(), await focus()], [["r-00000000000a"], 0, "Review"]);
  await page.keyboard.press("Escape");
  await wait(250);

  // On a row: focus goes to its Open button.
  await orders("waits");
  await wait();
  await row("request").locator(".order").getByRole("button", { name: "Cancel order" }).click();
  await wait(300);
  check("row: the line goes, focus on the row's Open", [await row("request").locator(".order").count(), await focus(), await page.evaluate(() => document.activeElement.closest('[role="group"]')?.getAttribute("aria-label") ?? "")], [0, "Open", "Build requested: Add filters"]);

  // No Cancel order once stopped, anywhere.
  await orders("stopped");
  await wait();
  check("stopped: no Cancel order on any row", await centre.locator(".order").getByRole("button", { name: "Cancel order" }).count(), 0);

  // ── A long reason wraps; a long message is cut with "…". ──
  const reason = `The tests didn't pass: ${"a failing check in the search index ".repeat(8)}`;
  await page.setViewportSize({ width: 900, height: 600 });
  await orders("stopped", { reason });
  await wait();
  const wraps = await row("build").locator(".order-beside").evaluate((el) => [el.textContent.startsWith("The tests didn't pass"), el.textContent.endsWith("Nothing was merged."), el.getBoundingClientRect().height > parseFloat(getComputedStyle(el).lineHeight) * 1.5, el.scrollWidth <= el.clientWidth]);
  check("a long reason wraps, whole", wraps, [true, true, true, true]);
  await orders("open", { said: `merge it when it's done, ${"and keep the header as it is ".repeat(10)}` });
  await wait();
  await row("build").getByRole("button", { name: "Open", exact: true }).click();
  await wait(250);
  const cut = await modal.locator(".order-beside").evaluate((el) => [getComputedStyle(el).textOverflow, getComputedStyle(el).whiteSpace, el.scrollWidth > el.clientWidth, el.getBoundingClientRect().height <= parseFloat(getComputedStyle(el).lineHeight) * 1.5]);
  check("a long message is cut on one line", cut, ["ellipsis", "nowrap", true, true]);
  check("the words and the button still show whole", await modal.locator(".order").evaluate((el) => [...el.querySelectorAll(".order-words, .order-actions button")].every((e) => e.scrollWidth <= e.clientWidth + 1 && e.getBoundingClientRect().width > 0)), true);
  await page.keyboard.press("Escape");
  await wait(250);

  // ── The line (ADR-0048): a conflict's variants, and a long title and path are cut, never the words or the button. ──
  for (const [name, extra, text] of [
    ["several files", { files: ["src/a.ts", "src/b.ts", "src/c.ts"] }, `With Day view, in src/a.ts and 2 more. Then ${C} checks it.`],
    ["several Builds", { with: ["Day view", "Trip map"] }, `With Day view and 1 more, in src/search/index.ts. Then ${C} checks it.`],
    ["no Build known", { with: [] }, `In src/search/index.ts. Then ${C} checks it.`],
    ["a correction", { with: undefined, files: undefined }, `Then ${C} checks it.`],
  ]) {
    await orders("conflict", extra);
    await wait();
    check(`conflict, ${name}`, (await line(row("build")))[2], text);
  }
  const LONG = { after: "Day view ".repeat(12).trim(), with: ["Day view ".repeat(12).trim()], files: [`src/${"deep/".repeat(39)}a.ts`] };
  for (const phase of ["line", "conflict"]) {
    await orders(phase, LONG);
    await wait();
    const fits = () => row("build").locator(".order-line").evaluate((el) => {
      const beside = el.querySelector(".order-beside"), card = el.closest(".work-card");
      return [beside.scrollWidth > beside.clientWidth, el.getBoundingClientRect().right <= card.getBoundingClientRect().right, el.scrollWidth <= el.clientWidth, [...el.querySelectorAll(".order-words, button")].every((e) => e.scrollWidth <= e.clientWidth + 1 && e.getBoundingClientRect().width > 0)];
    });
    check(`${phase}: a long title and path are cut on the row, and nothing widens`, await fits(), [true, true, true, true]);
  }
  await row("build").getByRole("button", { name: "Open", exact: true }).click();
  await wait(250);
  check("conflict, window: a long title and path are cut on one line", await modal.locator(".order-beside").evaluate((el) => [getComputedStyle(el).textOverflow, el.scrollWidth > el.clientWidth, el.getBoundingClientRect().height <= parseFloat(getComputedStyle(el).lineHeight) * 1.5]), ["ellipsis", true, true]);
  // Tab goes on to Cancel order, and Enter sends it.
  const before = await page.evaluate(() => window.lk.count("cancelOrder"));
  await modal.locator(".order").getByRole("button", { name: "Cancel order" }).focus();
  await page.keyboard.press("Enter");
  await wait(250);
  check("conflict, window: Cancel order by keyboard", [await page.evaluate(() => window.lk.count("cancelOrder")) - before, await modal.locator(".order").count()], [1, 0]);
  await page.keyboard.press("Escape");
  await wait(250);

  // ── A single order waits for its branch (ADR-0052): the attention look, the message in the window only, a branch name of
  // 255 characters whole on nothing wider than the card, one announcement for the whole wait, Cancel order by keyboard. ──
  await orders("open", { branch: "main" });
  await wait();
  check("away while the Build is at work: its words, and the row's", [await line(row("build")), await row("build").locator(".work-state").textContent()], [["git-merge", "Merges when it's done and you're back on main", null, ["Cancel order"]], "Building · 1/3"]);
  const look = (scope) => scope.locator(".order-line").evaluate((el) => {
    const probe = el.appendChild(document.createElement("i")), color = (e) => getComputedStyle(e).color;
    probe.style.color = "var(--attention)";
    const attention = color(probe);
    probe.style.color = "var(--ink)";
    const ink = color(probe);
    probe.remove();
    return [color(el.querySelector(".order-words")) === attention, color(el.querySelector(".icon")) === attention, getComputedStyle(el).borderTopColor === attention, color(el.querySelector(".order-words")) === ink, getComputedStyle(el.querySelector(".icon")).animationName];
  });
  check("away while the Build is at work: the plain look", await look(row("build")), [false, false, false, true, "none"]);
  await orders("away"); await wait();
  const high = () => row("build").locator(".order-line").evaluate((el) => el.getBoundingClientRect().height);
  check("away on main: one line, as high as before", await high(), 36);
  await orders("dirty"); await wait();
  check("dirty on main: one line, as high as before", await high(), 36);
  const NAME = `fix/${"tiles-".repeat(42)}`.slice(0, 255);
  for (const [w, h] of [[900, 600], [1440, 900]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const [phase, words] of [["away", `Waits until you're back on ${NAME}`], ["dirty", `Waits until the files on ${NAME} are committed`], ["open", `Merges when it's done and you're back on ${NAME}`]]) {
      const whole = (scope) => scope.locator(".order-line").evaluate((el) => {
        const words = el.querySelector(".order-words"), buttons = [...el.querySelectorAll("button")], box = (e) => e.getBoundingClientRect(), card = el.closest(".work-card, dialog"), cancel = buttons.at(-1);
        // Beside the words, or on a line of their own under them; the icon is on the words' own line.
        const apart = (e) => box(e).left >= box(words).right || box(e).top >= box(words).bottom;
        return [words.textContent, words.scrollWidth <= words.clientWidth, words.scrollHeight <= words.clientHeight + 1, el.scrollWidth <= el.clientWidth, box(el).right <= box(card).right, buttons.every((b) => b.scrollWidth <= b.clientWidth + 1 && b.scrollHeight <= b.clientHeight + 1 && box(b).left >= box(el).left && box(b).right <= box(el).right && box(b).bottom <= box(el).bottom && apart(b)) && box(cancel).height === 28 && box(el.querySelector(".icon")).bottom <= box(words).bottom && box(el.querySelector(".icon")).top >= box(words).top];
      });
      await orders(phase, { branch: NAME });
      await wait();
      check(`${phase}, a branch of 255 characters on a row at ${w}`, await whole(row("build")), [words, true, true, true, true, true]);
      if (phase === "open") continue;
      check(`${phase}: the attention look`, await look(row("build")), [true, true, true, false, "none"]);
      await row("build").getByRole("button", { name: "Open", exact: true }).click();
      await wait(250);
      check(`${phase}, a branch of 255 characters in the window at ${w}`, await whole(modal), [words, true, true, true, true, true]);
      await page.keyboard.press("Escape");
      await wait(250);
    }
  }
  for (const phase of ["away", "dirty"]) {
    await orders(phase);
    await wait();
    await row("build").getByRole("button", { name: "Open", exact: true }).click();
    await wait(250);
    check(`${phase}, window: with the message, read as a status`, [await line(modal), await modal.locator(".order-line").getAttribute("role"), await modal.locator(".order-line").evaluate((el) => document.getElementById(el.getAttribute("aria-describedby")).textContent)],
      [["clock", phase === "away" ? "Waits until you're back on main" : "Waits until the files on main are committed", "“merge it when it's done”", [phase === "away" ? "Switch to main" : "Show files", "Cancel order"]], "status", "From your message: “merge it when it's done”"]);
    if (phase === "dirty") {
      await modal.locator(".order").getByRole("button", { name: "Cancel order" }).focus();
      await page.keyboard.press("Enter");
      await wait(250);
      check("dirty, window: Cancel order by keyboard, focus on the selected tab", [await modal.locator(".order").count(), await page.evaluate(() => document.activeElement?.getAttribute("role"))], [0, "tab"]);
    }
    await page.keyboard.press("Escape");
    await wait(250);
  }
  await orders("away");
  await wait();
  await row("request").locator(".order").getByRole("button", { name: "Cancel order" }).focus();
  await page.keyboard.press("Enter");
  await wait(300);
  check("away, row: Cancel order by keyboard, focus on the row's Open", [await row("request").locator(".order").count(), await focus()], [0, "Open"]);

  // ── Switch to ‹branch› (piece 3), by keyboard: the same switch as the branch list's, on a row and in the window. ──
  const asked = () => page.evaluate(() => window.lk.calls.splice(0).filter((c) => c.name === "gitSwitch").map(({ args: [{ to, how, from, yes }] }) => [to, how, from, yes ?? false]));
  const where = () => page.evaluate(() => { const el = document.activeElement; return [el.getAttribute("role") ?? el.tagName, (el.getAttribute("aria-label") ?? el.textContent).trim(), el.closest('[role="group"]')?.getAttribute("aria-label") ?? ""]; });
  const switchTo = (scope) => scope.locator(".order").getByRole("button", { name: "Switch to main" });
  const ask = page.locator("dialog.switch-dialog[open]");
  /** On map-tiles, and what the next switches answer: "ok" switches as the server does, and the orders go on. */
  const answers = (...next) => page.evaluate((next) => {
    const { lk } = window;
    lk.state.git = { ...structuredClone(lk.gitCases.main), branch: "map-tiles" };
    lk.push();
    const answer = async () => {
      const now = next.shift();
      if (next.length) lk.answers.gitSwitch = answer;
      if (now !== "ok") return now;
      lk.state.git.branch = "main";
      lk.orders("next");
      return { ok: true, switched: { along: 3 } };
    };
    lk.answers.gitSwitch = answer;
  }, next);
  const WORK = { ok: false, ask: { to: "main", how: "here", work: [{ kind: "build", title: "Quiet hours", state: "", done: 2, total: 5 }], along: 3 } };
  const ROW = ["BUTTON", "Open", "Build: Ship search"];
  await orders("away"); await answers("ok"); await wait(); await asked();
  await switchTo(row("build")).focus(); await page.keyboard.press("Enter"); await wait(300);
  check("row, Switch to main: the folder switches, the line changes, and the focus is on the row's Open", [await asked(), await line(row("build")), (await where()).slice(0, 2)], [[["main", "here", "map-tiles", false]], ["git-merge", `${C} checks it next`, null, ["Cancel order"]], ROW.slice(0, 2)]);
  await orders("away"); await answers({ ok: false, error: "A merge is in progress in the project folder. Finish it first." }); await wait();
  // Twice, before the answer: one request.
  await asked(); await page.evaluate(() => { window.lk.delay = 300; });
  await switchTo(row("build")).focus(); await page.keyboard.press("Enter"); await page.keyboard.press("Enter"); await wait(700);
  await page.evaluate(() => { window.lk.delay = 30; });
  check("row: a refusal is under the line, not in the pane, and the button keeps the focus; Return twice asked once", [(await asked()).length, await row("build").locator('.order-error[role="alert"]').allTextContents(), await page.locator(".git-alert").count(), (await where())[1]], [1, ["A merge is in progress in the project folder. Finish it first."], 0, "Switch to main"]);
  await answers(WORK, "ok"); await asked(); await page.keyboard.press("Enter"); await wait(300);
  check("row: open work asks in the dialog, and the refusal is gone", [await ask.locator(".dialog-title").textContent(), await row("build").locator(".order-error").count(), (await where())[1]], ["Switch to main?", 0, "Stay on map-tiles"]);
  await page.keyboard.press("Tab"); await page.keyboard.press("Enter"); await wait(300);
  check("row: Switch in the dialog, and the focus is on the row's Open", [await asked(), await ask.count(), (await where()).slice(0, 2)], [[["main", "here", "map-tiles", false], ["main", "here", "map-tiles", true]], 0, ROW.slice(0, 2)]);
  for (const how of ["Stay", "Switch"]) {
    await orders("away"); await answers(WORK, "ok"); await wait();
    await row("build").getByRole("button", { name: "Open", exact: true }).click(); await wait(250);
    await switchTo(modal).focus(); await page.keyboard.press("Enter"); await wait(300);
    check(`window, ${how}: the dialog is over the worker window`, [await modal.count(), await ask.count(), await page.evaluate(() => { const r = document.querySelector("dialog.switch-dialog").getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + 30)?.closest("dialog").className; })], [1, 1, "dialog switch-dialog"]);
    if (how === "Stay") {
      await page.screenshot({ path: "shots/orders-switch-over-window.png" });
      await page.keyboard.press("Escape"); await wait(300);
      check("window: Escape closes only that dialog, and the focus is on the button again", [await modal.count(), await ask.count(), (await where())[1]], [1, 0, "Switch to main"]);
    } else {
      await page.keyboard.press("Tab"); await page.keyboard.press("Enter"); await wait(300);
      check("window: Switch, and the focus is on the selected tab", [await modal.count(), await ask.count(), (await where())[0], (await line(modal))[1]], [1, 0, "tab", `${C} checks it next`]);
    }
    await page.evaluate(() => { delete window.lk.answers.gitSwitch; });
    await page.keyboard.press("Escape"); await wait(250);
  }
  await orders("away"); await answers("ok"); await wait();
  await row("build").getByRole("button", { name: "Open", exact: true }).click(); await wait(250);
  await switchTo(modal).focus(); await page.keyboard.press("Enter"); await wait(300);
  check("window, Switch to main at once: the focus is on the selected tab", [(await line(modal))[1], (await where())[0]], [`${C} checks it next`, "tab"]);
  await page.keyboard.press("Escape"); await wait(250);
  // It waits for the checkout: the button keeps the focus, and is pressable again.
  await orders("away"); await answers("ok"); await wait();
  await page.evaluate(() => { window.lk.answers.gitSwitch = () => new Promise(() => { window.lk.state.git.switching = { to: "main", isNew: false, commits: false, waits: true }; window.lk.push(); }); });
  await switchTo(row("build")).focus(); await page.keyboard.press("Enter"); await wait(300);
  check("row: a switch that waits is in the pane, and the button is free with the focus on it", [await page.locator(".git-wait").textContent(), await switchTo(row("build")).getAttribute("aria-busy"), (await where())[1]], ["Switching to main when the checkout is free.Cancel", null, "Switch to main"]);
  await page.evaluate(() => { delete window.lk.state.git; window.lk.push(); }); await wait();

  // ── Show files (piece 4), by keyboard: the pane's files panel, from a row, the window, and with the left column hidden. ──
  const showFiles = (scope) => scope.locator(".order").getByRole("button", { name: "Show files" });
  const files = page.getByRole("dialog", { name: "Uncommitted on main" });
  const counts = page.locator(".git-counts button").first();
  const dirty = async (count = 3) => {
    await page.evaluate((files) => { window.lk.state.git = { ...structuredClone(window.lk.gitCases.main), files }; window.lk.push(); }, count);
    await orders("dirty"); await wait();
  };
  /** The panel, the worker window, and where the focus is; then Escape gives it to the pane's button. */
  const shown = async (name, field = "Commit message", button = true) => {
    await page.keyboard.press("Enter"); await wait(300);
    check(`${name}: the files panel is open, no window is over it, and the focus is in it`, [await files.isVisible(), await page.locator("dialog[open]").count(), !button || await counts.getAttribute("aria-expanded"), await files.evaluate((el) => el.contains(document.activeElement)), await page.evaluate(() => { const el = document.activeElement; return el.getAttribute("aria-label") ?? el.labels?.[0]?.textContent ?? el.getAttribute("role"); })], [true, 0, button ? "true" : true, true, field]);
  };
  const escaped = async (name, button = counts) => {
    await page.keyboard.press("Escape"); await wait(250);
    check(`${name}: Escape closes it, and the focus is on the pane's button`, [await files.count(), await button.evaluate((el) => el === document.activeElement)], [0, true]);
  };
  await dirty();
  await showFiles(row("build")).focus(); await shown("Show files on a row"); await page.screenshot({ path: "shots/orders-show-files.png" }); await escaped("Show files on a row");
  await row("build").getByRole("button", { name: "Open", exact: true }).click(); await wait(250);
  await showFiles(modal).focus(); await shown("Show files in the window"); await escaped("Show files in the window");
  const toggle = () => page.evaluate(() => window.lk.menu({ type: "toggle-threads" }));
  await toggle(); await wait();
  check("the left column is hidden", await page.locator(".git-pane").count(), 0);
  await showFiles(row("build")).focus(); await shown("with the left column hidden"); await escaped("with the left column hidden");
  await toggle(); await wait();
  await row("build").getByRole("button", { name: "Open", exact: true }).click(); await wait(250);
  await showFiles(modal).focus(); await shown("in the window, with the left column hidden"); await escaped("in the window, with the left column hidden");
  // Only an agent settings file: the pane doesn't count it, so it has no button for the files. Lokkit doesn't commit it, and the panel says so.
  await page.evaluate(() => { window.lk.kept = window.lk.files; window.lk.files = { files: [], settings: { path: ".claude/settings.json", count: 1 } }; }); await dirty(0);
  await showFiles(row("build")).focus(); await shown("only an agent settings file", "Uncommitted on main", false);
  check("only an agent settings file: the panel says Lokkit doesn't commit it", await files.locator(".git-panel-body").textContent(), "Nothing to commit.Lokkit never commits agent settings files. Commit .claude/settings.json with git.");
  await page.screenshot({ path: "shots/orders-show-files-settings.png" }); await escaped("only an agent settings file", page.locator(".git-branch"));
  await page.evaluate(() => { window.lk.files = window.lk.kept; }); await dirty();
  // Committed from there: the line changes, as main says it.
  await showFiles(row("build")).focus(); await shown("before a commit");
  await page.keyboard.type("Tide alerts"); await page.keyboard.press("Enter"); await wait(300);
  await orders("next"); await wait();
  check("after the commit: the order goes on, and the focus is in the pane", [await files.count(), await line(row("build")), await page.evaluate(() => document.activeElement.closest(".git-pane") !== null)], [0, ["git-merge", `${C} checks it next`, null, ["Cancel order"]], true]);
  // Cancel order runs: Show files does nothing.
  await dirty(); await page.evaluate(() => { window.lk.answers.cancelOrder = () => new Promise(() => {}); });
  await row("build").locator(".order").getByRole("button", { name: "Cancel order" }).focus(); await page.keyboard.press("Enter"); await wait();
  await showFiles(row("build")).focus(); await page.keyboard.press("Enter"); await wait();
  check("while Cancel order runs: Show files is off and does nothing", [await showFiles(row("build")).getAttribute("aria-disabled"), await files.count()], ["true", 0]);
  await page.evaluate(() => { delete window.lk.answers.cancelOrder; delete window.lk.state.git; window.lk.push(); }); await wait();

  // ── A piece of an order for several (ADR-0049): its words in its own window, and no Cancel order there. ──
  const PIECE = { group: "g-0123456789ab", branch: "main" };
  const why = `Which clock should both use? ${"The two plans read the time in different ways. ".repeat(5)}`.trim();
  const said = { build: "“merge it when it's done”", request: "“build it”", planner: "“plan it, build it and merge it”" };
  const pieces = {
    open: { build: ["git-merge", "Merges into main when it's done", said.build, []], request: ["git-merge", "Builds when the plan is saved", said.request, []], planner: ["git-merge", "Builds when the plan is saved, then merges into main", said.planner, []] },
    place: { request: ["clock", "Builds when another is done", said.request, []] },
    held: { build: ["circle-alert", "Can't merge until you decide", why, []], request: ["circle-alert", "Can't build until you decide", why, []] },
    line: { build: ["clock", "Next to merge into main", "After Day view", []] },
    tests: { build: ["loader-circle", "Lokkit is running the tests before it merges", said.build, []] },
    waits: { build: ["clock", `Waits until you open ${C}`, "It checks the Build there, then merges it.", ["Open conversation"]] },
  };
  const openWindow = async (kind) => {
    await row(kind).getByRole("button", { name: "Open", exact: true }).click();
    await wait(250);
  };
  for (const phase of Object.keys(pieces)) {
    for (const kind of Object.keys(pieces[phase])) {
      await orders(phase, phase === "held" ? { ...PIECE, reason: why } : PIECE);
      await wait();
      await openWindow(kind);
      check(`a piece, ${phase}, ${kind} window`, await line(modal), pieces[phase][kind]);
      if (phase === "held") check(`a piece, held, ${kind}: the waits look, its question whole, nothing widens`, await modal.locator(".order-line").evaluate((el) => {
        const beside = el.querySelector(".order-beside"), color = (e) => getComputedStyle(e).color, probe = document.createElement("i");
        probe.style.color = "var(--attention)";
        el.append(probe);
        const attention = color(probe);
        probe.remove();
        return [color(el.querySelector(".order-words")) === attention, color(el.querySelector(".icon")) === attention, getComputedStyle(el).borderTopColor === attention, beside.getBoundingClientRect().height > parseFloat(getComputedStyle(beside).lineHeight) * 1.5, beside.scrollWidth <= beside.clientWidth, el.scrollWidth <= el.clientWidth];
      }), [true, true, true, true, true, true]);
      await page.keyboard.press("Escape");
      await wait(250);
    }
  }

  // ── The turning icon stops under reduced motion. ──
  const spin = () => row("build").locator(".order-line > .icon").evaluate((el) => getComputedStyle(el).animationName);
  for (const phase of ["checks", "tests", "update", "conflict"]) {
    await media([{ name: "prefers-reduced-motion", value: "no-preference" }]);
    await orders(phase);
    await wait();
    const turning = await spin();
    await media([{ name: "prefers-reduced-motion", value: "reduce" }]);
    await wait();
    check(`${phase} turns, and stands still under reduced motion`, [turning, await spin()], ["order-spin", "none"]);
    await media([]);
  }

  // ── The project's test command failed: its row, as Sessions.postFailedTests sends it, then the order's notice. ──
  const conversation = await page.evaluate(() => window.lk.state.orders[0].conversationId);
  await page.evaluate((id) => window.lk.opened(id), conversation);
  await wait();
  await page.evaluate((id) => {
    window.lk.emit(id, { type: "tool", id: "order-tests-1", name: "Shell", summary: "npm test", state: "failed", detail: "1 failing\n\n  header keeps its height\n    AssertionError: 48 !== 56\n" });
    window.lk.emit(id, { type: "notice", id: "order-1", level: "info", text: "Order stopped: The test command failed (exit 1). Nothing was merged." });
  }, conversation);
  await wait();
  const failed = page.locator(".preview", { has: page.locator(".preview-text", { hasText: /^npm test$/ }) }).last();
  check("failed tests: the command, and failed", await failed.locator(".preview-line").evaluate((el) => [el.querySelector(".icon").dataset.icon, el.querySelector(".preview-text").textContent, el.querySelector(".preview-failed")?.textContent]), ["square-terminal", "npm test", "failed"]);
  await failed.locator(".preview-line").click();
  await wait();
  check("failed tests: the output's end, opened", (await failed.textContent()).includes("AssertionError: 48 !== 56"), true);

  // ── Screenshots: rows in each phase, and the window, at both sizes, light and dark, glass and solid. ──
  let shots = 0;
  for (const [w, h] of [[900, 600], [1440, 900]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const scheme of ["light", "dark"]) {
      for (const rt of ["no-preference", "reduce"]) {
        await media([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-transparency", value: rt }]);
        const tag = `${w}x${h}-${scheme}-${rt === "reduce" ? "solid" : "glass"}`;
        for (const phase of ["open", "checks", "tests", "line", "behind", "update", "conflict", "away", "dirty", "waits", "stopped"]) {
          await orders(phase);
          await wait(200);
          await row("planner").scrollIntoViewIfNeeded();
          await page.screenshot({ path: `shots/orders-${tag}-rows-${phase}.png` });
          shots += 1;
        }
        await failed.scrollIntoViewIfNeeded();
        await page.screenshot({ path: `shots/orders-${tag}-tests-failed.png` });
        shots += 1;
        await orders("open", { branch: "main" });
        await wait(200);
        await row("build").scrollIntoViewIfNeeded();
        await page.screenshot({ path: `shots/orders-${tag}-rows-open-away.png` });
        shots += 1;
        // Nothing of a waiting order moves, so Reduce motion shows the same.
        await orders("away");
        await media([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-transparency", value: rt }, { name: "prefers-reduced-motion", value: "reduce" }]);
        await wait(200);
        await row("planner").scrollIntoViewIfNeeded();
        await page.screenshot({ path: `shots/orders-${tag}-still-rows-away.png` });
        shots += 1;
        await media([{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-transparency", value: rt }]);
        for (const [phase, name, extra] of [["tests", "tests"], ["line", "line"], ["conflict", "conflict"], ["waits", "waits"], ["away", "away"], ["dirty", "dirty"], ["open", "open-away", { branch: "main" }]]) {
          await orders(phase, extra);
          await wait();
          await row("build").getByRole("button", { name: "Open", exact: true }).click();
          await wait(300);
          await page.screenshot({ path: `shots/orders-${tag}-window-${name}.png` });
          shots += 1;
          await page.keyboard.press("Escape");
          await wait(250);
        }
        for (const [phase, kind] of [["held", "build"], ["place", "request"], ["open", "planner"]]) {
          await orders(phase, phase === "held" ? { ...PIECE, reason: why } : PIECE);
          await wait();
          await openWindow(kind);
          await page.screenshot({ path: `shots/orders-${tag}-piece-${phase}.png` });
          shots += 1;
          await page.keyboard.press("Escape");
          await wait(250);
        }
      }
    }
  }
  await media([]);
  check("screenshots taken", shots, 192);
  return out.join("\n");
}
