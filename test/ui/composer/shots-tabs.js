// Project tabs' screenshots, to hold against docs/design/reference/project-tabs/: each strip and overlay state at the three
// viewports, light and dark, with and without Reduce transparency. Not a matrix: from out/ui-composer, open ?strip with
// playwright-cli and run-code this file. The images go in out/ui-composer/shots.
async page => {
  const dir = "shots";
  const cdp = await page.context().newCDPSession(page);
  const index = page.url().split("?")[0];
  const names = [];
  const states = [
    ...["one", "empty", "three", "states", "twelve", "long", "welcome", "full", "announce", "settings", "six"].map((view) => ["strip", view, async () => {}]),
    ["strip", "three-hover", async () => { await page.evaluate(() => window.sk.show("three")); await page.waitForTimeout(100); await page.locator(".tab").nth(1).hover(); }],
    ["strip", "three-focus", async () => { await page.evaluate(() => window.sk.show("three")); await page.waitForTimeout(100); await page.locator("[role=tab][aria-selected=true]").focus(); await page.keyboard.press("ArrowRight"); }],
    ...["list", "short", "many", "open", "working", "needs"].map((view) => ["overlay", view, async () => {}]),
  ];
  for (const [w, h] of [[900, 600], [1280, 800], [1440, 900]]) {
    for (const scheme of ["light", "dark"]) {
      for (const rt of ["no-preference", "reduce"]) {
        await page.setViewportSize({ width: w, height: h });
        await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-transparency", value: rt }, { name: "prefers-reduced-motion", value: "reduce" }] });
        for (const [kind, view, act] of states) {
          await page.mouse.move(1, h - 1);
          await page.goto("about:blank");
          await page.goto(`${index}?${kind}&view=${view.replace(/-(hover|focus)$/, "")}`);
          await page.waitForTimeout(200);
          await act();
          await page.waitForTimeout(300);
          const tag = `tabs-${w}x${h}-${scheme}-${rt === "reduce" ? "solid" : "glass"}-${kind}-${view}`;
          await page.screenshot({ path: `${dir}/${tag}.png`, ...(kind === "strip" ? { clip: { x: 0, y: 0, width: w, height: 40 } } : {}) });
          names.push(tag);
        }
      }
    }
  }
  return names.length;
}
