// Project tabs: the strip (ProjectTabs.md) on fixtures, `?strip` (app.tsx): the keyboard on the tabs, the close button over
// the mark, wide and slim states, the fit with 12 tabs, the ProjectsButton's words, Welcome, full screen, the live region,
// Reduce motion and the inset focus ring. Run by run.sh; returns one PASS or FAIL line per check.
async page => {
  const out = [];
  const check = (name, got, want) => out.push(`${JSON.stringify(got) === JSON.stringify(want) ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(want) ? "" : ` want ${JSON.stringify(want)}`}`);
  const wait = (ms = 100) => page.waitForTimeout(ms);
  page.setDefaultTimeout(5000);
  const cdp = await page.context().newCDPSession(page);
  const motion = (value) => cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value }] });
  const show = async (name) => { await page.evaluate((name) => window.sk.show(name), name); await wait(150); };
  const calls = () => page.evaluate(() => window.sk.calls.splice(0));
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
  const names = () => page.evaluate(() => [...document.querySelectorAll("[role=tab]")].map((el) => el.getAttribute("aria-label")));
  const tabOf = (name) => page.locator(".tab").filter({ has: page.locator(".tab-name", { hasText: name }) });
  const closeAndMark = (name) => page.evaluate((name) => {
    const tab = [...document.querySelectorAll(".tab")].find((t) => t.querySelector(".tab-name").textContent === name);
    return [getComputedStyle(tab.querySelector(".tab-close")).opacity, getComputedStyle(tab.querySelector(".tab-mark .icon")).visibility];
  }, name);
  const stateLook = () => page.evaluate(() => [...document.querySelectorAll(".tab-state")].map((el) => [getComputedStyle(el.querySelector(".tab-pill")).display, getComputedStyle(el.querySelector(".tab-slim")).display]));
  const summary = () => page.evaluate(() => { const b = document.querySelector(".strip-projects"); return [b.getAttribute("aria-label"), b.textContent]; });

  await page.setViewportSize({ width: 1440, height: 900 });
  await motion("no-preference");
  await show("three");

  // The keyboard: the roving tabindex, ← → Home End, and Return.
  await page.locator("[role=tab][aria-selected=true]").focus();
  check("the selected tab is the one in the Tab order", await focused(), "tidepool, working");
  await page.keyboard.press("ArrowRight");
  check("→ the next tab", await focused(), "field-recorder");
  await page.keyboard.press("End");
  check("End the last", await focused(), "invoice-parser");
  await page.keyboard.press("Home");
  check("Home the first", await focused(), "tidepool, working");
  await page.keyboard.press("ArrowLeft");
  check("← at the first stays there", await focused(), "tidepool, working");
  await page.keyboard.press("ArrowRight");
  await calls();
  await page.keyboard.press("Enter");
  check("Return selects it, as main's", await calls(), [["select", 2]]);
  const ring = await page.evaluate(() => { const s = getComputedStyle(document.activeElement); return [s.outlineStyle, s.outlineWidth, s.outlineOffset]; });
  check("the inset focus ring", ring, ["solid", "2px", "-2px"]);

  // The close button: over the mark on the selected tab and on hover.
  await page.evaluate(() => document.activeElement.blur()); // the keyboard on a tab shows its close button too
  await page.mouse.move(700, 600); await wait(250);
  check("out of view, no hover: the mark", await closeAndMark("field-recorder"), ["0", "visible"]);
  await tabOf("field-recorder").hover(); await wait(250);
  check("hover: the close button replaces the mark", await closeAndMark("field-recorder"), ["1", "hidden"]);
  check("the selected tab: the close button", await closeAndMark("tidepool"), ["1", "hidden"]);
  await page.locator('.tab-close[aria-label="Close field-recorder"]').click();
  check("× closes that tab", await calls(), [["close", 2]]);
  await tabOf("invoice-parser").click({ button: "right" });
  check("a right-click asks for the native menu", await calls(), [["menu", 3]]);
  await page.locator("[role=tab]").nth(2).focus();
  await page.keyboard.press("Shift+F10");
  check("⇧F10 too", await calls(), [["menu", 3]]);

  // States, wide at 1,440 px and slim at 900.
  await page.mouse.move(700, 600);
  await show("states");
  check("each state is in the accessible name", await names(), ["tidepool", "field-recorder, needs you", "invoice-parser, working", "ledger, finished", "atlas, needs you, working"]);
  check("wide: the pills", await stateLook(), [["flex", "none"], ["flex", "none"], ["flex", "none"]]);
  await page.setViewportSize({ width: 900, height: 600 }); await wait(250);
  check("900 px: four tabs show, the rest counted", (await names()).length, 4);
  check("slim: the marks", await stateLook(), [["none", "grid"], ["none", "grid"]]);
  check("slim: the words stay in the title", await tabOf("field-recorder").locator("[role=tab]").getAttribute("title"), "field-recorder · Needs you");
  check("the ProjectsButton's words", await summary(), ["Projects, 2 need you, 1 more, 1 working in background", "2 need you1 more · 1 working in background"]);

  // Twelve tabs: the selected one always shows.
  await page.setViewportSize({ width: 1440, height: 900 }); await wait(250);
  await show("twelve");
  check("1,440 px: seven, then the selected", await names(), ["tidepool", "field-recorder", "invoice-parser", "ledger", "atlas", "notes", "storefront", "quarry"]);
  check("its words", (await summary())[0], "Projects, 1 needs you, 4 more, 1 working in background");
  await page.setViewportSize({ width: 900, height: 600 }); await wait(250);
  check("900 px: three, then the selected", await names(), ["tidepool", "field-recorder", "invoice-parser", "quarry"]);
  check("its words", (await summary())[0], "Projects, 1 needs you, 8 more, 1 working in background");
  await page.locator(".strip-projects").click();
  check("the button asks for the list, and reads expanded", [await calls(), await page.locator(".strip-projects").getAttribute("aria-expanded")], [[["toggleList", undefined]], "true"]);
  await page.evaluate(() => window.sk.setListOpen(false));
  await show("one");
  check("nothing to say: just the arrow", await summary(), ["Projects", ""]);

  // The gear: at the right end, after the ProjectsButton; its tooltip stays inside the strip, which the project's page doesn't cover.
  const box = (selector) => page.evaluate((selector) => { const r = document.querySelector(selector).getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; }, selector);
  await show("six");
  for (const width of [900, 1280, 1680]) {
    await page.setViewportSize({ width, height: 600 }); await wait(250);
    const edges = await page.evaluate(() => [...document.querySelectorAll(".tab, .strip-add, .strip-projects, .strip-settings")].map((el) => { const r = el.getBoundingClientRect(); return [r.left, r.right]; }));
    check(`${width} px, six tabs: nothing covers anything`, edges.every(([left], i) => i === 0 || left >= edges[i - 1][1]), true);
    check(`${width} px: the gear is at the right end`, (await box(".strip-settings"))[2], width - 8);
  }
  await page.setViewportSize({ width: 900, height: 600 }); await wait(250);
  check("900 px, six tabs: four fit", (await names()).length, 4);
  await page.locator(".strip-projects").focus();
  await page.keyboard.press("Tab"); await wait(500);
  check("Tab: the gear follows the ProjectsButton", await page.evaluate(() => { const b = document.activeElement; const s = getComputedStyle(b); return [b.getAttribute("aria-label"), b.getAttribute("aria-pressed"), s.outlineStyle, s.outlineOffset]; }), ["Settings", "false", "solid", "-2px"]);
  const tip = await page.evaluate(() => { const t = document.querySelector(".strip-settings + .tooltip"); const r = t.getBoundingClientRect(); return [t.matches(":popover-open"), t.textContent, r.top >= 0 && r.bottom <= 40, r.right <= document.querySelector(".strip-settings").getBoundingClientRect().left]; });
  check("its tooltip has the keys, inside the strip, beside it", tip, [true, "Settings ⌘,", true, true]);
  await calls();
  await page.keyboard.press("Enter");
  check("it asks main for Settings", (await calls()).map(([name]) => name), ["settings"]);
  await page.evaluate(() => document.activeElement.blur());
  await page.setViewportSize({ width: 1440, height: 900 }); await page.mouse.move(700, 600);
  await show("settings"); await wait(200);
  check("Settings open: the gear is pressed; no tab is drawn selected, but one still is", await page.evaluate(() => [document.querySelector(".strip-settings").getAttribute("aria-pressed"), document.querySelectorAll(".tab[data-selected]").length, document.querySelectorAll("[aria-selected=true]").length]), ["true", 0, 1]);
  check("the tab's mark and state show", [await closeAndMark("tidepool"), await stateLook()], [["0", "visible"], [["flex", "none"]]]);

  // Welcome, full screen and the live region.
  await show("welcome");
  check("Welcome: only the window buttons' space", await page.evaluate(() => [document.querySelectorAll("[role=tab]").length, document.querySelectorAll(".strip-add, .strip-projects, .strip-settings").length, document.querySelector(".strip-buttons").offsetWidth]), [0, 0, 76]);
  await show("full");
  check("full screen: the window buttons' space shrinks", await page.evaluate(() => document.querySelector(".strip-buttons").offsetWidth), 16);
  await show("announce");
  check("an announcement, in the polite live region", await page.evaluate(() => { const r = document.querySelector("[aria-live=polite]"); return r.textContent; }), "field-recorder has finished.");
  await wait(1200);
  check("cleared after it", await page.evaluate(() => document.querySelector("[aria-live=polite]").textContent), "");

  // Motion: the ring turns and a return plays; under Reduce motion, neither. At 1,440 px, where the returning tab fits.
  await page.setViewportSize({ width: 1440, height: 900 }); await wait(250);
  await show("states");
  const animations = () => page.evaluate(() => [getComputedStyle(document.querySelector(".tab-mark[data-ring] .icon")).animationName, getComputedStyle(document.querySelector(".tab[data-back]")).animationName]);
  check("the ring turns, the return plays", await animations(), ["tab-spin", "tab-return"]);
  await motion("reduce"); await wait(100);
  check("Reduce motion: no motion", await animations(), ["none", "none"]);
  await motion("no-preference");
  return out.join("\n");
}
