// Icon buttons and their tooltip (Icon.md), in the whole window on fixtures: the wait, the keyboard, the pointer on the
// tooltip, its place, what a screen reader gets, and Escape in the field during a turn and in the worker window. Run by
// run.sh; returns one PASS or FAIL line per check.
async page => {
  const HEADER = "123e4567-e89b-42d3-a456-426614174000";
  const out = [];
  const check = (name, got, want) => out.push(`${JSON.stringify(got) === JSON.stringify(want) ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(want) ? "" : ` want ${JSON.stringify(want)}`}`);
  const wait = (ms = 100) => page.waitForTimeout(ms);
  page.setDefaultTimeout(5000);
  const icon = async (...args) => { await page.evaluate((args) => window.lk.icon(...args), args); await wait(50); };
  const tips = () => page.evaluate(() => [...document.querySelectorAll(".tooltip:popover-open")].map((el) => el.textContent));
  const button = (name) => page.getByRole("button", { name, exact: true });
  const away = async () => { await page.mouse.move(450, 200); await wait(250); };
  const box = (selector) => page.evaluate((selector) => { const r = document.querySelector(selector).getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; }, selector);
  const inside = (r) => r.left >= 0 && r.top >= 0 && r.right <= 1280 && r.bottom <= 720;
  const stops = () => page.evaluate(() => window.lk.count("stop"));
  const field = page.locator('.centre main:not([hidden]) .chat-composer [role="textbox"]');

  await page.setViewportSize({ width: 1280, height: 720 });
  await wait(200);
  await page.getByRole("button", { name: "Resume", exact: true }).first().click(); await wait(250);
  const composer = ".centre main:not([hidden]) .chat-composer";
  await icon(composer, { icon: "paperclip", name: "Icon in the field" });
  await icon(composer, { icon: "x", name: "Small one", small: true });
  await icon(composer, { icon: "hammer", name: "Not now", disabled: true, title: "Wait for the turn to end." });

  const size = (name) => button(name).evaluate((el) => [el.offsetWidth, el.offsetHeight, el.querySelector("svg").getBoundingClientRect().width]);
  check("28 px with a 16 px icon; small, 24 px with 12 px", [await size("Icon in the field"), await size("Small one")], [[28, 28, 16], [24, 24, 12]]);

  await away();
  await button("Icon in the field").hover();
  await wait(200);
  check("200 ms: no tooltip yet", await tips(), []);
  await wait(300);
  check("500 ms: the button's name", await tips(), ["Icon in the field"]);
  const [b, t] = [await button("Icon in the field").boundingBox(), await box(".tooltip:popover-open")];
  check("above the button, 4 px away, in the window", [Math.round(b.y - t.bottom), inside(t)], [4, true]);
  await page.mouse.move((t.left + t.right) / 2, (t.top + t.bottom) / 2, { steps: 6 }); await wait(500);
  check("the pointer on the tooltip keeps it", await tips(), ["Icon in the field"]);
  await away();
  check("away from both, it hides", await tips(), []);

  await button("Not now").hover({ force: true }); await wait(500);
  check("disabled: the title keeps the reason, no tooltip", [await tips(), await button("Not now").getAttribute("title")], [[], "Wait for the turn to end."]);
  await away();

  await button("Small one").focus(); await page.keyboard.press("Shift+Tab"); await wait(500);
  check("the keyboard on it shows it, with the ring", [await tips(), await button("Icon in the field").evaluate((el) => [el === document.activeElement, getComputedStyle(el).outlineWidth])], [["Icon in the field"], [true, "2px"]]);
  await page.keyboard.press("Tab"); await wait(500);
  check("the next button's tooltip takes its place", await tips(), ["Small one"]);

  // A screen reader hears the name once: the tooltip isn't a description too.
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = await cdp.send("Accessibility.getFullAXTree");
  const seen = nodes.filter((n) => n.name?.value === "Small one" && !n.ignored).map((n) => [n.role.value, n.description?.value ?? ""]);
  check("one name, no description", seen, [["button", ""]]);

  // A turn is running and the focus is in the field: Escape would stop it.
  await field.click(); await away();
  await page.evaluate((id) => window.lk.emit(id, { type: "status", status: "working" }), HEADER); await wait();
  await button("Icon in the field").hover(); await wait(500);
  check("a turn, the focus in the field, a tooltip", [await tips(), await field.evaluate((el) => el === document.activeElement)], [["Icon in the field"], true]);
  await page.keyboard.press("Escape"); await wait();
  check("Escape hides only the tooltip", [await tips(), await stops()], [[], 0]);
  await page.keyboard.press("Escape"); await wait();
  check("the next one stops the turn", await stops(), 1);
  await away(); await button("Small one").focus(); await page.keyboard.press("Shift+Tab"); await wait(500);
  await page.keyboard.press("Escape"); await wait();
  check("on the button itself, too", [await tips(), await stops(), await button("Icon in the field").evaluate((el) => el === document.activeElement)], [[], 1, true]);

  // At the window's edges.
  const long = "Remove a file with quite a long name, whose words go on past any sensible width of a tooltip.ts";
  await page.evaluate(() => document.activeElement.blur());
  for (const [name, corner] of [["top left", "top: 0; left: 0"], ["top right", "top: 0; right: 0"], ["bottom right", "bottom: 0; right: 0"], ["bottom left", "bottom: 0; left: 0"]]) {
    await icon("body", { icon: "x", name: `${name}: ${long}` }, corner);
    await button(`${name}: ${long}`).hover(); await wait(500);
    const r = await box(".tooltip:popover-open"), at = await button(`${name}: ${long}`).boundingBox();
    check(`${name}: whole, ${name.startsWith("top") ? "below" : "above"} the button`, [inside(r), name.startsWith("top") ? r.top >= at.y + at.height : r.bottom <= at.y], [true, true]);
    await away();
  }

  // The worker window: Escape would close it.
  const worker = page.locator("dialog.worker-modal");
  await page.getByRole("group", { name: /^Planner: Plan the header/ }).getByRole("button", { name: "Open", exact: true }).click(); await wait(250);
  await icon("dialog.worker-modal .worker-actions", { icon: "maximize-2", name: "Icon in the window" });
  const isOpen = () => worker.evaluate((el) => el.open);
  await button("Icon in the window").hover(); await wait(500);
  check("in the worker window, a tooltip", [await tips(), await isOpen()], [["Icon in the window"], true]);
  await page.keyboard.press("Escape"); await wait();
  check("Escape leaves the window open", [await tips(), await isOpen()], [[], true]);
  await page.keyboard.press("Escape"); await wait(200);
  check("the next one closes it", await worker.evaluateAll((all) => all.some((el) => el.open)), false);
  return out.join("\n");
}
