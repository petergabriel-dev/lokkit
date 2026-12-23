// The open screen's screenshots, to hold against docs/design/reference/open-project/: every state at four viewports,
// light and dark, with and without Reduce transparency. Not a matrix: from out/ui-composer, open ?app&open=saved with
// playwright-cli and run-code this file. The images go in out/ui-composer/shots.
async page => {
  const dir = "shots";
  const cdp = await page.context().newCDPSession(page);
  const index = page.url().split("?")[0];
  const names = [];
  const refuse = (name, method) => page.evaluate(([name, method]) => { window.lk.answers[method] = { status: "error", error: "x", refused: { name, reason: "It's in a temporary folder (/private/tmp). Choose a folder somewhere else." } }; }, [name, method]);
  const states = [
    ["recents", "saved", () => page.keyboard.press("Home")],
    ["no-conversations", "saved", () => page.keyboard.press("ArrowDown")],
    ["hover", "saved", () => page.locator(".recent-list button").nth(3).hover()],
    ["opening", "saved", async () => { await page.evaluate(() => { window.lk.delay = 5000; }); await page.keyboard.press("Enter"); }],
    ["refused", "saved", async () => { await refuse("scratch", "openProject"); await page.locator(".open-foot button").click(); }],
    ["missing", "missing", async () => {}],
    ["long", "long", async () => {}],
    ["first-run", "none", async () => {}],
    ["first-run-lifted", "none", () => page.keyboard.press("Tab")],
    ["first-run-opening", "none", async () => { await page.evaluate(() => { window.lk.delay = 5000; }); await page.locator(".first-run > button").click(); }],
    ["first-run-refused", "none", async () => { await refuse("scratch", "openProject"); await page.locator(".first-run > button").click(); }],
  ];
  for (const [w, h] of [[900, 600], [1280, 800], [1440, 900], [1680, 1050]]) {
    for (const scheme of ["light", "dark"]) {
      for (const rt of ["no-preference", "reduce"]) {
        await page.setViewportSize({ width: w, height: h });
        await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-transparency", value: rt }] });
        for (const [state, kind, act] of states) {
          await page.mouse.move(1, 1);
          await page.goto("about:blank");
          await page.goto(`${index}?app&open=${kind}`);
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
