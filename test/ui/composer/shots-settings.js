// Settings (Settings.md): a screenshot of each section and state at 900, 1280 and 1680 px, light, dark and Reduce
// transparency, in out/ui-composer/shots, to compare with docs/design/reference/settings/images. Run by run.sh; returns one
// PASS or FAIL line per state: nothing is wider than its box.
async page => {
  const out = [];
  const wait = (ms = 100) => page.waitForTimeout(ms);
  page.setDefaultTimeout(5000);
  const cdp = await page.context().newCDPSession(page);
  const media = (scheme, solid) => cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-transparency", value: solid ? "reduce" : "no-preference" }] });
  const index = page.url().split("?")[0];
  const menu = (command) => page.evaluate((command) => window.lk.menu(command), command);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const text = page.getByRole("textbox", { name: "Text", exact: true });
  const SNIPPETS = [["test first", "Write a failing test before the fix, and show me that it fails."], ["small steps", "Work in small steps. After each one, run the tests and tell me what passed."],
    ["review", "Review this change for bugs first, then for clarity.\nList each finding with its file and line.\nSay so if there's nothing to fix."], ["handoff summary", "Summarize what changed, what's left and what you'd check first. Keep it under ten lines."],
    ["a-name-as-long-as-lokkit-allows-it-to-be-which-is-64-characters", "x".repeat(200)]];
  const openSnippet = async (name) => {
    await page.evaluate((all) => { for (const [name, text] of all) window.bump(name, text); }, SNIPPETS);
    await button("Agents").click(); await button("Snippets").click(); await page.locator(`[data-snippet="${name}"]`).click(); await wait();
  };
  // Each state: its name, the fixture's query, the section, and what to do there.
  const states = [
    ["general", "", "general"],
    ["general-on", "", "general", async () => { await page.evaluate(() => window.lk.tell({ appearance: "dark", keepAwake: true, quiet: [], error: "Lokkit couldn't read your settings, so it's using the start values. Your next change replaces the file." })); }],
    ["notifications", "", "notifications"],
    ["notifications-off", "", "notifications", async () => { await page.evaluate(() => { window.lk.tell({ appearance: "system", keepAwake: false, quiet: ["needs", "plan"] }); window.lk.answers.openLink = { ok: false, error: "Your Mac couldn't open that." }; }); await button("Open macOS settings for notifications").click(); }],
    ["agents", "signedout=codex", "agents"],
    ["agents-help", "signedout=claude&missing=codex", "agents", () => button("How to install Codex").click()],
    ["connections", "", "connections"],
    ["connections-none", "", "connections", async () => { await page.evaluate(() => { window.lk.servers = []; window.lk.settings = {}; }); await button("Agents").click(); await button("Connections").click(); }],
    ["connections-failed", "", "connections", async () => { await page.evaluate(() => { window.lk.answers.getConnections = { ok: false, error: "Codex didn't answer." }; }); await button("Agents").click(); await button("Connections").click(); }],
    ["defaults", "", "defaults"],
    ["builds", "", "builds"],
    ["builds-both", "", "builds", async () => { await page.evaluate(() => { window.lk.settings["1".padStart(32, "0")].testCommand = "npm test"; window.lk.answers.setTestCommand = { ok: false, error: "Lokkit couldn't save the test command." }; }); await button("Agents").click(); await button("Builds").click(); await wait(150); const field = page.getByRole("region", { name: "Test command", exact: true }).getByLabel("Command", { exact: true }); await field.fill("npm run a-long-test-script -- --reporter=dot --concurrency=4 && npm run lint && npm run typecheck && npm run build"); await field.press("Enter"); }],
    ["snippets", "", "snippets", async () => { await page.evaluate((all) => { for (const [name, text] of all) window.bump(name, text); }, SNIPPETS); await button("Agents").click(); await button("Snippets").click(); }],
    ["snippets-none", "", "snippets"],
    ["snippet", "", "snippets", () => openSnippet("review")],
    ["snippet-new", "", "snippets", () => button("New snippet").click()],
    ["snippet-guard", "", "snippets", async () => { await openSnippet("review"); await text.fill("Mine"); await button("Close settings").click(); }],
    ["snippet-conflict", "", "snippets", async () => { await openSnippet("review"); await text.fill("Mine"); await page.evaluate(() => window.bump("review", "Theirs")); await button("Save").click(); }],
  ];
  for (const [name, query, section, act] of states) {
    const wide = [];
    try {
      await page.setViewportSize({ width: 1280, height: 760 });
      await page.goto("about:blank"); await page.goto(`${index}?app&${query}`); await wait(200);
      await menu({ type: "settings", section }); await wait(150);
      if (act) { await act(); await wait(150); }
      for (const [width, height] of [[900, 560], [1280, 760], [1680, 1010]]) for (const [look, scheme, solid] of [["dark", "dark"], ["light", "light"], ["solid-dark", "dark", true], ["solid-light", "light", true]]) {
        await page.setViewportSize({ width, height }); await media(scheme, solid); await wait(150);
        if (await page.evaluate(() => [document.documentElement, ...document.querySelectorAll(".settings-body, .settings-part > *")].some((el) => el.scrollWidth > el.clientWidth + 1))) wide.push(`${width} ${look}`);
        await page.screenshot({ path: `shots/settings-${name}-${width}-${look}.png` });
      }
      out.push(`${wide.length ? "FAIL" : "PASS"} ${name}${wide.length ? `: wider than its box at ${wide.join(", ")}` : ""}`);
    } catch (error) {
      out.push(`FAIL ${name}: ${String(error).split("\n")[0]}`);
    }
  }
  return out.join("\n");
}
