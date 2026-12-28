// Chat previews (Chat.md, "Chat previews (2026-12-27)"): every command, edit, read and code block is one closed row that
// opens in place, wraps instead of scrolling sideways, and copies in one click. On ?app&previews fixtures (app.tsx
// PREVIEWS), in the whole window at 900×600. Run by run.sh; returns one PASS or FAIL line per check.
async page => {
  const HEADER = "123e4567-e89b-42d3-a456-426614174000";
  const out = [];
  const check = (name, got, want) => out.push(`${JSON.stringify(got) === JSON.stringify(want) ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(want) ? "" : ` want ${JSON.stringify(want)}`}`);
  const wait = (ms = 100) => page.waitForTimeout(ms);
  const main = page.locator(".centre main:not([hidden])");
  const pane = main.locator(".chat-transcript");
  const rows = main.locator(".preview");
  // The tool rows in PREVIEWS' order: read, short, multi, long, cut, edit, files, new, failed, failededit, running.
  const ROW = { read: 0, short: 1, multi: 2, long: 3, cut: 4, edit: 5, files: 6, new: 7, failed: 8, failededit: 9, running: 10 };
  const tool = (id) => main.locator(".chat-tool > .preview:not(.chat-command-output)").nth(ROW[id]);
  const lineOf = (id) => tool(id).locator(".preview-line");
  const lines = (n, word = "line") => Array.from({ length: n }, (_, i) => `${word} ${i + 1}`).join("\n");

  await page.setViewportSize({ width: 900, height: 600 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await wait(250);
  await main.getByRole("button", { name: "Resume", exact: true }).click(); await wait(300);
  // The page's copy event, as copyText fills it: read back on window, after the document's own listener.
  await page.evaluate(() => window.addEventListener("copy", (e) => { window.copied = e.clipboardData.getData("text/plain"); }));
  const copy = async (button) => { await page.evaluate(() => { window.copied = null; }); await button.click(); await wait(60); return page.evaluate(() => window.copied); };

  // Every row starts closed, a failed one too (D1); one line of code has no toggle (D2).
  const toggles = main.locator(".preview-line[aria-expanded]");
  check("every row starts closed", [await toggles.count(), await main.locator('.preview-line[aria-expanded="true"]').count()], [13, 0]);
  check("one line of code is shown whole, with no toggle", await main.locator("div.preview-line .preview-text-whole").allTextContents(), ["npm test -- alerts"]);

  // Enter and Space toggle the line and its aria-expanded; focus stays on it.
  await lineOf("read").focus();
  await page.keyboard.press("Enter"); await wait();
  const afterEnter = await lineOf("read").getAttribute("aria-expanded");
  await page.keyboard.press(" "); await wait();
  check("Enter opens, Space closes, focus stays", [afterEnter, await lineOf("read").getAttribute("aria-expanded"), await page.evaluate(() => document.activeElement.className)], ["true", "false", "preview-line"]);

  // Copy runs the copy listener with the Copy table's text, names itself "Copied", and the row's status says it once.
  const head = (id) => tool(id).locator(".preview-head .button");
  check("Copy command takes the whole command", await copy(head("multi")), "cd src &&\nnpm test");
  check("it names itself Copied, said once", [await head("multi").getAttribute("aria-label"), await main.locator('[role="status"]', { hasText: "Copied" }).count()], ["Copied", 1]);
  check("Copy new code: unchanged and added lines, no signs", await copy(head("edit")),
    'export function nextAlert(id: string): Date {\n  const tide = tideOn(id, day);\n  const offset = zoneOffset(zone, tide.at);\n  return new Date(tide.at - offset);\nexport async function rescheduleAll() {\n  log("Moved");');
  check("Copy text takes a read", (await copy(head("read"))).startsWith("export function nextAlert() {\n\t\tconst offset"), true);
  check("Copy code takes the code", await copy(main.locator(".chat-prose .preview").nth(1).locator(".preview-head .button")), lines(17));
  await lineOf("short").click(); await wait();
  check("Copy output takes the output", await copy(tool("short").locator(".preview-label .button")), "a.ts\nb.ts");
  await lineOf("short").click();
  check("Copy new code for each file of a two-file edit", await copy(head("files")), "const a = 2;\n\nnew");
  check("a cut command has no Copy anywhere", await tool("cut").locator(".button").count(), 0);
  await wait(1700);
  check("each named per the Copy table", await main.locator(".preview-head .button").evaluateAll((all) => [...new Set(all.map((b) => b.getAttribute("aria-label")))].sort()),
    ["Copy code", "Copy command", "Copy new code", "Copy text"]);

  check("a two-file edit: each file has its path and its own Copy", await (async () => { await lineOf("files").click(); await wait(); const got = [await tool("files").locator(".preview-label > span:first-child").allTextContents(), await tool("files").locator(".preview-label .button").count()]; await lineOf("files").click(); return got; })(), [["src/a.ts", "src/b.ts"], 2]);
  // Open everything: at 900×600 nothing is wider than its pane.
  for (let i = 0; i < await toggles.count(); i++) if (await toggles.nth(i).getAttribute("aria-expanded") === "false") { await toggles.nth(i).click(); await wait(30); }
  await main.locator(".chat-tool-line[aria-expanded]").click(); await wait();
  const widths = await page.evaluate(() => {
    const main = document.querySelector(".centre main:not([hidden])");
    const all = [main.querySelector(".chat-transcript"), ...main.querySelectorAll(".preview, .preview-l, .diff-l")];
    return all.filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.className);
  });
  check("at 900×600 nothing is wider than its pane", widths, []);

  // A wrapped, tab-indented line continues at (indent + 2) ch: two tabs are 4, so 6ch in.
  const hang = await page.evaluate(() => {
    const code = [...document.querySelectorAll('.centre main:not([hidden]) .preview-l code[data-in="4"]')][0];
    const probe = document.createElement("span"); probe.textContent = "0".repeat(10); code.append(probe);
    const ch = probe.getBoundingClientRect().width / 10; probe.remove();
    const range = document.createRange(); range.selectNodeContents(code);
    const rects = [...range.getClientRects()];
    const left = code.getBoundingClientRect().left;
    return [rects.length > 1, Math.round((rects.at(-1).left - left) / ch)];
  });
  check("a wrapped, tab-indented line continues at indent + 2ch", hang, [true, 6]);

  // The failed output shows its last 14 lines, with "Show all 30 lines" in the Output heading (D5).
  const failed = tool("failed");
  check("a failed output: the last 14 lines, Show all in the Output heading",
    [await failed.locator(".preview-l").first().textContent(), await failed.locator(".preview-l").count(), await failed.locator(".preview-label .preview-more").textContent()], ["out 17", 14, "Show all 30 lines"]);
  // A failed edit: the error first, then the edit it tried, and no counts (D13).
  const failedEdit = tool("failededit");
  check("a failed edit: no counts, the error first", [await failedEdit.locator(".preview-plus, .preview-minus").count(), await failedEdit.locator(".preview-block").first().textContent()], [0, "old_string not found in src/c.ts"]);
  check("a running command: running, and No output yet.", [await tool("running").locator(".preview-meta").textContent(), await tool("running").locator(".preview-l").textContent()], ["running", "No output yet."]);

  // The open top line stays at the pane's top while its row scrolls past, and is opaque (D7).
  const script = main.locator(".chat-prose .preview").nth(2);
  await script.locator(".preview-more").click(); await wait();
  await pane.evaluate((el, at) => { el.scrollTop += at; }, await script.evaluate((el) => el.getBoundingClientRect().top - el.closest(".chat-transcript").getBoundingClientRect().top + 120));
  await wait();
  const sticky = await script.evaluate((el) => {
    const head = el.querySelector(".preview-head"), box = head.getBoundingClientRect(), top = el.closest(".chat-transcript").getBoundingClientRect().top;
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return [Math.round(box.top - top), head.contains(hit), getComputedStyle(head).backgroundColor];
  });
  check("the open top line stays at the top, and nothing shows through", [sticky[0], sticky[1], /rgba\(.*, 0\)|transparent/.test(sticky[2])], [0, true, false]);

  // Streaming code stays open while its count grows (R4).
  await page.evaluate((h) => window.lk.emit(h, { type: "delta", id: "stream", text: "Here:\n\n```\nalpha\nbeta\n" }), HEADER); await wait();
  const stream = main.locator(".chat-prose").last().locator(".preview");
  await stream.locator(".preview-line").click(); await wait();
  for (const more of ["gamma\n", "delta\nepsilon\n"]) { await page.evaluate(([h, t]) => window.lk.emit(h, { type: "delta", id: "stream", text: t }), [HEADER, more]); await wait(60); }
  check("streaming code stays open as it grows", [await stream.locator(".preview-line").getAttribute("aria-expanded"), await stream.locator(".preview-meta").textContent()], ["true", "5 lines"]);
  await page.evaluate((h) => window.lk.emit(h, { type: "text", id: "stream", text: "Here:\n\n```\nalpha\nbeta\ngamma\ndelta\nepsilon\nzeta\n```" }), HEADER); await wait();
  check("and when the whole text replaces the deltas", [await stream.locator(".preview-line").getAttribute("aria-expanded"), await stream.locator(".preview-meta").textContent()], ["true", "6 lines"]);

  // Reduce Motion: the chevron turns without a transition. Reduce transparency: the top line is solid.
  const chevron = () => main.locator(".preview-chevron").first().evaluate((el) => getComputedStyle(el).transitionDuration);
  const before = await chevron();
  await page.emulateMedia({ reducedMotion: "reduce" }); await wait();
  check("Reduce Motion: no transition on the chevron", [before, await chevron()], ["0.15s", "0s"]);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "reduce" }] }); await wait();
  const solid = await main.locator('.preview[data-open="true"] > .preview-head').first().evaluate((el) => [getComputedStyle(el).backgroundImage, getComputedStyle(el).backgroundColor]);
  await cdp.send("Emulation.setEmulatedMedia", { features: [] });
  check("Reduce transparency: the top line is solid", [solid[0], /, 0\)|transparent/.test(solid[1])], ["none", false]);

  // D14: a plan's code starts open, still wraps and has Copy.
  await main.getByRole("group", { name: /^Planner: Plan the header/ }).getByRole("button", { name: "Open" }).click(); await wait(400);
  const planCode = page.locator("dialog.worker-modal .plan-card .preview");
  check("a plan's code starts open, with Copy", [await planCode.locator(".preview-line").getAttribute("aria-expanded"), await planCode.locator(".preview-head .button").getAttribute("aria-label"), await planCode.locator(".preview-more").textContent()], ["true", "Copy code", "Show all 21 lines"]);
  return out.join("\n");
}
