// Project tabs: the overlay (ProjectTabs.md, ProjectsList and ClosedNote) on fixtures, `?overlay` (app.tsx): the list's
// sections and rows, ↑ ↓, Stop, the note, Escape and an outside click with the focus after each, Reduce motion and the
// inset focus ring. Run by run.sh; returns one PASS or FAIL line per check.
async page => {
  const out = [];
  const check = (name, got, want) => out.push(`${JSON.stringify(got) === JSON.stringify(want) ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(want) ? "" : ` want ${JSON.stringify(want)}`}`);
  const wait = (ms = 100) => page.waitForTimeout(ms);
  page.setDefaultTimeout(5000);
  const cdp = await page.context().newCDPSession(page);
  const motion = (value) => cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value }] });
  const show = async (name) => { await page.evaluate((name) => window.sk.show(name), name); await wait(150); };
  const calls = () => page.evaluate(() => window.sk.calls.splice(0));
  const focused = () => page.evaluate(() => document.activeElement?.textContent ?? "");
  const sections = () => page.evaluate(() => [...document.querySelectorAll(".overlay h3")].map((h) => h.textContent));
  const recentRows = () => page.evaluate(() => { const h = [...document.querySelectorAll(".overlay h3")].find((x) => x.textContent === "Recent"); return h ? h.nextElementSibling.children.length : 0; });
  const paneShown = () => page.evaluate(() => !!document.querySelector(".overlay-pane"));

  await page.setViewportSize({ width: 1280, height: 800 });
  await motion("no-preference");
  await show("list");

  check("a dialog named Projects", await page.getByRole("dialog", { name: "Projects", exact: true }).count(), 1);
  check("its sections", await sections(), ["Closed, not finished", "Open", "Recent"]);
  check("the focus starts on the first row", await focused(), "harborClaude Code, Codex · 12 min");
  await page.keyboard.press("ArrowDown");
  check("↓ the next row", await focused(), "orchardNeeds you");
  await page.keyboard.press("ArrowDown");
  check("↓ again, into Open, past Stop", await focused(), "tidepool");
  await page.keyboard.press("ArrowUp");
  check("↑ back", await focused(), "orchardNeeds you");
  const ring = await page.evaluate(() => { const s = getComputedStyle(document.activeElement); return [s.outlineStyle, s.outlineWidth, s.outlineOffset]; });
  check("the inset focus ring on a row", ring, ["solid", "2px", "-2px"]);
  check("Recent: 3 rows", await recentRows(), 3);

  // The rows ask main: a tab, Stop (pressed until main answers), a recent by key or its idle tab, Open another project.
  await page.getByRole("button", { name: "Stop agents in harbor", exact: true }).click();
  await page.getByRole("button", { name: "Stop agents in harbor", exact: true }).click({ force: true });
  check("Stop once, then it reads pressed", [await calls(), await page.getByRole("button", { name: "Stop agents in harbor" }).getAttribute("aria-disabled")], [[["stop", 7]], "true"]);
  await page.locator(".overlay-row", { hasText: "field-recorder" }).click();
  await page.locator(".overlay-row", { hasText: "quarry" }).click();
  await page.locator(".overlay-row", { hasText: "storefront" }).click();
  await page.locator(".overlay-row", { hasText: "Open another project" }).click();
  check("a tab, an idle tab, a saved project by key, another project", await calls(), [["select", 2], ["select", 9], ["openRecent", "11111111111111111111111111111111"], ["openAnother", undefined]]);

  // Short windows and many open tabs.
  await show("short");
  check("short: 1 Recent row", await recentRows(), 1);
  await show("many");
  check("6 open tabs: no Recent", await sections(), ["Closed, not finished", "Open"]);
  await show("open");
  check("empty sections are left out", await sections(), ["Open"]);

  // Escape and a click outside ask main to dismiss; the fixture closes it, as main does.
  await show("list");
  await page.keyboard.press("Escape"); await wait();
  check("Escape asks to dismiss, and the pane goes", [await calls(), await paneShown()], [[["dismiss", undefined]], false]);
  await show("list");
  await page.locator(".overlay h3").first().click(); await wait();
  check("a click inside the pane doesn't", [await calls(), await paneShown()], [[], true]);
  await page.mouse.click(200, 500); await wait();
  check("a click outside does", [await calls(), await paneShown()], [[["dismiss", undefined]], false]);

  // The note: labelled by its first sentence, the focus on Keep.
  await show("working");
  check("working: its dialog's name", await page.getByRole("dialog", { name: "harbor is still working.", exact: true }).count(), 1);
  check("the focus starts on Keep working", await focused(), "Keep working");
  await page.getByRole("button", { name: "Stop agents", exact: true }).click();
  await page.getByRole("button", { name: "Keep working", exact: true }).click();
  check("Stop agents and Keep ask main", await calls(), [["note", "stop"], ["note", "keep"]]);
  await show("needs");
  check("needs: its words", [await page.getByRole("dialog", { name: "orchard still needs you.", exact: true }).count(), await focused()], [1, "Keep waiting"]);
  await page.keyboard.press("Escape"); await wait();
  check("Escape dismisses the note too", [await calls(), await paneShown()], [[["dismiss", undefined]], false]);

  // The ring in the list turns; under Reduce motion it doesn't.
  await show("list");
  const spin = () => page.evaluate(() => getComputedStyle(document.querySelector(".overlay-mark[data-ring] .icon")).animationName);
  check("the ring turns", await spin(), "tab-spin");
  await motion("reduce"); await wait(100);
  check("Reduce motion: still", await spin(), "none");
  await motion("no-preference");
  return out.join("\n");
}
