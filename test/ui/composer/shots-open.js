// The open screen's and the first message's screenshots, to hold against docs/design/reference/open-project/ and
// docs/design/reference/onboarding/: every state at four viewports, light and dark, with and without Reduce transparency. Not a matrix: from out/ui-composer, open ?app&open=saved with
// playwright-cli and run-code this file. The images go in out/ui-composer/shots.
async page => {
  const dir = "shots";
  const cdp = await page.context().newCDPSession(page);
  const index = page.url().split("?")[0];
  const names = [];
  const refuse = (name, method) => page.evaluate(([name, method]) => { window.lk.answers[method] = { status: "error", error: "x", refused: { name, reason: "It's in a temporary folder (/private/tmp). Choose a folder somewhere else." } }; }, [name, method]);
  const firstRun = async () => { await page.locator(".setup-foot button").click(); await page.waitForTimeout(700); };
  const states = [
    ["recents", "saved", () => page.keyboard.press("Home")],
    ["no-conversations", "saved", () => page.keyboard.press("ArrowDown")],
    ["hover", "saved", () => page.locator(".recent-list button").nth(3).hover()],
    ["opening", "saved", async () => { await page.evaluate(() => { window.lk.delay = 5000; }); await page.keyboard.press("Enter"); }],
    ["refused", "saved", async () => { await refuse("scratch", "openProject"); await page.locator(".open-foot button").click(); }],
    ["missing", "missing", async () => {}],
    ["long", "long", async () => {}],
    ["welcome", "none", async () => {}],
    ["welcome-checking", "none&checking=claude,codex", async () => {}],
    ["welcome-signed-out", "none&signedout=claude&missing=codex", async () => {}],
    ["welcome-signing-in", "none&signedout=claude&missing=codex", async () => { await page.getByRole("button", { name: "Sign in: Claude Code" }).click(); }],
    ["welcome-terminal", "none&signedout=claude&missing=codex", async () => { await page.evaluate(() => { window.lk.answers.signIn = { terminal: "claude auth login" }; }); await page.getByRole("button", { name: "Sign in: Claude Code" }).click(); }],
    ["welcome-install", "none&missing=claude,codex", () => page.getByRole("button", { name: "How to install Codex" }).click()],
    ["welcome-still", "none&missing=claude,codex", async () => { await page.getByRole("button", { name: "How to install Codex" }).click(); await page.getByRole("button", { name: "Check again: Codex" }).click(); }],
    ["first-run", "none", firstRun],
    ["first-run-lifted", "none", async () => { await firstRun(); await page.keyboard.press("Tab"); }],
    ["first-run-opening", "none", async () => { await firstRun(); await page.evaluate(() => { window.lk.delay = 5000; }); await page.locator(".first-run > button").click(); }],
    ["first-run-refused", "none", async () => { await firstRun(); await refuse("scratch", "openProject"); await page.locator(".first-run > button").click(); }],
    // The first message: no `open`, so the project is open already, with no conversations.
    ["message", "", async () => {}],
    ["message-picked", "", () => page.locator(".suggestion").first().click()],
    ["message-no-agent", "&signedout=claude&missing=codex", async () => {}],
    ...["tools", "repository", "top", "commit", "identity"].map((need) => [`message-git-${need}`, `&git=${need}`, async () => {}]),
    ["message-ready", "&git=commit", async () => { await page.evaluate(() => { window.lk.git = "ready"; }); await page.getByRole("button", { name: "Check again" }).click(); }],
    ["message-all", "&signedout=claude&missing=codex&git=identity", () => page.locator(".start-conversation-scroll").evaluate((el) => { el.scrollTop = el.scrollHeight; })],
  ];
  // The onboarding boards' second size is 1200×800; the open screen's is 1280×800.
  for (const [w, h] of [[900, 600], [1200, 800], [1280, 800], [1440, 900], [1680, 1050]]) {
    for (const scheme of ["light", "dark"]) {
      for (const rt of ["no-preference", "reduce"]) {
        await page.setViewportSize({ width: w, height: h });
        await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-transparency", value: rt }] });
        for (const [state, kind, act] of states) {
          if (w === (/^(welcome|message)/.test(state) ? 1280 : 1200)) continue;
          await page.mouse.move(1, 1);
          await page.goto("about:blank");
          await page.goto(`${index}?app${kind === "" || kind.startsWith("&") ? `&empty${kind}` : `&open=${kind}`}`);
          await page.waitForTimeout(150);
          await act();
          await page.waitForTimeout(300);
          const tag = `open-${w}x${h}-${scheme}-${rt === "reduce" ? "solid" : "glass"}-${state}`;
          await page.screenshot({ path: `${dir}/${tag}.png` });
          names.push(tag);
        }
      }
    }
  }
  return names.length;
}
