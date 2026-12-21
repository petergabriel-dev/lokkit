// M11b T8 UI matrix: a turn in progress: Escape closes the list first, and stops the turn only after. Run by run.sh; returns one PASS or FAIL line per check.
async page => {
  await page.locator("[role=textbox]").click();
  await page.keyboard.type("/re");
  await page.waitForTimeout(80);
  const opened = await page.evaluate(() => !!document.querySelector(".mention-list"));
  await page.keyboard.press("Escape");
  const first = await page.evaluate(() => window.ran.join());
  await page.keyboard.press("Escape");
  const second = await page.evaluate(() => window.ran.join());
  const check = (name, got, want) => `${got === want ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${got === want ? "" : ` want ${JSON.stringify(want)}`}`;
  return [check("list open", opened, true), check("first Escape stops nothing", first, ""), check("second Escape stops the turn", second, "STOP")].join("\n");
}
