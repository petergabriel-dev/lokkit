// The open screen (OpenProject.md, "First run and Recents"): focus, keys, opening, the alert, the drop and the motion, in
// the whole window on fixtures. Run by run.sh; returns one PASS or FAIL line per check.
async page => {
  const out = [];
  const check = (name, got, want) => out.push(`${JSON.stringify(got) === JSON.stringify(want) ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(want) ? "" : ` want ${JSON.stringify(want)}`}`);
  const wait = (ms = 100) => page.waitForTimeout(ms);
  const index = page.url().split("?")[0];
  const load = async (kind) => { await page.goto("about:blank"); await page.goto(`${index}?app&open=${kind}`); await wait(200); };
  // First run comes after Welcome and agents (setup.js); its cards slide in, and then they're at rest.
  const firstRun = async () => { await load("none"); await page.locator(".setup-foot button").click(); await wait(700); };
  const answer = (name, value) => page.evaluate(([name, value]) => { window.lk.answers[name] = value; }, [name, value]);
  const count = (name) => page.evaluate((name) => window.lk.count(name), name);
  const row = (name) => page.locator(".recent-list button").filter({ hasText: name });
  // The focused row, the previewed project and the marked row: always the same one.
  const at = () => page.evaluate(() => [document.activeElement.querySelector?.(".thread-label")?.textContent ?? document.activeElement.tagName, document.querySelector(".recent h2")?.textContent, document.querySelector('.recent-list [aria-current="true"] .thread-label')?.textContent]);
  const opened = () => page.locator(".app").count();
  const same = (name) => [name, name, name];

  check("the last project's row is focused and previewed", await at(), same("storefront"));
  const keys = [];
  for (const key of ["ArrowDown", "End", "ArrowDown", "ArrowUp", "Home", "ArrowUp"]) { await page.keyboard.press(key); keys.push(await at()); }
  check("Down, End, Down, Up, Home, Up", keys, ["field-notes", "pi-extensions", "pi-extensions", "field-notes", "lokkit", "lokkit"].map(same));
  await page.keyboard.press("Tab");
  check("the list is one Tab stop", await page.evaluate(() => document.activeElement.textContent.includes("Fix the header")), true);
  await page.keyboard.press("Shift+Tab");
  check("and back to the selected row", await at(), same("lokkit"));
  await page.keyboard.press("ArrowDown"); await page.keyboard.press("Space"); await wait();
  check("Space only selects", [await at(), await count("openRecent")], [same("storefront"), 0]);
  await page.keyboard.press("Enter"); await wait(200);
  check("Return opens the row's project, by its key", [await opened(), await page.evaluate(() => window.lk.calls.filter((c) => c.name === "openRecent").map((c) => c.args))], [1, [["1".padStart(32, "0")]]]);
  check("on its newest conversation", await page.locator('.threads [aria-current="true"] .thread-label').textContent(), "Fix the header");
  // Invariant 1: only the user's own message or Resume starts an agent.
  const started = () => page.evaluate(() => window.lk.calls.map((c) => c.name).filter((name) => ["startSession", "startParts", "resumeThread", "send", "sendParts"].includes(name)));
  check("opening a project starts no agent and sends nothing", await started(), []);

  await load("saved");
  await row("field-notes").click(); await wait();
  check("a click selects, and opens nothing", [await at(), await count("openRecent"), await page.getByText("No conversations yet.").count()], [same("field-notes"), 0, 1]);
  await row("lokkit").dblclick(); await wait(200);
  check("a double-click opens, once", [await opened(), await count("openRecent")], [1, 1]);

  await load("saved");
  await page.locator(".recent-conversations button").filter({ hasText: "Fix the login" }).click(); await wait(200);
  check("a conversation opens the project on that one", [await opened(), await page.locator('.threads [aria-current="true"] .thread-label').textContent()], [1, "Fix the login"]);
  await load("saved");
  await page.locator(".recent-conversations button").filter({ hasText: "One that is gone" }).click(); await wait(200);
  check("on the newest when it's gone", await page.locator('.threads [aria-current="true"] .thread-label').textContent(), "Fix the header");

  // Canceled at the folder dialog: the button says so while it's open, and keeps the focus.
  await load("saved");
  const picker = page.locator(".open-foot button");
  await page.evaluate(() => { window.lk.delay = 300; });
  await picker.click(); await wait();
  const state = () => page.evaluate(() => [document.activeElement.textContent.trim(), document.activeElement.getAttribute("aria-disabled"), document.querySelectorAll('.open-project button:not([aria-disabled="true"])').length]);
  check("while the dialog is open", await state(), ["Opening…", "true", 0]);
  await wait(400);
  // Four projects, three conversations, Open and Open Project….
  check("canceled: the focus is still there", await state(), ["Open Project… ⌘O", "false", 9]);

  // A refusal, from a row: its alert, the list read again, the focus and the selection kept; the next attempt clears it.
  await load("saved");
  await answer("openRecent", { status: "error", error: "Lokkit can't open “storefront”: It isn't a folder.", refused: { name: "storefront", reason: "It isn't a folder." } });
  await page.keyboard.press("Enter"); await wait(200);
  check("a refusal", [await page.getByRole("alert").locator("p").allTextContents(), await at(), await count("recentProjects")], [["Lokkit can't open “storefront”", "It isn't a folder."], same("storefront"), 2]);
  await picker.click(); await wait(200);
  check("cleared by the next attempt", await page.getByRole("alert").count(), 0);
  await page.evaluate(() => window.lk.menu({ type: "attach" })); await wait();
  check("a message that isn't a refusal has no title", await page.getByRole("alert").locator("p").allTextContents(), ["Open a project first, then attach files."]);
  await page.evaluate(() => window.lk.menu({ type: "save-snippet" })); await wait();
  const told = [await page.getByRole("alert").locator("p").allTextContents(), await page.locator(".settings").count()];
  await answer("openProject", { status: "opened", project: { path: "/project", name: "project" } });
  await page.evaluate(() => window.lk.menu({ type: "open-project" })); await wait(200);
  check("Save as Snippet… with no project says so, and nothing opens once a project does", [...told, await opened(), await page.locator(".settings, dialog[open]").count()], [["Open a project first, then save a snippet."], 0, 1, 0]);

  // A missing folder.
  await load("missing");
  await page.keyboard.press("Enter"); await row("storefront").dblclick(); await wait();
  check("Return and a double-click do nothing on a missing row", [await count("openRecent"), await count("locateProject"), await opened()], [0, 0, 0]);
  await answer("locateProject", { status: "canceled" });
  const locate = page.getByRole("button", { name: "Locate the folder of storefront" });
  await locate.click(); await wait(150);
  check("Locate, canceled: the focus stays on it", [await count("locateProject"), await locate.evaluate((el) => el === document.activeElement), await page.getByRole("alert").count()], [1, true, 0]);
  await locate.click(); await wait(200);
  check("Locate, done: the project opens", await opened(), 1);

  // The smallest page (the 900×600 window under the strip), six long names, an alert.
  await page.setViewportSize({ width: 900, height: 560 });
  await load("long");
  const fits = () => page.evaluate(() => {
    const card = document.querySelector(".open-project"), box = card.getBoundingClientRect(), bad = [];
    for (const el of card.querySelectorAll("h1, h2, h3, p, button, .recent-ready, .recent-when")) {
      const r = el.getBoundingClientRect();
      if (r.left < box.left || r.right > box.right || r.top < box.top || r.bottom > box.bottom) bad.push(`outside: ${el.textContent.slice(0, 20)}`);
    }
    for (const el of card.querySelectorAll(".recent-ready, .recent-when, .hint")) if (el.scrollWidth > el.clientWidth && getComputedStyle(el).display !== "inline") bad.push(`cut: ${el.textContent}`);
    for (const el of card.querySelectorAll("[title]")) if (el.title === "") bad.push("no full text");
    return [bad, box.top >= 0 && box.bottom <= innerHeight, card.scrollHeight <= card.clientHeight, card.scrollWidth <= card.clientWidth, document.querySelectorAll(".recent-list button").length];
  });
  check("900×560, six long names", await fits(), [[], true, true, true, 6]);
  await answer("openRecent", { status: "error", error: "x", refused: { name: "scratch", reason: "It's in a temporary folder (/private/tmp). Choose a folder somewhere else." } });
  await page.keyboard.press("Enter"); await wait(200);
  // Under the strip the alert makes it taller than the page, so the card scrolls inside (OpenProject.md, "Height"): by part of its own bottom padding, with every row and button in view.
  check("with an alert too, it scrolls inside", await fits(), [[], true, false, true, 6]);
  check("and hides no more than its padding", await page.locator(".open-project").evaluate((el) => el.scrollHeight - el.clientHeight < parseFloat(getComputedStyle(el).paddingBottom)), true);

  // First run.
  await firstRun();
  const cards = () => page.evaluate(() => [...document.querySelectorAll(".folder-card")].map((el) => getComputedStyle(el).transform));
  const rest = await cards();
  check("First run: its title focused, the plan at rest", [await page.evaluate(() => document.activeElement.tagName), rest[2]], ["H1", "none"]);
  await page.keyboard.press("Tab"); await wait(300);
  const lifted = await cards();
  check("keyboard focus lifts every card", lifted.map((t, i) => t !== rest[i]), [true, true, true]);
  await page.evaluate(() => document.activeElement.blur()); await wait(300);
  check("and they come back down", await cards(), rest);
  await page.locator(".first-run > button").hover(); await wait(300);
  check("the pointer lifts them", await cards(), lifted);
  await page.mouse.move(5, 5); await wait(300);
  // A drag across every part of the picture, as the browser reports it: enter the next, then leave the last.
  const drag = (files, end) => page.evaluate(([files, end]) => {
    const zone = document.querySelector(".first-run"), data = new DataTransfer(), drops = [];
    for (const name of files) data.items.add(new File([], name));
    const send = (el, type, relatedTarget = null) => el.dispatchEvent(new DragEvent(type, { dataTransfer: data, relatedTarget, bubbles: true, cancelable: true }));
    return new Promise((resolve) => {
      const parts = [zone, ...zone.querySelectorAll(".folder, .folder *, h1, p, button"), zone];
      let last = null, i = 0;
      const step = () => {
        if (i > 1 && !zone.hasAttribute("data-lifted")) drops.push(i);
        if (i === parts.length) {
          if (end === "drop") send(zone, "drop"); else send(last, "dragleave");
          return setTimeout(() => resolve([drops, zone.isConnected && zone.hasAttribute("data-lifted")]), 200);
        }
        const next = parts[i++];
        send(next, "dragenter", last);
        if (last) send(last, "dragleave", next);
        send(next, "dragover");
        last = next;
        requestAnimationFrame(step);
      };
      step();
    });
  }, [files, end]);
  check("a drag across the picture never drops the lift, and leaving the window does", await drag(["app"], "leave"), [[], false]);
  await drag(["one", "two"], "drop");
  check("two folders", [await page.getByRole("alert").textContent(), await count("openDropped")], ["Drop one folder at a time.", 0]);
  await answer("openDropped", { status: "error", error: "Lokkit can't open “notes.txt”: It isn't a folder.", refused: { name: "notes.txt", reason: "It isn't a folder." } });
  await drag(["notes.txt"], "drop");
  check("a file", await page.getByRole("alert").locator("p").allTextContents(), ["Lokkit can't open “notes.txt”", "It isn't a folder."]);
  await drag(["app"], "drop");
  check("one folder opens", [await opened(), await count("openDropped")], [1, 2]);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await firstRun();
  const still = await cards();
  await page.locator(".first-run > button").hover(); await wait();
  const hovered = await cards();
  await page.keyboard.press("Tab"); await wait();
  check("Reduce Motion: nothing moves", [hovered, await cards(), await page.evaluate(() => getComputedStyle(document.querySelector(".folder-card")).transitionDuration)], [still, still, "0s"]);
  await page.emulateMedia({ reducedMotion: null });
  return out.join("\n");
}
