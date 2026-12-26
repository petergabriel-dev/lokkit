// M11b T8 UI matrix: the grouped @ and / lists: keyboard and pointer picks, repeats, actions, Escape, stale answers. Run by run.sh; returns one PASS or FAIL line per check.
async page => {
  const out = [];
  const check = (name, got, want) => out.push(`${got === want ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${got === want ? "" : ` want ${JSON.stringify(want)}`}`);
  const read = () => page.evaluate(() => { const el = document.querySelector('[role="textbox"]'); return [...el.childNodes].map((n) => n.nodeType === 3 ? n.data : n.hasAttribute?.("data-pill") ? `[${n.textContent}]` : "").join(""); });
  const headings = () => page.evaluate(() => [...document.querySelectorAll(".mention-heading")].map((h) => h.textContent).join("|"));
  const options = () => page.evaluate(() => [...document.querySelectorAll(".mention-option")].map((o) => o.getAttribute("aria-label")).join("|"));
  const listOpen = () => page.evaluate(() => !!document.querySelector(".mention-list"));
  const clear = async () => { await page.keyboard.press("Meta+a"); await page.keyboard.press("Backspace"); };
  await page.locator('[role="textbox"]').click();
  // Only "/": a short window shows two of each group and says how many there are; one more letter lists every match.
  await page.setViewportSize({ width: 900, height: 600 });
  await page.keyboard.type("/");
  await page.waitForTimeout(80);
  check("/ groups, short window", await headings(), "Snippets|Claude Code commands|Skills · 2 of 3|Actions · 2 of 3");
  check("/ announced, short window", await page.evaluate(() => document.querySelector('[role="status"]').textContent), "8 matches");
  await page.keyboard.type("r");
  await page.waitForTimeout(80);
  check("/r lists every match", /·/.test(await headings()), false);
  await clear();
  // A taller window shows three of each, which here is all of them.
  await page.setViewportSize({ width: 1280, height: 800 });
  // "/" opens the list: M11c's Snippets and commands, then skills (every copy with its source) and actions.
  await page.keyboard.type("/");
  await page.waitForTimeout(80);
  check("/ groups", await headings(), "Snippets|Claude Code commands|Skills|Actions");
  check("/ options", await options(), "Daily standup, snippet|review, snippet|/context, Claude Code command, Show how much of the context window this conversation uses.|/compact, Claude Code command, Summarize the conversation so far to free up context.|review, Lokkit skill|review, project skill, .claude/skills/review|deploy, personal skill, ~/.claude/skills/deploy|Attach Files…|Defaults…|MCP Servers…");
  check("/ announced", await page.evaluate(() => document.querySelector('[role="status"]').textContent), "10 matches");
  // Keyboard: "review" is shared (M11c), so nothing is active; ↓ three times then Enter picks the project copy, one pill and a space.
  await page.keyboard.type("rev");
  await page.waitForTimeout(80);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  check("active option via aria", await page.evaluate(() => document.getElementById(document.querySelector('[role="textbox"]').getAttribute("aria-activedescendant"))?.getAttribute("aria-label")), "review, project skill, .claude/skills/review");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(30);
  check("skill picked by Enter", await read(), "[skill · review · project] ");
  check("enter didn't send", await page.evaluate(() => window.sends.length), 0);
  // Repeat with Tab: the same skill again stays (shared: ↓ past the snippet to the Lokkit copy first).
  await page.keyboard.type("/review");
  await page.waitForTimeout(80);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Tab");
  await page.waitForTimeout(30);
  check("repeat by Tab", await read(), "[skill · review · project] [skill · review · Lokkit] ");
  // Space after a / leaves the text as typed.
  await page.keyboard.type("/tmp ");
  check("space keeps /tmp", await listOpen(), false);
  check("/tmp text", (await read()).endsWith("/tmp "), true);
  // Pointer pick of an action: only its token goes; the action runs.
  await page.keyboard.type("keep /def");
  await page.waitForTimeout(80);
  await page.locator(".mention-option", { hasText: "Defaults…" }).click();
  await page.waitForTimeout(30);
  check("action ran", await page.evaluate(() => window.ran.join()), "defaults");
  check("action token consumed only", (await read()).endsWith("/tmp keep "), true);
  // Escape closes the list, keeps the trigger, never stops the turn.
  await page.keyboard.type("/att");
  await page.waitForTimeout(80);
  await page.keyboard.press("Escape");
  check("escape closes", await listOpen(), false);
  check("escape keeps text", (await read()).endsWith("/att"), true);
  check("escape didn't stop", await page.evaluate(() => window.ran.join()), "defaults");
  // No match: Enter sends what was typed.
  await clear();
  await page.keyboard.type("/zzz");
  await page.waitForTimeout(80);
  check("no match line", await page.evaluate(() => document.querySelector(".mention-line")?.textContent), "No snippets, commands, skills or actions match.");
  await page.keyboard.press("Enter");
  check("enter with no match sends", await page.evaluate(() => window.sends.length), 1);
  // @: files and folders from the search, then Lokkit's items; the older, slower answer never replaces the newer.
  await clear();
  await page.keyboard.type("@sl");
  await page.waitForTimeout(40);
  await page.keyboard.type("o");
  await page.waitForTimeout(600);
  check("@ newest answer kept", await options(), "src/slo.ts, file|src/my file.ts, file|src/, folder");
  await clear();
  await page.keyboard.type("@ship");
  await page.waitForTimeout(120);
  check("@ groups", await headings(), "Files|Folders|Plans|Builds");
  check("@ announced", await page.evaluate(() => document.querySelector('[role="status"]').textContent), "5 matches");
  // Narrowed: @build then a query lists Builds only; a pick takes a fresh snapshot.
  await clear();
  await page.keyboard.type("see @build ship");
  await page.waitForTimeout(120);
  check("@build narrows", await headings(), "Builds");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(80);
  check("object picked", await read(), "see [Build · Ship the composer · active · 9 tasks] ");
  // Pointer: @ then a plan by click.
  await page.keyboard.type("@plan ");
  await page.waitForTimeout(80);
  await page.locator(".mention-option").first().click();
  await page.waitForTimeout(80);
  check("plan picked by click", (await read()).endsWith("[plan · Ship the composer · active · 9 tasks] "), true);
  // A file pick with Enter: the path as text.
  await page.keyboard.type("@sh");
  await page.waitForTimeout(120);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(30);
  check("file picked", (await read()).endsWith("@src/sh.ts "), true);
  // An email never opens a list.
  await page.keyboard.type("a@b.co /x/y");
  await page.waitForTimeout(80);
  check("no list in email or path", await listOpen(), false);
  return out.join("\n");
}
