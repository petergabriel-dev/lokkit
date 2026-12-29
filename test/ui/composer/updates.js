// Review's update rows on fixtures (`?app&window&updates`, app.tsx; BuildReview.md, "Brought up to date"): each kind's row
// and pane, an update that waits, a correction, by keyboard, nothing wider than its box, and the screenshots at 900×600
// and 1440×900, light, dark and Reduce transparency, in out/ui-composer/shots/updates-*.png. Run by run.sh.
async page => {
  const out = [];
  const check = (name, got, want) => out.push(`${JSON.stringify(got) === JSON.stringify(want) ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(want) ? "" : ` want ${JSON.stringify(want)}`}`);
  const wait = (ms = 150) => page.waitForTimeout(ms);
  const modal = page.locator("dialog.worker-modal");
  const cdp = await page.context().newCDPSession(page);
  const media = (scheme, rt) => cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-transparency", value: rt }] });
  const open = async (title) => {
    for (let i = 0; i < 3 && await modal.isVisible(); i++) { await page.keyboard.press("Escape"); await wait(80); }
    await page.locator(".centre main:not([hidden])").getByRole("group", { name: new RegExp(`^Build: ${title}`) }).getByRole("button", { name: "Open", exact: true }).click(); await wait();
    await modal.getByRole("tab", { name: "Review", exact: true }).click(); await wait(250);
  };
  const pick = (i) => modal.locator(".review-pick").nth(i);
  const pane = modal.locator(".review-changes");
  // Nothing sideways, in the window or in either pane.
  const fits = () => modal.evaluate((el) => [el, ...el.querySelectorAll(".review-list, .review-changes, .review-pick, .review-warning")].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.className));
  const KINDS = ["none", "fixed", "left", "unread"];
  const LINE = "Only what was changed to fix the conflict. Lines with <<<<<<< and >>>>>>> show where the two sides differed.";
  try {
    await page.setViewportSize({ width: 900, height: 600 }); await wait(250);
    await open("Share a trip");
    const rows = await modal.locator(".review-pick").evaluateAll((rows) => rows.map((r) => [r.querySelector(".review-pick-title").textContent, r.querySelector(".review-pick-stats").textContent.replace(/\s+/g, " ").trim()]));
    const UPDATED = "Brought up to date with main";
    check("the rows", rows.slice(1), [[UPDATED, "No conflicts"], [UPDATED, "conflict fixed · 1 file +2 −5"], [UPDATED, "conflict fixed · 1 file"], [UPDATED, "conflict fixed"]]);
    check("an update is no finished task", await modal.locator(".review-list-head").textContent(), "1 finished task");
    // By keyboard, from the row before: the pick, the pane's name and its words.
    await pick(0).focus();
    const panes = [];
    for (const _ of KINDS) {
      await page.keyboard.press("Tab"); await page.keyboard.press("Enter"); await wait();
      panes.push(await pane.evaluate((el) => [el.getAttribute("aria-label"), el.querySelector(":scope > p")?.textContent, el.querySelector(":scope > p")?.getAttribute("role") ?? null, el.querySelectorAll(".diff-file").length, el.textContent.includes("remerge CONFLICT")]));
    }
    const LABEL = `Changes: ${UPDATED}`;
    check("each pane, by keyboard", panes, [[LABEL, "Nothing was changed by hand.", null, 0, false], [LABEL, LINE, null, 1, false], [LABEL, LINE, null, 0, true], [LABEL, "Lokkit couldn't read how the conflict was fixed. Use Refresh changes in “…”.", "alert", 0, false]]);
    check("the picked row", await modal.locator('.review-pick[aria-current="true"]').evaluateAll((all) => all.map((el) => [...el.closest("ul").querySelectorAll(".review-pick")].indexOf(el))), [4]);
    await pick(2).click(); await wait();
    check("the markers are removed lines", await pane.locator('.diff-line[data-m="del"] code').allTextContents().then((all) => all.map((t) => t.slice(0, 7))), ["<<<<<<<", "export ", "=======", "export ", ">>>>>>>"]);

    for (const [width, height] of [[900, 600], [1440, 900]]) {
      await page.setViewportSize({ width, height }); await wait();
      const wide = [];
      await open("Share a trip");
      for (let i = 1; i < 5; i++) { await pick(i).click(); await wait(); wide.push(...await fits()); }
      await open("Trip reminders");
      wide.push(...await fits());
      check(`${width}×${height}: nothing too wide, a 200-character path too`, wide, []);
    }
    check("an update waits: its files, not uncommitted ones, and no bar", [await pane.locator(".review-warning").evaluateAll((all) => all.map((el) => [el.firstChild.textContent + el.childNodes[1].textContent, el.getAttribute("role"), el.querySelectorAll("li").length])), await modal.locator(".worker-bar").count()], [[["main has moved, and these files conflict. The Build is fixing them:", "status", 2]], 0]);
    await open("Trip map");
    check("a correction is the conversation's", await pane.locator(":scope > p").first().textContent(), "Fix the header asked for a correction: Day view's days() is gone from src/trips/trip.ts. Keep both functions.");

    let taken = 0;
    for (const [width, height] of [[900, 600], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      for (const scheme of ["light", "dark"]) for (const rt of ["no-preference", "reduce"]) {
        await media(scheme, rt);
        const shot = async (name) => { await wait(120); await page.screenshot({ path: `shots/updates-${width}x${height}-${scheme}-${rt === "reduce" ? "solid" : "glass"}-${name}.png` }); taken++; };
        await open("Share a trip");
        for (const [i, name] of KINDS.entries()) { await pick(i + 1).click(); await shot(name); }
        await open("Trip reminders"); await shot("waiting");
        await open("Trip map"); await shot("correction");
      }
    }
    check("screenshots taken", taken, 48);
  } catch (e) {
    out.push(`FAIL ${String(e.message).split("\n")[0]}`);
  }
  return out.join("\n");
}
