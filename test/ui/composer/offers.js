// §28 L25, §23 CM5: commit offers in the whole window on fixtures: a repeat, a changed file, a typed message, Not now, a wait, a commit made elsewhere, and a merge refused with overlapping offers. Run by run.sh; returns one PASS or FAIL line per check.
async page => {
  const HEADER = "123e4567-e89b-42d3-a456-426614174000", LOGIN = "123e4567-e89b-42d3-a456-426614174001";
  const out = [];
  const check = (name, got, want) => out.push(`${JSON.stringify(got) === JSON.stringify(want) ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(want) ? "" : ` want ${JSON.stringify(want)}`}`);
  const wait = (ms = 120) => page.waitForTimeout(ms);
  const focus = () => page.evaluate(() => (document.activeElement === document.body ? "body" : document.activeElement.textContent.trim()));
  const CHANGED = "Nothing was committed: files changed after this offer. Check them, then press Commit again.";
  await wait(200);
  await page.evaluate(({ HEADER, LOGIN, CHANGED }) => {
    const { lk } = window;
    const offer = (id, conversation, name, files) => ({ id, conversation, name, files, message: `Fix ${name}`, state: "offered", taken: [] });
    lk.state.offers = [offer("o-00000000000a", HEADER, "header", ["a.ts", "b.ts"]), offer("o-00000000000b", LOGIN, "login", ["b.ts"])];
    lk.set = (id, change) => { Object.assign(lk.state.offers.find((o) => o.id === id), change); lk.push(); };
    lk.CHANGED = CHANGED;
    const card = (id, offerId, again) => ({ type: "proposal", id, ui: "u", summary: "Commit offer", offer: offerId, ...(again ? { again } : {}) });
    lk.logs[HEADER].push(card("p1", "o-00000000000a"), ...Array.from({ length: 40 }, (_, i) => ({ type: "text", id: `t${i}`, text: `Line ${i}` })), card("p2", "o-00000000000a", ["a.ts"]));
    lk.state.builds = [{ id: "b-0123456789ab", plan: "p-0123456789ab", thread: "th", cli: "claude", status: "active", baseBranch: "main", branch: "lokkit/b", done: 1, total: 1, ticks: [], ready: true, live: false, conversation: HEADER }];
    lk.state.plans = [{ id: "p-0123456789ab", thread: "th", title: "Ship it", status: "active", sha256: "x", bytes: 1, taskCount: 1, createdAt: "2026-12-22T09:00:00.000Z" }];
    lk.push();
  }, { HEADER, LOGIN, CHANGED });
  await page.getByRole("button", { name: "Resume", exact: true }).click();
  await wait(300);
  const card = page.locator(".centre main:not([hidden]) .offer-card");
  const commit = card.getByRole("button", { name: /^Commit/ });
  const field = card.getByRole("textbox");
  const set = (change) => page.evaluate((c) => window.lk.set("o-00000000000a", c), change);

  // The repeat: one card, one line, Show offer.
  check("one card and one line", [await card.count(), await page.locator(".offer-again p").allTextContents()], [1, ["Offered again: a.ts."]]);
  const show = page.getByRole("button", { name: "Show offer" });
  await show.scrollIntoViewIfNeeded();
  await show.focus();
  check("the card is out of view", await card.evaluate((el) => el.getBoundingClientRect().bottom < 60), true);
  await page.keyboard.press("Enter");
  await wait();
  check("Show offer shows it, focus stays", [await card.evaluate((el) => { const r = el.getBoundingClientRect(), box = el.closest(".chat-transcript").getBoundingClientRect(); return r.top >= box.top - 1 && r.bottom <= box.bottom + 1; }), await focus()], [true, "Show offer"]);

  // An updated offer shows its new message until the user types; then theirs stays.
  await set({ message: "Fix it well" });
  await wait();
  check("an untouched message follows the offer", await field.inputValue(), "Fix it well");
  await field.fill("My words");
  await set({ message: "Fix it again", changed: ["a.ts"] });
  await wait();
  check("a typed one stays; the changed file is named", [await field.inputValue(), await card.locator(".offer-taken-line").allTextContents()], ["My words", ["a.ts changed after this offer. Check it before you commit."]]);

  // Commit finds the change: nothing committed, said once, focus on Commit; a double press sends one.
  await page.evaluate(() => { window.lk.answers.commitOffer = () => ({ ok: false, error: window.lk.CHANGED }); });
  await commit.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  check("one request while it runs", [await commit.textContent(), await page.evaluate(() => window.lk.count("commitOffer"))], ["Committing…", 1]);
  await wait();
  check("refused: said once, text and focus kept", [await card.getByRole("alert").allTextContents(), await field.inputValue(), await focus()], [[CHANGED], "My words", "Commit"]);

  // A wait for the checkout, and Cancel.
  await page.evaluate(() => { window.lk.answers.commitOffer = () => new Promise((resolve) => (window.lk.commitDone = resolve)); });
  await page.keyboard.press("Enter");
  await page.evaluate((id) => { window.lk.state.checkout = { holder: { thread: id, name: "Fix the login" }, waiting: [], merges: [], commits: ["o-00000000000a"] }; window.lk.push(); }, LOGIN);
  await wait();
  check("waiting", await card.locator(".checkout-wait-title").textContent(), "Commit waits for the checkout");
  await card.getByRole("button", { name: "Cancel" }).click();
  await page.evaluate(() => { delete window.lk.state.checkout; window.lk.push(); window.lk.commitDone({ ok: false, error: "Canceled.", canceled: true }); });
  await wait();
  check("canceled: the card as it was, no error", [await commit.textContent(), await field.inputValue(), await card.getByRole("alert").count(), await page.evaluate(() => window.lk.count("cancelOfferWait"))], ["Commit", "My words", 0, 1]);

  // Not now keeps the words and the focus.
  await page.evaluate(() => { window.lk.answers.declineOffer = () => { window.lk.set("o-00000000000a", { state: "declined" }); return { ok: true }; }; });
  await card.getByRole("button", { name: "Not now" }).press("Enter");
  await wait();
  check("Not now", [await card.locator(".offer-text").textContent(), await card.getByRole("button").allTextContents(), await focus()], ["My words", ["Commit"], "Commit"]);

  // CM5: the merge refused with both offers open. b.ts is in both; the header's offer holds something else now.
  await set({ changed: ["b.ts"] });
  await page.evaluate(() => {
    window.lk.review = { ok: true, review: { head: "a".repeat(40), title: "Ship it", baseBranch: "main", branch: "lokkit/b", baseMoved: false, commits: [], uncommitted: [], leftOut: [], docs: { errors: [], warnings: [] }, merge: { refused: "Merge refused.", files: ["a.ts", "b.ts"], uncommitted: true } } };
    window.lk.answers.reviewBuild = window.lk.review;
  });
  await page.getByRole("group", { name: /^Build: Ship it/ }).getByRole("button", { name: "Open review" }).click();
  await wait(250);
  const refused = page.locator(".review-refused");
  const listed = () => refused.locator(".offer-row").evaluateAll((rows) => rows.map((row) => `${row.querySelector(".offer-row-name").textContent}: ${row.querySelector(".offer-row-files").textContent} ${row.querySelector(".offer-row-side").textContent}`));
  check("each file once", [await listed(), await refused.locator(".offer-row-changed").allTextContents(), await refused.locator(".review-files").count()], [["login: b.ts Commit", "header: a.ts Commit"], ["Changed after this offer: b.ts."], 0]);
  // L43: a short review with the refusal at the top of the changes: the two panes scroll, each by itself; the bar
  // under them shows in full, with nothing empty under it.
  const size = page.viewportSize(), laid = [];
  for (const [width, height] of [[1280, 800], [900, 600]]) {
    await page.setViewportSize({ width, height });
    await page.locator(".review-changes").focus();
    await page.keyboard.press("Tab"); await page.keyboard.press("Tab"); await wait();
    laid.push(await page.evaluate(() => {
      const el = (s) => document.querySelector(s), box = (s) => el(s).getBoundingClientRect();
      // Only the panes scroll: each is a scroller, and nothing else in the panel overflows.
      const panes = [".review-list", ".review-changes"].map((s) => getComputedStyle(el(s)).overflowY);
      const over = [...el(".worker-panel").querySelectorAll("*")].filter((e) => e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY)).map((e) => e.className.split(" ")[0]).filter((c) => !/^review-(list|changes)$/.test(c));
      return [document.activeElement.closest(".offer-row")?.querySelector(".offer-row-name").textContent, [panes, over], Math.round(box(".worker-body").bottom - box(".worker-foot").bottom), box(".worker-foot").bottom <= box("dialog.worker-modal").bottom];
    }));
  }
  await page.setViewportSize(size);
  check("the last offer reached: two scrollers, the bar whole, no empty band", laid, [["header", [["auto", "auto"], []], 0, true], ["header", [["auto", "auto"], []], 0, true]]);
  await page.evaluate(({ LOGIN }) => { window.lk.answers.commitOffer = () => { const sha = "1234567".padEnd(40, "0"); window.lk.set("o-00000000000b", { state: "committed", commit: { sha, branch: "main", files: ["b.ts"] } }); window.lk.set("o-00000000000a", { changed: undefined, taken: [{ path: "b.ts", conversation: "login", sha }] }); return { ok: true }; }; }, { LOGIN });
  await refused.getByRole("group", { name: /^login/ }).getByRole("button", { name: "Commit" }).press("Enter");
  await wait();
  check("one committed from the refusal", await listed(), ["login: b.ts Committed 1234567 · on main", "header: a.ts Commit"]);
  // L37: its button went: the focus is on its row, not the page nor another Commit; Tab goes on to the next.
  const at = () => page.evaluate(() => document.activeElement.getAttribute("aria-label") ?? document.activeElement.textContent.trim());
  const sent = await page.evaluate(() => window.lk.count("commitOffer"));
  await page.keyboard.press("Enter"); await wait();
  check("focus on the committed row; another Enter sends nothing", [await at(), await page.evaluate(() => window.lk.count("commitOffer")) - sent], ["login: 1 file. Committed 1234567 on main.", 0]);
  await page.keyboard.press("Tab");
  check("Tab goes to the next Commit", [await at(), await page.evaluate(() => document.activeElement.closest(".offer-row")?.getAttribute("aria-label"))], ["Commit", "header: 1 file"]);
  // a.ts committed with git, outside Lokkit: Commit finds nothing left, and there's no dead button.
  const settle = () => page.evaluate(() => { window.lk.answers.commitOffer = () => { window.lk.set("o-00000000000a", { clean: ["a.ts"] }); return { ok: false, error: "That offer has nothing left to commit." }; }; window.lk.answers.reviewBuild = () => new Promise((resolve) => (window.lk.reviewDone = resolve)); });
  await settle();
  const reviews = await page.evaluate(() => window.lk.count("reviewBuild"));
  await page.keyboard.press("Enter");
  await wait();
  check("the last one: focus on the line that says so", await at(), "Everything is committed now. Merge again when you're ready.");
  check("committed elsewhere: no button, and done", [await refused.getByRole("button").count(), await refused.locator(".review-refused-line").last().textContent()], [0, "Everything is committed now. Merge again when you're ready."]);
  // L40: the review reloads by itself, once. Still refused, for the same file changed again: it's listed, and not called committed.
  const reload = (merge) => page.evaluate((merge) => window.lk.reviewDone({ ok: true, review: { ...window.lk.review.review, merge } }), merge);
  const asked = async () => (await page.evaluate(() => window.lk.count("reviewBuild"))) - reviews;
  const merge = page.getByRole("button", { name: "Merge…", exact: true });
  check("reloading", [await asked(), await merge.isDisabled()], [1, true]);
  await reload({ refused: "Merge refused.", files: ["a.ts"], uncommitted: true }); await wait();
  check("still refused: the file listed, no second reload, focus on the refusal's title", [await refused.locator(".review-files li").allTextContents(), await refused.getByText("Everything is committed now").count(), await asked(), await at()], [["a.ts"], 0, 1, "Merge refused. Nothing was changed."]);
  // Offered again and committed: the review allows the merge now. Focus on Merge…; nothing merged without a press.
  await set({ clean: undefined }); await settle(); await wait();
  await refused.getByRole("button", { name: "Commit" }).press("Enter"); await wait();
  await reload({ kind: "ff", regenerate: false, duplicateAdrs: [] }); await wait();
  check("allowed: the refusal gone, Merge… on and focused, nothing merged", [await refused.count(), await merge.isEnabled(), await at(), await asked(), await page.evaluate(() => window.lk.count("mergeBuild"))], [0, true, "Merge…", 2, 0]);
  // L42 (D13): Refresh changes, in "…", by keyboard: a press while it loads asks for nothing; focus on "…" however the
  // reload ends, and none merges.
  const MORE = "Details and actions";
  const modal = page.locator("dialog.worker-modal");
  const refresh = modal.locator(".worker-more").getByRole("button", { name: /^Refresh/ });
  const before = await asked(), after = [];
  for (const result of [{ merge: { refused: "Merge refused.", files: ["a.ts"], uncommitted: true } }, { error: "No git." }, { merge: { kind: "ff", regenerate: false, duplicateAdrs: [] } }]) {
    await page.evaluate(() => { window.lk.answers.reviewBuild = () => new Promise((resolve) => (window.lk.reviewDone = resolve)); });
    await modal.getByRole("button", { name: MORE }).focus(); await page.keyboard.press("Enter"); await wait(50);
    await refresh.focus();
    await page.keyboard.press("Enter"); await wait();
    const loading = [await refresh.getAttribute("aria-disabled"), (await at()).slice(0, 20)];
    await page.keyboard.press("Enter"); await wait();
    if (result.error) await page.evaluate((error) => window.lk.reviewDone({ ok: false, error }), result.error); else await reload(result.merge);
    await wait();
    after.push([...loading, (await at()).slice(0, 20), await merge.isEnabled(), await asked() - before]);
  }
  check("Refresh changes: refused, failed, allowed: focus on …, one request each", after, [["true", "Refreshing…", MORE, false, 1], ["true", "Refreshing…", MORE, false, 2], ["true", "Refreshing…", MORE, true, 3]]);
  await page.keyboard.press("Enter"); await wait();
  check("a second Return opens …, never merges", [await asked() - before, await modal.locator(".worker-more").evaluate((p) => p.matches(":popover-open")), await page.evaluate(() => window.lk.count("mergeBuild"))], [3, true, 0]);
  await page.keyboard.press("Escape"); await wait();
  check("Escape closes … first", [await modal.locator(".worker-more").evaluate((p) => p.matches(":popover-open")), await modal.isVisible(), await at()], [false, true, MORE]);
  // "…" keeps the focus, so its tooltip shows; Escape hides that first (Icon.tsx), then the window.
  for (let i = 0; i < 2 && await modal.isVisible(); i++) { await page.keyboard.press("Escape"); await wait(); }
  check("then the window", await modal.isVisible(), false);
  check("the card agrees", [await card.getByRole("button").count(), await card.locator(".offer-state").textContent(), await card.locator(".offer-taken-line").allTextContents()], [0, "Nothing left to commit", ["b.ts already went in with login's commit 1234567.", "a.ts has nothing left to commit."]]);

  // After a restart: the saved transcript draws the same one card and line.
  await page.evaluate((id) => window.lk.exit(id), HEADER);
  await wait();
  await page.evaluate(() => window.lk.menu({ type: "close-session" }));
  await wait(250);
  check("a saved transcript", [await page.locator(".past-bar").count(), await card.count(), await page.locator(".centre main:not([hidden]) .offer-again").count()], [1, 1, 1]);
  return out.join("\n");
}
