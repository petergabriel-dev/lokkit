// A connection change in a conversation (ApprovalCards.md, step 6): what a click sends, what is announced and counted, where
// the focus goes, how each card ends, the refusal line, and a screenshot of each state at 900, 1280 and 1680 px and at the
// worker window's width, light, dark and Reduce transparency, in out/ui-composer/shots/connection-*.png. Run by run.sh;
// returns one PASS or FAIL line per check.
async page => {
  const out = [];
  const check = (name, got, want) => out.push(`${JSON.stringify(got) === JSON.stringify(want) ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(want) ? "" : ` want ${JSON.stringify(want)}`}`);
  const wait = (ms = 120) => page.waitForTimeout(ms);
  page.setDefaultTimeout(5000);
  const HEADER = "123e4567-e89b-42d3-a456-426614174000";
  const pane = page.locator(".centre main:not([hidden])");
  const card = pane.getByRole("region", { name: "Settings change" });
  const line = pane.locator(".order-line");
  const emit = (...events) => page.evaluate(([h, events]) => { for (const e of events) window.lk.emit(h, e); }, [HEADER, events]);
  const index = page.url().split("?")[0];
  const cdp = await page.context().newCDPSession(page);
  const media = (scheme, solid) => cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-transparency", value: solid ? "reduce" : "no-preference" }] });
  const start = async () => {
    await page.goto("about:blank"); await page.goto(`${index}?app`);
    await page.getByRole("button", { name: /Fix the header/ }).first().click(); await wait();
    await page.evaluate((h) => window.lk.opened(h), HEADER); await wait();
  };
  const runs = (command) => `Runs ${command} in conversations, planners and Builds, outside the sandbox, with your permissions.`;
  const gmail = { what: "Turn on Gmail", where: "tidepool", note: "All its tools, in conversations only. You see each email before it's sent." };
  const devtools = { what: "Add chrome-devtools and turn it on", where: "tidepool", note: runs("npx chrome-devtools-mcp@latest") };
  const ask = (id, ...changes) => ({ type: "connections", id, changes });
  const end = (state, needs) => ({ type: "connectionsEnded", id: "c1", state, ...(needs ? { needs } : {}) });
  const said = { type: "user", id: "u9", text: "Turn on Gmail for this project, and add the Chrome DevTools MCP server." };
  const status = (s) => ({ type: "status", status: s });
  const focus = () => page.evaluate(() => { const at = document.activeElement; return at === document.body ? "body" : at.className || at.tagName; });
  const calls = () => page.evaluate(() => window.lk.calls.filter((c) => /Connections$/.test(c.name) && c.name !== "getConnections").map((c) => [c.name, ...c.args]));
  const needs = () => page.evaluate(() => window.lk.calls.filter((c) => c.name === "reportTab").at(-1)?.args[0].needs);
  const row = () => page.getByRole("button", { name: /Fix the header/ }).first().textContent();
  const button = (name) => card.getByRole("button", { name, exact: true });

  // Its arrival, in a turn that then ends: said once, counted once, and still counted once the agent is idle.
  await page.setViewportSize({ width: 1280, height: 800 });
  await start();
  const [before, had] = [await focus(), await needs()];
  await emit(said, status("working"), ask("c1", gmail, devtools)); await wait();
  check("its arrival takes no focus", await focus(), before);
  check("it is said, in Lokkit's words", await pane.locator("[role=status]").evaluateAll((all) => all.filter((el) => el.textContent === "A settings change is waiting for you").length), 1);
  await emit(status("idle")); await wait();
  check("idle: the tab counts it, and the conversation's row says so", [await needs() - had, /1 needs you/i.test(await row())], [1, true]);
  await emit(status("waiting")); await wait();
  check("with a question open too, the conversation counts once in the tab", await needs() - had, 1);
  await emit(status("idle")); await wait();
  check("a list of changes, and one button for both", [await card.getByRole("listitem").count(), await card.getByRole("button").allTextContents()], [2, ["Approve both", "Don't change"]]);

  // Approve: one click, the card's id alone, Applying… meanwhile; then Open Settings.
  await page.evaluate(() => { window.lk.delay = 250; });
  await button("Approve both").focus();
  await page.keyboard.press("Enter"); await page.keyboard.press("Enter"); await wait(60);
  check("applying: said, busy, no buttons, the focus on the head", [await card.locator(".approval-end").textContent(), await card.getAttribute("aria-busy"), await card.getByRole("button").count(), await focus()], ["Applying…", "true", 0, "approval-head"]);
  await wait(400);
  check("the click carries the card's id alone, once", await calls(), [["approveConnections", "c1"]]);
  check("Approved, said in its status, and nothing counted any more", [await card.getByRole("status").textContent(), await needs() - had, /needs you/i.test(await row()), await focus()], ["Approved", 0, false, "approval-head"]);
  await page.evaluate(() => { window.lk.delay = 0; });
  await button("Open Settings").click(); await wait(250);
  check("Open Settings opens Connections", await page.getByRole("heading", { name: "Connections", exact: true }).isVisible(), true);
  await page.keyboard.press("Escape"); await wait(200);
  check("and closing it goes back to the button", await focus(), "button");

  // Don't change; a refusal gives the buttons back, with the reason; a card that no longer fits ends.
  await start();
  await emit(ask("c1", gmail), status("idle")); await wait();
  check("one change", await card.getByRole("button").allTextContents(), ["Approve", "Don't change"]);
  await page.evaluate(() => { window.lk.answers.approveConnections = { ok: false, error: "Lokkit can't save its settings (ENOSPC)." }; });
  await button("Approve").focus(); await page.keyboard.press("Enter"); await wait();
  check("not saved: the reason, the buttons back, and the focus kept in the card", [await card.getByRole("alert").textContent(), await card.getByRole("button").count(), await focus()], ["Lokkit can't save its settings (ENOSPC).", 2, "approval-head"]);
  await button("Don't change").click(); await wait();
  check("Don't change", [await calls(), await card.locator(".approval-end").textContent(), await card.getByRole("button").count(), await card.getByRole("alert").count()], [[["approveConnections", "c1"], ["declineConnections", "c1"]], "Not changed", 0, 0]);
  await emit(ask("c2", gmail)); await wait();
  await page.evaluate(() => { window.lk.answers.approveConnections = () => { window.lk.emit("123e4567-e89b-42d3-a456-426614174000", { type: "connectionsEnded", id: "c2", state: "stale" }); return { ok: false, error: "Your connections changed since this was shown. Ask again." }; }; });
  await card.nth(1).getByRole("button", { name: "Approve" }).click(); await wait();
  check("no longer fits: said once, no buttons", [await card.nth(1).getByRole("alert").allTextContents(), await card.nth(1).locator(".approval-end").textContent(), await card.nth(1).getByRole("button").count()], [["Your connections changed since this was shown. Ask again."], "Not changed", 0]);

  // The refusal line: a status, no button, not counted.
  await start();
  const quiet = await needs();
  await emit({ type: "connectionsRefused", id: "r1", action: "add", name: "harbor-sync" }, { type: "connectionsRefused", id: "r2", action: "turn_on", name: "Gmail" }, { type: "connectionsRefused", id: "r3", action: "turn_off", name: "github" }, { type: "connectionsRefused", id: "r4", action: "remove", name: "old" }); await wait();
  check("the refusal lines", await pane.getByRole("status").filter({ hasText: "Settings not changed" }).allTextContents(), ["add harbor-sync", "turn on Gmail", "turn off github", "remove old"].map((what) => `Settings not changedThe agent tried to ${what}, but your message didn't name it.`));
  check("nothing to click, and it isn't Needs you", [await line.getByRole("button").count(), await needs() - quiet], [0, 0]);

  // The pictures: every state, each size and theme. Nothing is wider than its box, and nothing is cut.
  const command = `npx -y @a-long-scope/a-server ${"--header=x-".padEnd(60, "y")} ${"z".repeat(500)}`.slice(0, 500);
  const eight = [gmail, { ...devtools, what: "Add a-server and turn it on", note: runs(command) }, { what: "Add maps and turn it on", where: "All projects", note: "Connects to https://maps.example.com/mcp in conversations, planners and Builds, with your permissions." },
    { what: "Add weather", where: "a-project-with-a-very-long-folder-name-that-someone-really-made-2026", note: `${runs("npx weather")} It needs WEATHER_API_KEY and WEATHER_REGION, so it stays off until you add them in Settings.` },
    { what: `Turn off ${"n".repeat(64)}`, where: "tidepool", note: "Agents can't use it from your next message." }, { what: "Turn off github", where: "All projects", note: "Agents can't use it from your next message." }, { what: "Remove old-server", where: "All projects", note: "Lokkit also deletes its saved keys." }, { what: "Turn on Google Drive", where: "tidepool", note: "All its tools, in conversations only." }];
  const states = [
    ["ask", [ask("c1", gmail, devtools), status("idle")]],
    ["one", [ask("c1", devtools), status("idle")]],
    ["eight", [ask("c1", ...eight), status("idle")]],
    ["applying", [ask("c1", gmail, devtools), status("idle")], async () => { await page.evaluate(() => { window.lk.answers.approveConnections = () => new Promise(() => {}); }); await button("Approve both").click(); }],
    ["not-saved", [ask("c1", gmail, devtools), status("idle")], async () => { await page.evaluate(() => { window.lk.answers.approveConnections = { ok: false, error: "Lokkit can't save its settings (ENOSPC)." }; }); await button("Approve both").click(); }],
    ["approved", [ask("c1", gmail, devtools), end("approved"), { type: "text", id: "a9", text: "Both are on. I can use them from your next message." }]],
    ["needs-key", [ask("c1", eight[3]), end("approved", ["WEATHER_API_KEY", "WEATHER_REGION"])]],
    ["not-changed", [ask("c1", gmail, devtools), end("notChanged")]],
    ["stale", [ask("c1", gmail, devtools), end("stale")]],
    ["refused", [{ type: "connectionsRefused", id: "r1", action: "add", name: "harbor-sync" }], undefined, line],
    ["refused-long", [{ type: "connectionsRefused", id: "r1", action: "turn_on", name: "n".repeat(190) }], undefined, line],
  ];
  const sizes = [[900, 600], [1280, 800], [1680, 1050]];
  for (const [name, events, act, box = card] of states) {
    const wide = [];
    const over = (prefix = "") => box.evaluate((el, prefix) => [el, ...el.querySelectorAll("*")].filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 1).map((n) => prefix + (n.className || n.tagName)), prefix);
    try {
      await page.setViewportSize({ width: 1280, height: 800 });
      await start(); await emit(said, ...events); await wait();
      if (act) { await act(); await wait(); }
      for (const [theme, scheme, solid] of [["dark", "dark", false], ["light", "light", false], ["solid", "dark", true], ["solid-light", "light", true]]) {
        await media(scheme, solid);
        for (const [width, height] of sizes) {
          await page.setViewportSize({ width, height }); await wait(80);
          await box.evaluate((el) => el.scrollIntoView({ block: el.offsetHeight > el.closest(".chat-transcript").clientHeight ? "start" : "nearest" })); await wait(40);
          wide.push(...await over());
          await page.screenshot({ path: `shots/connection-${name}-${theme}-${width}.png` });
        }
      }
      await media("dark", false);
      await page.setViewportSize({ width: 1280, height: 800 });
      await box.evaluate((el) => { el.style.width = "420px"; }); await wait(60);
      wide.push(...await over("420: "));
      await box.screenshot({ path: `shots/connection-${name}-worker.png` });
      check(`${name}: nothing wider than its box`, [...new Set(wide)], []);
      if (name === "eight") check("a 500-character command is whole", (await card.textContent()).includes(command) && command.length === 500, true);
    } catch (error) { out.push(`FAIL ${name}: ${String(error).slice(0, 300)}`); }
  }

  // Replayed: how each ended, and nothing to click.
  await page.goto("about:blank"); await page.goto(`${index}?app`);
  await page.evaluate(([h, events]) => { window.lk.logs[h].push(...events); }, [HEADER, [ask("c1", gmail), ask("c2", gmail, devtools), { type: "connectionsEnded", id: "c2", state: "approved" }]]);
  await page.getByRole("button", { name: /Fix the header/ }).first().click(); await wait(200);
  const record = async () => [await card.locator(".approval-end").allTextContents(), await card.getByRole("button").count()];
  check("replayed: how each ended, and no buttons", await record(), [["Not changed", "Approved"], 0]);
  await page.screenshot({ path: "shots/connection-replayed-dark-1280.png" });
  await page.evaluate((h) => window.lk.opened(h), HEADER); await wait(200);
  check("resumed: the same", await record(), [["Not changed", "Approved"], 0]);
  return out.join("\n");
}
