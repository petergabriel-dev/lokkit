// M11c review UI matrix: Escape again and again over unsaved edits. Run by run.sh on a fresh ?dialog page: earlier clicks let a page
// refuse more Escapes, so in a longer matrix this passes without the fix. Returns one PASS or FAIL line per check.
async page => {
  const out = [];
  const check = (name, got, want) => out.push(`${got === want ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${got === want ? "" : ` want ${JSON.stringify(want)}`}`);
  const wait = (ms = 60) => page.waitForTimeout(ms);
  const state = () => page.evaluate(() => `${document.querySelector("dialog.snippets-dialog[open]") ? "open" : "closed"}, ${document.querySelector(".snippets-guard-question") ? "guard" : "editor"}, focus ${document.activeElement?.closest("dialog.snippets-dialog") ? "in" : "out"}`);
  const button = (label) => page.locator("dialog.snippets-dialog button", { hasText: new RegExp(`^${label}$`) });
  await page.evaluate(() => window.menu("snippets"));
  await wait(100);
  await page.locator(".snippets-row").first().click();
  await wait();
  await page.locator("dialog.snippets-dialog textarea").click();
  await page.keyboard.press("Meta+a");
  await page.keyboard.type("Edited");
  // Odd presses ask to discard, even ones keep editing; Chromium closes the dialog itself from the third.
  for (let i = 1; i <= 6; i++) {
    await page.keyboard.press("Escape");
    await wait(100);
    check(`Escape ${i}`, await state(), `open, ${i % 2 ? "guard" : "editor"}, focus in`);
  }
  check("edits kept", await page.evaluate(() => document.querySelector("dialog.snippets-dialog textarea")?.value), "Edited");
  // Closed: the clicks below would only time out.
  if (!(await state()).startsWith("open")) return out.join("\n");
  await button("Back").click();
  await wait();
  await button("Discard").click();
  await wait();
  await button("Close").click();
  await wait();
  check("Close closes it", (await state()).split(",")[0], "closed");
  await page.evaluate(() => window.menu("snippets"));
  await wait();
  check("and it opens again", (await state()).split(",")[0], "open");
  return out.join("\n");
}
