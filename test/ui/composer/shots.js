// M11c T6: screenshots of the / list (groups, a loading group, a shared name), the CommandPrompt and command rows at
// four viewports, light and dark, with and without Reduce transparency. Not a matrix: from out/ui-composer, open ?gallery&slow with playwright-cli and run-code this file.
async page => {
  // Relative to where playwright-cli runs (run.sh uses out/ui-composer): never the checkout.
  const dir = "shots";
  const cdp = await page.context().newCDPSession(page);
  const names = [];
  for (const [w, h] of [[900, 600], [1200, 800], [1280, 800], [1680, 1050]]) {
    for (const scheme of ["light", "dark"]) {
      for (const rt of ["no-preference", "reduce"]) {
        await page.setViewportSize({ width: w, height: h });
        await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-transparency", value: rt }] });
        await page.reload();
        await page.waitForTimeout(150);
        const tag = `${w}x${h}-${scheme}-${rt === "reduce" ? "solid" : "glass"}`;
        await page.locator('[role="textbox"]').click();
        await page.keyboard.type("/");
        await page.waitForTimeout(60);
        await page.screenshot({ path: `${dir}/${tag}-loading.png` });
        await page.waitForTimeout(600);
        await page.keyboard.type("de");
        await page.waitForTimeout(80);
        await page.screenshot({ path: `${dir}/${tag}-shared.png` });
        await page.keyboard.press("Escape");
        await page.keyboard.press("Meta+a"); await page.keyboard.press("Backspace");
        await page.keyboard.type("/co");
        await page.waitForTimeout(80);
        await page.screenshot({ path: `${dir}/${tag}-commands.png` });
        await page.keyboard.type("mp");
        await page.waitForTimeout(60);
        await page.keyboard.press("Enter");
        await page.waitForTimeout(100);
        await page.keyboard.type("Keep the file names");
        await page.screenshot({ path: `${dir}/${tag}-prompt.png` });
        await page.keyboard.press("Escape");
        await page.locator(".chat-tool-line").first().click();
        await page.waitForTimeout(50);
        await page.screenshot({ path: `${dir}/${tag}-rows.png` });
        names.push(tag);
      }
    }
  }
  return names.join(",");
}
