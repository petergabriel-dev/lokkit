// M11c T7: screenshots of the SnippetsDialog's list, editor with the conflict, and the discard guard at four viewports,
// light and dark, with and without Reduce transparency. Not a matrix: from out/ui-composer, open ?dialog with playwright-cli and run-code this file.
async page => {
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
        const tag = `dlg-${w}x${h}-${scheme}-${rt === "reduce" ? "solid" : "glass"}`;
        await page.evaluate(() => { for (const n of ["Daily standup", "Release notes", "Bug report template", "PR description"]) window.bump(n, `${n} text`); });
        await page.evaluate(() => window.menu("snippets"));
        await page.waitForTimeout(100);
        await page.screenshot({ path: `${dir}/${tag}-list.png` });
        await page.locator(".snippets-row", { hasText: "standup" }).first().click();
        await page.waitForTimeout(80);
        await page.locator("dialog.snippets-dialog textarea").fill("Yesterday: shipped the composer\nToday: snippets\nBlockers: none\nNotes: a longer line that wraps inside the field to show how the text grows before it scrolls.");
        await page.evaluate(() => window.bump("Daily standup", "Changed elsewhere"));
        await page.locator("dialog.snippets-dialog button", { hasText: /^Save$/ }).click();
        await page.waitForTimeout(80);
        await page.screenshot({ path: `${dir}/${tag}-conflict.png` });
        await page.locator("dialog.snippets-dialog button", { hasText: /^Back$/ }).click();
        await page.waitForTimeout(60);
        await page.screenshot({ path: `${dir}/${tag}-guard.png` });
        await page.locator("dialog.snippets-dialog button", { hasText: /^Discard$/ }).click();
        await page.waitForTimeout(60);
        await page.keyboard.press("Escape");
        names.push(tag);
      }
    }
  }
  return names.length;
}
