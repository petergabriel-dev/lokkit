// L15 and L16: typing after a dialog gives focus back, and Edit → Undo and Redo. Run by run.sh on a fresh
// ?edit page. Returns one PASS or FAIL line per check.
async page => {
  const out = [];
  const check = (name, got, want) => out.push(`${got === want ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${got === want ? "" : ` want ${JSON.stringify(want)}`}`);
  const wait = (ms = 60) => page.waitForTimeout(ms);
  const text = () => page.evaluate(() => document.querySelector(".chat-composer-input").textContent);
  const menu = async (way) => { await page.evaluate((w) => window.editMenu(w), way); await wait(); };
  const field = page.locator(".chat-composer-input");
  await field.click();
  await page.keyboard.type("Hello there");
  for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowLeft");
  // The browser reports a moved caret a moment later.
  await wait();
  for (const close of ["Escape", "Cancel"]) {
    await page.evaluate(() => window.openDialog());
    await wait(100);
    await page.keyboard.type("npm ci");
    if (close === "Escape") await page.keyboard.press("Escape");
    else await page.locator("dialog[open] button", { hasText: "Cancel" }).click();
    await wait(100);
    check(`${close}: the field has focus`, await page.evaluate(() => document.activeElement.className), "chat-composer-input");
    await page.keyboard.type("!");
    await wait();
  }
  check("typing goes in at the caret", await text(), "Hello!! there");
  await field.click({ position: { x: 3, y: 10 } });
  await page.keyboard.type(">");
  await wait();
  check("a click still sets the caret", await text(), ">Hello!! there");
  await menu("undo");
  check("Edit → Undo in the Composer", await text(), "Hello!! there");
  await menu("redo");
  check("Edit → Redo in the Composer", await text(), ">Hello!! there");
  await page.locator("#plain").click();
  await page.keyboard.type("plain");
  await menu("undo");
  check("Edit → Undo in another field", await page.evaluate(() => document.getElementById("plain").value), "");
  await menu("redo");
  check("Edit → Redo in another field", await page.evaluate(() => document.getElementById("plain").value), "plain");
  check("and the Composer is left alone", await text(), ">Hello!! there");
  return out.join("\n");
}
