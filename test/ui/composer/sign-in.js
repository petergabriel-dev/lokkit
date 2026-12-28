// A server that needs the user's sign-in, in a chat (ApprovalCards.md, SignInLine and the approved ConnectionCard): the way
// into its dialog in Settings and back, where the focus goes, that nothing is counted, the worker window, and a screenshot of
// each state at 900, 1280 and 1680 px, light, dark and Reduce transparency, in out/ui-composer/shots/sign-in-*.png. Run by
// run.sh; returns one PASS or FAIL line per check.
async page => {
  const out = [];
  const check = (name, got, want) => out.push(`${JSON.stringify(got) === JSON.stringify(want) ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(want) ? "" : ` want ${JSON.stringify(want)}`}`);
  const wait = (ms = 120) => page.waitForTimeout(ms);
  page.setDefaultTimeout(5000);
  const HEADER = "123e4567-e89b-42d3-a456-426614174000", PLANNER = "123e4567-e89b-42d3-a456-426614174002";
  const TIDES = "tide-gauges", OPEN = `Sign in to ${TIDES}…`;
  const pane = page.locator(".centre main:not([hidden])");
  const modal = page.locator("dialog.worker-modal");
  const line = (at = pane) => at.locator(".order-line");
  const card = pane.getByRole("region", { name: "Settings change" });
  const dialog = page.getByRole("dialog", { name: /^Sign(ed)? in to / });
  const emit = (id, ...events) => page.evaluate(([id, events]) => { for (const e of events) window.lk.emit(id, e); }, [id, events]);
  const index = page.url().split("?")[0];
  const cdp = await page.context().newCDPSession(page);
  const media = (scheme, solid) => cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-transparency", value: solid ? "reduce" : "no-preference" }] });
  const focus = () => page.evaluate(() => { const at = document.activeElement; return at === document.body ? "body" : at.getAttribute("role") === "textbox" ? "field" : at.getAttribute("aria-label") ?? at.textContent.trim(); });
  const needs = () => page.evaluate(() => window.lk.calls.filter((c) => c.name === "reportTab").at(-1)?.args[0].needs);
  const settings = () => page.locator(".settings").count();
  const press = async (name, at = page) => { await at.getByRole("button", { name, exact: true }).focus(); await page.keyboard.press("Enter"); await wait(200); };
  const ends = async (state) => { await page.evaluate((state) => window.lk.signInEnds(state), state); await wait(150); };
  /** The conversation runs, with one web server on here that both agents need a sign-in for. */
  const start = async (says = { [`claude ${TIDES}`]: "needed", [`codex ${TIDES}`]: "needed" }) => {
    await page.goto("about:blank"); await page.goto(`${index}?app`);
    await page.evaluate(([name, says]) => {
      window.lk.servers = [{ name, clis: [], command: "https://mcp.tide-gauges.example/mcp", own: { web: true, variables: [], hasToken: false } }, ...window.lk.servers];
      window.lk.signIns = says;
    }, [TIDES, says]);
    await page.getByRole("button", { name: /Fix the header/ }).first().click(); await wait();
    await page.evaluate((h) => window.lk.opened(h), HEADER); await wait();
  };
  const said = { type: "user", id: "u9", text: "Which tide gauges were offline last night?" };
  const sign = (state, id = "s1", name = TIDES) => ({ type: "signIn", id, name, state });
  const answer = { type: "text", id: "a9", text: "I can't reach tide-gauges yet, because it needs you to sign in. Once you have, send me a message and I'll check last night." };
  const asked = { type: "user", id: "u9", text: "Add the tide-gauges MCP server at mcp.tide-gauges.example/mcp to this project." };
  const add = { type: "connections", id: "c1", changes: [{ what: `Add ${TIDES} and turn it on`, where: "tidepool", note: "Connects to https://mcp.tide-gauges.example/mcp in conversations, planners and Builds, with your permissions." }] };
  const approved = (...signIn) => ({ type: "connectionsEnded", id: "c1", state: "approved", ...(signIn.length ? { signIn } : {}) });

  // The line: a status with one button; it takes no focus and isn't counted.
  await page.setViewportSize({ width: 1280, height: 800 });
  await start();
  const before = [await focus(), await needs()];
  await emit(HEADER, said, sign("needed"), answer, { type: "status", status: "idle" }); await wait();
  check("its words, as a status", await pane.getByRole("status").filter({ hasText: TIDES }).allTextContents(), [`${TIDES} needs you to sign in It won't work here until you do.Sign in…`]);
  check("no focus taken, and it isn't Needs you", [await focus(), await needs()], before);

  // Sign in…, the dialog, Not now: back in the chat, the focus on the line's button.
  await press(OPEN, pane);
  check("Sign in… opens Connections with the dialog, on its first button", [await settings(), await page.getByRole("heading", { name: "Connections", exact: true }).count(), await dialog.count(), await focus()], [1, 1, 1, "Sign in with Claude Code"]);
  await press("Not now", dialog);
  check("Not now: back in the chat, on the line's button", [await settings(), await dialog.count(), await focus()], [0, 0, OPEN]);
  await page.keyboard.press("Enter"); await wait(200); await page.keyboard.press("Escape"); await wait(200);
  check("Escape does the same", [await settings(), await focus()], [0, OPEN]);

  // Signed in: the line says so in place, and Done puts the focus in the message box.
  await page.keyboard.press("Enter"); await wait(200);
  await press("Sign in with Claude Code", dialog); await ends("signedIn");
  await emit(HEADER, sign("signedIn")); await wait();
  await press("Done", dialog);
  check("Done: back in the chat, in the message box", [await settings(), await focus()], [0, "field"]);
  check("the line says so where it was, with no button", [await line().allTextContents(), await line().getAttribute("data-attention"), await line().getByRole("button").count()], [[`Signed in to ${TIDES} It works from your next message.`], null, 0]);

  // The page itself stays usable: Edit server… and another section don't go back.
  await start({ [`claude ${TIDES}`]: "needed", [`codex ${TIDES}`]: "signedIn" });
  await emit(HEADER, said, sign("needed")); await wait();
  await press(OPEN, pane); await press("Sign in with Claude Code", dialog); await ends("refused");
  await press("Edit server…", dialog);
  check("Edit server… stays in Settings, on the form", [await settings(), await page.locator("dialog.server-form[open] input").count() > 0], [1, true]);
  await page.keyboard.press("Escape"); await wait(200);
  check("and closing the form doesn't open the dialog again", [await settings(), await dialog.count()], [1, 0]);
  await page.keyboard.press("Escape"); await wait(200);
  check("closing the page goes back to the line", [await settings(), await focus()], [0, OPEN]);

  // Nothing to sign in to any more: Connections shows, without a dialog.
  await start({});
  await emit(HEADER, said, sign("needed")); await wait();
  await press(OPEN, pane); await wait(200);
  check("a server that needs none now: the page, no dialog", [await settings(), await dialog.count()], [1, 0]);

  // The approved card.
  await start();
  await emit(HEADER, asked, add, approved(), approved(TIDES), { type: "status", status: "idle" }); await wait();
  check("the card: its end, and its buttons", [await card.getByRole("status").textContent(), await card.getByRole("button").evaluateAll((all) => all.map((b) => `${b.textContent}${b.classList.contains("button-primary") ? "*" : ""}`)), await needs() - before[1]], ["Approved. It needs you to sign in.", [`${OPEN}*`, "Open Settings"], 0]);
  await press(OPEN, card);
  check("its button opens the dialog", await dialog.count(), 1);
  await press("Sign in with Claude Code", dialog); await ends("signedIn"); await emit(HEADER, approved()); await wait();
  await press("Done", dialog);
  check("signed in: the button is gone, the focus in the message box", [await card.getByRole("status").textContent(), await card.getByRole("button").allTextContents(), await focus()], ["Approved", ["Open Settings"], "field"]);

  // The worker window: the dialog takes its place, and it comes back with the focus on the line.
  const planner = async () => {
    await start();
    await page.evaluate(([planner, h]) => { window.lk.state.threads.find((t) => t.id === planner).startedBy = h; window.lk.push(); }, [PLANNER, HEADER]); await wait();
    await page.getByRole("group", { name: /^Planner: Plan the header/ }).getByRole("button", { name: "Open", exact: true }).click(); await wait(200);
    await modal.getByRole("button", { name: "Details and actions" }).click();
    await modal.locator(".worker-more").getByRole("button", { name: "Resume planner" }).click(); await wait(250);
    await emit(PLANNER, { type: "user", id: "u9", text: "Which tide gauges were offline last night?" }, sign("needed"), answer); await wait();
  };
  await planner();
  await press(OPEN, modal);
  check("worker window: it makes room for Settings and the dialog", [await modal.evaluate((el) => el.open), await dialog.count()], [false, 1]);
  await press("Not now", dialog);
  check("Not now: the window is back, on the line's button", [await modal.evaluate((el) => el.open), await settings(), await focus()], [true, 0, OPEN]);
  await press(OPEN, modal); await press("Sign in with Claude Code", dialog); await ends("signedIn"); await emit(PLANNER, sign("signedIn")); await wait();
  await press("Done", dialog);
  check("Done: the window is back, in its message box", [await modal.evaluate((el) => el.open), await focus(), await page.evaluate(() => !!document.activeElement.closest(".worker-modal"))], [true, "field", true]);

  // The pictures: every state, each size and theme. Nothing is wider than its box.
  const long = "n".repeat(64);
  const inPane = (...events) => async () => { await start(); await emit(HEADER, ...events, { type: "status", status: "idle" }); };
  const states = [
    ["needed", inPane(said, sign("needed"), answer), line()],
    ["done", inPane(said, sign("signedIn"), answer), line()],
    ["long", inPane(said, sign("needed", "s1", long), sign("signedIn", "s2", long)), line().first()],
    ["card", inPane(asked, add, approved(TIDES), { type: "text", id: "a9", text: "It's added. Sign in with the button above, and I can use it from your next message." }), card],
    ["card-two", inPane(asked, { ...add, changes: [...add.changes, { ...add.changes[0], what: `Add ${long} and turn it on` }] }, approved(TIDES, long)), card],
    ["worker", planner, line(modal)],
  ];
  for (const [name, set, box] of states) {
    const wide = [];
    const over = () => box.evaluate((el) => [el, ...el.querySelectorAll("*")].filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 1).map((n) => n.className || n.tagName));
    try {
      await page.setViewportSize({ width: 1280, height: 800 });
      await set(); await wait();
      for (const [theme, scheme, solid] of [["dark", "dark", false], ["light", "light", false], ["solid", "dark", true], ["solid-light", "light", true]]) {
        await media(scheme, solid);
        for (const [width, height] of [[900, 600], [1280, 800], [1680, 1050]]) {
          await page.setViewportSize({ width, height }); await wait(80);
          await box.scrollIntoViewIfNeeded(); wide.push(...await over());
          await page.screenshot({ path: `shots/sign-in-${name}-${theme}-${width}.png` });
        }
      }
      await media("dark", false);
      await page.setViewportSize({ width: 1280, height: 800 });
      await box.evaluate((el) => { el.style.width = "300px"; }); await wait(60);
      wide.push(...await over());
      if (name === "needed") check("narrow: the button goes under the words", await box.evaluate((el) => el.querySelector("button").getBoundingClientRect().top >= el.querySelector("p").getBoundingClientRect().bottom), true);
      await box.screenshot({ path: `shots/sign-in-${name}-narrow.png` });
      check(`${name}: nothing wider than its box`, [...new Set(wide)], []);
    } catch (error) { out.push(`FAIL ${name}: ${String(error).slice(0, 300)}`); }
  }

  // Replayed: what was said, and nothing to click, also once the conversation is resumed.
  await page.goto("about:blank"); await page.goto(`${index}?app`);
  await page.evaluate(([h, events]) => { window.lk.logs[h].push(...events); }, [HEADER, [said, sign("needed"), add, approved(TIDES)]]);
  await page.getByRole("button", { name: /Fix the header/ }).first().click(); await wait(200);
  const record = async () => [await line().count(), await line().getByRole("button").count(), await card.locator(".approval-end").textContent(), await card.getByRole("button").count()];
  check("replayed", await record(), [1, 0, "Approved. It needs you to sign in.", 0]);
  await page.evaluate((h) => window.lk.opened(h), HEADER); await wait(200);
  check("resumed: the same", await record(), [1, 0, "Approved. It needs you to sign in.", 0]);
  await emit(HEADER, sign("needed", "s2")); await wait();
  check("and the new launch's own line has its button", [await line().count(), await line().getByRole("button").count()], [2, 1]);
  await page.screenshot({ path: "shots/sign-in-replayed-dark-1280.png" });
  return out.join("\n");
}
