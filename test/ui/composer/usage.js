// The Usage panel (UsagePanel.md): its rows' states, the keyboard, the room it leaves Conversations, and when it reads
// again, in the whole window on fixtures. The page's clock is moved by hand, so nothing waits for a minute. Run by run.sh;
// returns one PASS or FAIL line per check.
async page => {
  const out = [];
  const check = (name, got, want) => out.push(`${JSON.stringify(got) === JSON.stringify(want) ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(want) ? "" : ` want ${JSON.stringify(want)}`}`);
  const wait = (ms = 100) => page.waitForTimeout(ms);
  page.setDefaultTimeout(5000);
  const index = page.url().split("?")[0];
  const load = async (query) => { await page.goto("about:blank"); await page.goto(`${index}?app&${query}`); await wait(200); };
  // An agent's row, as the screen shows it: each piece of text in sight, without the words only a screen reader gets.
  const row = (n) => page.evaluate((n) => {
    const item = document.querySelectorAll(".usage-agent")[n], texts = [];
    const walk = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const el = walk.currentNode.parentElement;
      if (walk.currentNode.data.trim() && el.checkVisibility() && !el.closest(".visually-hidden")) texts.push(walk.currentNode.data.trim());
    }
    return texts.join(" ").replace(/\s+/g, " ");
  }, n);
  const bars = (n) => page.locator(".usage-agent").nth(n).locator("meter").evaluateAll((all) => all.filter((el) => el.checkVisibility()).map((el) => el.value));
  const open = () => page.locator(".usage-details").evaluateAll((all) => all.map((el) => el.open));
  const focused = () => page.evaluate(() => document.activeElement.closest(".usage-agent")?.querySelector(".usage-name").textContent ?? (document.activeElement.textContent.trim() || document.activeElement.tagName));
  const reads = () => page.evaluate(() => ["claude", "codex"].map((cli) => window.lk.calls.filter((c) => c.name === "getUsage" && c.args[0] === cli).length));
  const amber = (n) => page.evaluate((n) => {
    const probe = document.createElement("i");
    probe.className = "usage-left"; probe.dataset.low = ""; document.body.append(probe);
    const low = getComputedStyle(probe).color;
    probe.removeAttribute("data-low");
    const plain = getComputedStyle(probe).color;
    probe.remove();
    const color = getComputedStyle([...document.querySelectorAll(".usage-agent")[n].querySelectorAll(".usage-left")].find((el) => el.checkVisibility())).color;
    return color === low && low !== plain;
  }, n);

  await load("usage=ok,low");
  check("collapsed: the 5-hour limit, its bar and its reset", [await row(0), await bars(0), await amber(0)], ["Claude Code 72% left 5 hours · resets in 2h 14m", [72], false]);
  check("low: in words, and in amber", [await row(1), await bars(1), await amber(1)], ["Codex Low · 18% left 5 hours · resets in 2h 14m", [18], true]);
  await page.locator(".usage-summary").first().click(); await wait();
  check("expanded: every limit, and the summary keeps the name", [(await row(0)).replace(/Resets \w+day, [\d: ]+(AM|PM)?/g, "Resets later"), await bars(0), await open()],
    ["Claude Code 5 hours 72% left Resets in 2h 14m Weekly 94% left Resets later Weekly · Opus 40% left Resets later", [72, 94, 40], [true, false]]);

  await load("usage=reached,none");
  check("limit reached", [await row(0), await bars(0), await amber(0)], ["Claude Code Limit reached 5 hours · resets in 2h 14m", [0], true]);
  check("no limits: nothing to expand", [await row(1), await bars(1), await page.locator(".usage-details").count()], ["Codex No limits reported", [], 1]);

  // One model's limit counts only for the conversation that uses the model.
  await load("usage=near,ok");
  check("another model's low limit isn't shown", await row(0), "Claude Code 72% left 5 hours · resets in 2h 14m");
  await page.evaluate(() => { window.lk.state.threads[0].model = "opus"; window.lk.push(); });
  await page.locator(".threads .thread").first().click(); await wait();
  check("in use, it adds one line", [await row(0), await bars(0), await amber(0)], ["Claude Code 72% left 5 hours · resets in 2h 14m Weekly · Opus : 18% left", [72], false]);
  await page.locator(".usage-summary").first().click(); await wait();
  check("expanded, the line goes", await page.locator(".usage-near").first().evaluate((el) => el.checkVisibility()), false);
  await load("usage=weekly,ok");
  check("a used-up weekly limit takes the row", [(await row(0)).replace(/resets \w+, [\d: ]+(AM|PM)?/, "resets later"), await bars(0), await amber(0)], ["Claude Code Limit reached Weekly · resets later", [0], true]);

  await load("usage=failed,ok");
  check("failed, with Try again", [await row(0), await reads()], ["Claude Code Couldn't read limits Try again", [1, 1]]);
  await page.evaluate(() => { window.lk.usage.claude = "ok"; window.lk.delay = 300; });
  await page.getByRole("button", { name: "Try again: Claude Code" }).press("Enter"); await wait();
  check("Try again reads at once, and the focus stays on its row", [await row(0), await focused(), await reads()], ["Claude Code Checking…", "Claude Code", [2, 1]]);
  await wait(400);
  check("and its limits show", await row(0), "Claude Code 72% left 5 hours · resets in 2h 14m");

  await load("signedout=claude,codex");
  const fills = () => page.evaluate(() => { const [column, list] = [".left", ".threads"].map((s) => document.querySelector(s).getBoundingClientRect().height); return column === list; });
  check("no agent: no panel, and Conversations fills the column", [await page.locator(".usage").count(), await fills(), await reads()], [0, true, [0, 0]]);

  // Keyboard: from the list to the rows to the composer's side.
  await load("usage=ok,ok");
  await page.locator(".threads-new").focus();
  const stops = [];
  for (let i = 0; i < 4; i++) { await page.keyboard.press("Tab"); stops.push(await page.evaluate(() => [document.activeElement.className, Boolean(document.activeElement.closest(".left"))])); }
  check("Tab goes from New conversation to the rows, each agent, then out of the column", [stops[0], stops[1], stops[2], stops[3][1]], [["thread", true], ["usage-summary", true], ["usage-summary", true], false]);
  await page.locator(".usage-summary").first().focus();
  const states = [];
  for (const key of ["Enter", "Enter", "Space", "Space"]) { await page.keyboard.press(key); states.push((await open())[0]); }
  check("Return and Space expand and collapse", states, [true, false, true, false]);
  await page.evaluate(() => window.lk.menu({ type: "focus-threads" })); await wait();
  check("F6 goes to the conversations", await page.evaluate(() => document.activeElement.classList.contains("thread")), true);
  await load("empty&usage=ok,ok");
  await page.evaluate(() => window.lk.menu({ type: "focus-threads" })); await wait();
  check("with none, F6 goes to New conversation", await page.evaluate(() => document.activeElement.ariaLabel), "New conversation");
  await page.evaluate(() => window.lk.menu({ type: "toggle-threads" })); await wait();
  check("hiding Conversations hides Usage", await page.locator(".left, .usage").count(), 0);

  // The smallest window, both agents expanded, one with the longest model name.
  await page.setViewportSize({ width: 900, height: 600 });
  await load("usage=ok,long");
  const wide = () => page.evaluate(() => [document.querySelector(".left").getBoundingClientRect().width, ...[".usage", ".usage-list"].map((s) => { const el = document.querySelector(s); return el.scrollWidth <= el.clientWidth; })]);
  check("a 40-character model name, collapsed: no sideways scroll", [await wide(), (await row(1)).startsWith("Codex Low · 18% left Weekly · W")], [[248, true, true], true]);
  for (const summary of await page.locator(".usage-summary").all()) await summary.click();
  await page.evaluate(() => {
    const [first] = window.lk.state.threads;
    for (let i = 0; i < 6; i++) window.lk.state.threads.push({ ...first, id: `123e4567-e89b-42d3-a456-42661417410${i}`, title: `Conversation ${i}` });
    window.lk.push();
  });
  await wait();
  check("and expanded", [await wide(), await open()], [[248, true, true], [true, true]]);
  check("what is left is never cut", await page.locator(".usage-left").evaluateAll((all) => all.filter((el) => el.checkVisibility()).every((el) => el.scrollWidth <= el.clientWidth || getComputedStyle(el).display === "inline")), true);
  const room = await page.evaluate(() => {
    const box = (el) => el.getBoundingClientRect();
    const [column, list, add, usage] = [".left", ".threads", ".threads-new", ".usage"].map((s) => box(document.querySelector(s)));
    const rows = [...document.querySelectorAll(".threads .thread")].filter((el) => {
      const r = box(el);
      return r.top >= add.bottom && r.bottom <= list.bottom && document.elementFromPoint(r.left + 20, r.top + 4)?.closest(".thread") === el && document.elementFromPoint(r.left + 20, r.bottom - 4)?.closest(".thread") === el;
    }).length;
    return { rows: rows >= 3, add: add.top >= list.top && list.bottom < usage.top, half: usage.height <= column.height / 2, page: document.documentElement.scrollHeight <= innerHeight };
  });
  check("New conversation and three rows stay in sight at 900×600", room, { rows: true, add: true, half: true, page: true });
  const last = page.locator(".usage-limits > li").last();
  await last.scrollIntoViewIfNeeded();
  check("the panel scrolls to its last limit", await last.evaluate((el) => el.getBoundingClientRect().bottom <= document.querySelector(".usage").getBoundingClientRect().bottom), true);

  // The clock, last: it stays installed.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.clock.install();
  await load("usage=ok,ok");
  await page.evaluate(() => { window.lk.usage.claude = "failed"; });
  await page.clock.fastForward(61_000); await wait();
  check("a minute later nothing is read again", [await reads(), await row(0)], [[1, 1], "Claude Code 72% left 5 hours · resets in 2h 13m"]);
  await page.getByRole("button", { name: "Resume" }).click(); await wait(200);
  const id = await page.evaluate(() => window.lk.state.threads[0].id);
  for (const status of ["working", "idle"]) await page.evaluate(([id, status]) => window.lk.emit(id, { type: "status", status }), [id, status]);
  await page.clock.fastForward(61_000); await wait();
  check("a turn's end reads its agent alone; failed, the old numbers stay with their age", [await reads(), await row(0)], [[2, 1], "Claude Code 72% left 5 hours · resets in 2h 12m Updated 2 minutes ago"]);
  for (let i = 0; i < 3; i++) { await page.clock.fastForward(61_000); await wait(50); }
  check("5 minutes on, the other agent is read again", await reads(), [2, 2]);
  // Hidden, the reads go on; shown again, the numbers are there with no new read.
  await page.evaluate(() => { window.lk.usage.claude = "ok"; window.lk.menu({ type: "toggle-threads" }); }); await wait();
  for (let i = 0; i < 5; i++) { await page.clock.fastForward(61_000); await wait(50); }
  const hidden = await reads();
  check("with Conversations hidden, the reads go on", [await page.locator(".usage").count(), hidden.map((n) => n > 2)], [0, [true, true]]);
  await page.evaluate(() => window.lk.menu({ type: "toggle-threads" })); await wait(20);
  check("shown again, the numbers are there with no new read", [(await row(0)).slice(0, 20), await reads()], ["Claude Code 72% left", hidden]);
  return out.join("\n");
}
