// M11c T6 UI matrix: answers arriving while the / list is open (?slow: snippets answer after 500 ms). Run by run.sh; returns one PASS or FAIL line per check.
async page => {
  const out = [];
  const check = (name, got, want) => out.push(`${got === want ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${got === want ? "" : ` want ${JSON.stringify(want)}`}`);
  const active = () => page.evaluate(() => { const id = document.querySelector('[role="textbox"]').getAttribute("aria-activedescendant"); return id ? document.getElementById(id)?.getAttribute("aria-label") ?? "?" : null; });
  const lines = () => page.evaluate(() => [...document.querySelectorAll(".mention-group")].map((g) => `${g.querySelector(".mention-heading").textContent}:${g.querySelector(".mention-line")?.textContent ?? g.querySelectorAll("[role=option]").length}`).join("|"));
  await page.locator('[role="textbox"]').click();
  await page.keyboard.type("/dep");
  await page.waitForTimeout(80);
  // Skills answered; snippets still loading: the skill is usable, Snippets says Loading….
  check("loading group, others usable", await lines(), "Snippets:Loading…|Skills:1");
  check("unique first active", await active(), "deploy, personal skill, ~/.claude/skills/deploy");
  await page.waitForTimeout(600);
  // The snippet "deploy" arrives first in the list and shares the name: no active option now.
  check("late answer clears active", await active(), null);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(30);
  check("late shared: Enter does nothing", await page.evaluate(() => document.querySelector('[role="textbox"]').textContent), "/dep");
  // Moved before the answer: the user's option stays active.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Meta+a"); await page.keyboard.press("Backspace");
  await page.keyboard.type("/dep");
  await page.waitForTimeout(80);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowUp");
  const moved = await active();
  await page.waitForTimeout(600);
  check("moved option kept", await active(), moved);
  // Nothing to pick while a group loads: Enter sends nothing. Once it's loaded, Enter picks.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Meta+a"); await page.keyboard.press("Backspace");
  await page.keyboard.type("/daily");
  await page.waitForTimeout(80);
  check("only loading", await lines(), "Snippets:Loading…");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(30);
  check("Enter while loading sends nothing", await page.evaluate(() => window.sends.length), 0);
  await page.waitForTimeout(600);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(80);
  check("Enter once loaded picks", await page.evaluate(() => document.querySelector('[role="textbox"]').textContent.startsWith("Yesterday:")), true);
  // Loaded with no match, "/tmp" is text and Enter sends it, as before.
  await page.keyboard.press("Meta+a"); await page.keyboard.press("Backspace");
  await page.keyboard.type("/tmp");
  await page.waitForTimeout(650);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(30);
  check("loaded, no match: Enter sends", await page.evaluate(() => window.sends.length), 1);
  return out.join("\n");
}
