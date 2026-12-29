// A large feature's split in a conversation (ApprovalCards.md, SplitCard): what a click and a reply send, what is announced
// and counted, where the focus goes, how each card ends, and a screenshot of each state at 900, 1280 and 1440 px, light,
// dark and Reduce transparency, in out/ui-composer/shots/split-*.png. Run by run.sh; returns one PASS or FAIL line per check.
async page => {
  const out = [];
  const check = (name, got, want) => out.push(`${JSON.stringify(got) === JSON.stringify(want) ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(want) ? "" : ` want ${JSON.stringify(want)}`}`);
  const wait = (ms = 120) => page.waitForTimeout(ms);
  page.setDefaultTimeout(5000);
  const HEADER = "123e4567-e89b-42d3-a456-426614174000";
  const pane = page.locator(".centre main:not([hidden])");
  const card = pane.getByRole("region", { name: "Split to approve" });
  const emit = (...events) => page.evaluate(([h, events]) => { for (const e of events) window.lk.emit(h, e); }, [HEADER, events]);
  const index = page.url().split("?")[0];
  const cdp = await page.context().newCDPSession(page);
  const media = (scheme, solid) => cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-transparency", value: solid ? "reduce" : "no-preference" }] });
  const start = async () => {
    await page.goto("about:blank"); await page.goto(`${index}?app`);
    await page.getByRole("button", { name: /Fix the header/ }).first().click(); await wait();
    await page.evaluate((h) => window.lk.opened(h), HEADER); await wait();
  };
  const FOUR = [
    { title: "Trips and stops", line: "What the other three need: a trip, its days and its stops.", after: [] },
    { title: "Day view", line: "One screen with a day's stops and the next tide at each.", after: [1] },
    { title: "Share a trip", line: "The whole trip as one picture.", after: [1] },
    { title: "Trip reminders", line: "An alert before each stop.", after: [1] },
  ];
  const ask = (more = {}) => ({ type: "split", id: "s1", title: "trip planner", branch: "trip-planner", base: "main", build: true, merge: true, pieces: FOUR, ...more });
  const end = (state) => ({ type: "splitEnded", id: "s1", state });
  const said = { type: "user", id: "u9", text: "Add a trip planner: pick stations for each day, see all their tides together, and share the trip. Plan it, build it, and merge it when it's done." };
  const why = { type: "text", id: "a8", text: "This is too much for one plan. Three of the parts need the same thing first: a saved trip with its stops. So I'd build that, then the other three side by side." };
  const status = (s) => ({ type: "status", status: s });
  const focus = () => page.evaluate(() => { const at = document.activeElement; return at === document.body ? "body" : at.className || at.tagName; });
  const calls = () => page.evaluate(() => window.lk.calls.filter((c) => c.name === "approveSplit" || c.name === "send").map((c) => [c.name, ...c.args]));
  const needs = () => page.evaluate(() => window.lk.calls.filter((c) => c.name === "reportTab").at(-1)?.args[0].needs);
  const row = () => page.getByRole("button", { name: /Fix the header/ }).first().textContent();
  const button = (name) => card.getByRole("button", { name, exact: true });
  const ended = () => card.locator(".approval-end").textContent();

  // Its arrival, in a turn that then ends: said once, counted once, and it takes no focus.
  await page.setViewportSize({ width: 1280, height: 800 });
  await start();
  const [before, had] = [await focus(), await needs()];
  await emit(said, status("working"), why, ask()); await wait();
  check("its arrival takes no focus", await focus(), before);
  check("it is said, in Lokkit's words", await pane.locator("[role=status]").evaluateAll((all) => all.filter((el) => el.textContent === "A split is waiting for you").length), 1);
  await emit(status("idle")); await wait();
  check("idle: the tab counts it, and the conversation's row says so", [await needs() - had, /1 needs you/i.test(await row())], [1, true]);
  check("each piece is read with what it waits for", await card.getByRole("listitem").evaluateAll((all) => all.map((el) => el.innerText.replace(/\s*\n+\s*/g, " | "))), FOUR.map((p, i) => `${i + 1}. ${p.title} | ${i ? "After 1" : "First"} | ${p.line}`));

  // A refusal, then a second try, with the keyboard alone: the card's id, once for each.
  await page.evaluate(() => { window.lk.delay = 250; window.lk.answers.approveSplit = { ok: false, error: "The project is on side, not main. Check out main, then approve the split again." }; });
  await button("Approve split").focus();
  await page.keyboard.press("Enter"); await page.keyboard.press("Enter"); await wait(60);
  check("starting: said, busy, both buttons off, the focus kept", [await ended(), await card.getAttribute("aria-busy"), await card.getByRole("button").evaluateAll((all) => all.map((b) => b.getAttribute("aria-disabled"))), await focus()], ["Starting…", "true", ["true", "true"], "button button-primary"]);
  await button("Reply in your own words").click({ force: true });
  check("and the other button does nothing meanwhile", await card.getByRole("textbox").count(), 0);
  await wait(400);
  check("refused: the reason, and both buttons work again", [await card.getByRole("alert").textContent(), await ended(), await card.getByRole("button").evaluateAll((all) => all.map((b) => b.getAttribute("aria-disabled")))], ["The project is on side, not main. Check out main, then approve the split again.", "", [null, null]]);
  await page.evaluate(() => { delete window.lk.answers.approveSplit; window.lk.delay = 0; });
  await button("Approve split").focus(); await page.keyboard.press("Enter"); await wait();
  check("approved: no buttons, no reason, the focus on the head, nothing counted", [await ended(), await card.getByRole("button").count(), await card.getByRole("alert").count(), await focus(), await needs() - had, /needs you/i.test(await row())], ["Approved", 0, 0, "approval-head", 0, false]);
  check("each click carried the card's id alone", await calls(), [["approveSplit", "s1"], ["approveSplit", "s1"]]);

  // A reply in its place: Escape and Cancel take it back, a refusal keeps the text, and sent it is the user's own message.
  await start();
  await emit(said, ask(), status("idle")); await wait();
  const words = button("Reply in your own words");
  await words.focus(); await page.keyboard.press("Enter"); await wait();
  check("the box, in place of the buttons, has the focus", [await card.getByRole("button").allTextContents(), await card.getByLabel("What should change?").evaluate((el) => el === document.activeElement)], [["Send", "Cancel"], true]);
  await page.keyboard.press("Escape"); await wait();
  check("Escape gives the focus back", await words.evaluate((el) => el === document.activeElement), true);
  await words.click(); await wait(); await button("Cancel").click(); await wait();
  check("Cancel too", await words.evaluate((el) => el === document.activeElement), true);
  await page.keyboard.press("Enter"); await wait();
  await page.keyboard.type("Leave out the reminders.");
  await page.evaluate(() => { window.lk.answers.send = false; });
  await page.keyboard.press("Tab"); await page.keyboard.press("Enter"); await wait();
  check("refused: the text stays, with the reason", [await card.getByRole("textbox").inputValue(), await card.getByRole("alert").textContent(), await ended()], ["Leave out the reminders.", "Lokkit couldn't send your reply: the session isn't running.", ""]);
  await page.evaluate((h) => { window.lk.answers.send = (id, text) => { window.lk.emit(h, { type: "splitEnded", id: "s1", state: "notStarted" }); window.lk.emit(h, { type: "user", id: "u10", text }); return true; }; }, HEADER);
  await button("Send").focus(); await page.keyboard.press("Enter"); await wait();
  check("sent: the card is over, the message is the user's own, the focus is on the head", [await ended(), await card.getByRole("button").count(), await pane.locator(".chat-user").last().textContent(), await focus()], ["Not started", 0, "Leave out the reminders.", "approval-head"]);
  check("what was sent", (await calls()).map(([name, id, text]) => [name, id, text]), Array(2).fill(["send", HEADER, "Leave out the reminders."]));

  // The pictures: every variant and state, each size and theme. Nothing is wider than its box, "After" is never wrapped.
  const long = (n, i) => ({ title: `${i + 1} ${"Stations and their tides, day by day, ".repeat(4)}`.slice(0, 80), line: `${"What the rest of the trip planner needs before it can go on ".repeat(5)}`.slice(0, 200), after: Array.from({ length: i }, (_, k) => k + 1) });
  const states = [
    ["ask", [ask()]],
    ["two", [ask({ pieces: FOUR.slice(0, 2) })]],
    ["plan-build", [ask({ merge: false })]],
    ["plan", [ask({ build: false, merge: false })]],
    ["eight", [ask({ title: "T".repeat(80), branch: "a-branch-of-forty-characters-for-a-split1", pieces: Array.from({ length: 8 }, long) })]],
    ["two-long", [ask({ pieces: [{ title: "W".repeat(80), line: "w".repeat(200), after: [] }, { title: "Day view", line: "x", after: [1] }] })]],
    ["starting", [ask()], async () => { await page.evaluate(() => { window.lk.answers.approveSplit = () => new Promise(() => {}); }); await button("Approve split").click(); }],
    ["refused", [ask()], async () => { await page.evaluate(() => { window.lk.answers.approveSplit = { ok: false, error: "There's a branch named trip-planner already. Reply with another name, or remove it, then approve the split again." }; }); await button("Approve split").click(); }],
    ["reply", [ask()], async () => { await button("Reply in your own words").click(); await wait(); await page.keyboard.type("Leave out the reminders."); }],
    ["approved", [ask(), end("approved"), { type: "notice", id: "n1", level: "info", text: "Order: plan, build and merge these 4 pieces. From your message: “Add a trip planner.”" }]],
    ["not-started", [ask(), end("notStarted")]],
  ];
  for (const [name, events, act] of states) {
    const wide = [];
    try {
      await page.setViewportSize({ width: 1280, height: 800 });
      await start(); await emit(said, why, ...events, status("idle")); await wait();
      if (act) { await act(); await wait(); }
      for (const [theme, scheme, solid] of [["dark", "dark", false], ["light", "light", false], ["solid", "dark", true], ["solid-light", "light", true]]) {
        await media(scheme, solid);
        for (const [width, height] of [[900, 600], [1280, 800], [1440, 900]]) {
          await page.setViewportSize({ width, height }); await wait(80);
          await card.evaluate((el) => el.scrollIntoView({ block: el.offsetHeight > el.closest(".chat-transcript").clientHeight ? "end" : "nearest" })); await wait(40);
          wide.push(...await card.evaluate((el) => [el, ...el.querySelectorAll("*")].filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 1).map((n) => n.className || n.tagName)));
          wide.push(...await card.locator(".split-after").evaluateAll((all) => all.filter((el) => el.getClientRects().length > 1 || el.offsetHeight > 24 || el.getBoundingClientRect().right > el.closest("li").getBoundingClientRect().right + 1).map((el) => `cut: ${el.textContent}`)));
          await page.screenshot({ path: `shots/split-${name}-${theme}-${width}.png` });
        }
      }
      await media("dark", false);
      check(`${name}: nothing wider than its box, "After" whole at the right`, [...new Set(wide)], []);
    } catch (error) { out.push(`FAIL ${name}: ${String(error).slice(0, 300)}`); }
  }

  // Replayed: how each ended, and nothing to click.
  await page.goto("about:blank"); await page.goto(`${index}?app`);
  await page.evaluate(([h, events]) => { window.lk.logs[h].push(...events); }, [HEADER, [ask(), { ...ask(), id: "s2" }, { type: "splitEnded", id: "s2", state: "approved" }]]);
  await page.getByRole("button", { name: /Fix the header/ }).first().click(); await wait(200);
  const record = async () => [await card.locator(".approval-end").allTextContents(), await card.getByRole("button").count()];
  check("replayed: how each ended, and no buttons", await record(), [["Not started", "Approved"], 0]);
  await page.evaluate((h) => window.lk.opened(h), HEADER); await wait(200);
  check("resumed: the same", await record(), [["Not started", "Approved"], 0]);
  return out.join("\n");
}
