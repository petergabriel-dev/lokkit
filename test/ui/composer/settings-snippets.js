// Settings' Snippets (Settings.md): Save as Snippet… (selection, whole draft, the / action), the list and one
// snippet's form, the question before anything typed is lost, conflicts, deletes and the focus, in the whole window on
// fixtures (store.ts). Run by run.sh on ?app; returns one PASS or FAIL line per check. Its screenshots are shots-settings.js.
async page => {
  const out = [];
  const check = (name, got, want) => out.push(`${JSON.stringify(got) === JSON.stringify(want) ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(want) ? "" : ` want ${JSON.stringify(want)}`}`);
  const wait = (ms = 80) => page.waitForTimeout(ms);
  page.setDefaultTimeout(4000);
  const index = page.url().split("?")[0];
  const load = async (query = "empty") => { await page.goto("about:blank"); await page.goto(`${index}?app&${query}`); await wait(200); };
  const menu = async (command) => { await page.evaluate((command) => window.lk.menu(command), command); await wait(); };
  const toggle = (section) => menu({ type: "settings", ...(section ? { section } : {}) });
  const button = (name) => page.locator(".settings").getByRole("button", { name, exact: true });
  const press = async (label, ms = 30) => { await button(label).focus(); await page.keyboard.press("Enter"); await wait(ms); };
  const click = async (label) => { await button(label).click(); await wait(); };
  const open = () => page.locator(".settings").count();
  const field = page.locator('.start-conversation [contenteditable="true"]');
  const draft = () => field.evaluate((el) => el.textContent.replace(/\n$/, ""));
  const name = page.locator('.settings [name="snippetName"]'), text = page.locator('.settings [name="snippetText"]');
  /** What the section shows: the form's snippet, or "list". */
  const shown = async () => ((await page.locator(".settings-snippet").count()) ? page.locator(".settings-snippet").getAttribute("aria-label") : (await page.locator(".settings h1").textContent()) === "Snippets" ? "list" : page.locator(".settings h1").textContent());
  const rows = () => page.locator("[data-snippet]").evaluateAll((all) => all.map((r) => r.dataset.snippet));
  const row = async (name) => { await page.locator(`[data-snippet="${name}"]`).click(); await wait(); };
  const store = () => page.evaluate(() => [...window.store].map(([n, s]) => [n, s.text]));
  const alerts = () => page.locator(".settings [role=alert]").allTextContents();
  const asked = async () => ((await page.locator(".settings-actions [role=alert]").count()) ? page.locator(".settings-actions [role=alert]").textContent() : null);
  const off = (label) => button(label).getAttribute("aria-disabled");
  const at = () => page.evaluate(() => { const el = document.activeElement; return el.dataset.snippet ?? (el.name || el.getAttribute("aria-label") || el.textContent || el.tagName); });
  const bump = (name, text) => page.evaluate(([name, text]) => window.bump(name, text), [name, text]);

  // A throw is one FAIL line after the checks that ran, never the only line.
  try {
  // ── Save as Snippet… ──
  await load();
  await field.click(); await page.keyboard.type("Use this please");
  await page.keyboard.press("Shift+Alt+ArrowLeft"); await wait();
  await menu({ type: "save-snippet" });
  check("opens a new snippet on the selection only, on Name", [await shown(), await text.inputValue(), await name.inputValue(), await at()], ["New snippet", "please", "", "snippetName"]);
  check("Save waits for a name, unsaid", [await off("Save"), await alerts(), await name.getAttribute("aria-invalid")], ["true", [], null]);
  await page.keyboard.press("Escape"); await wait();
  check("nothing typed: Escape goes to the list", [await shown(), await rows()], ["list", []]);
  check("no snippets yet", await page.locator(".settings-empty").textContent(), "No snippets yet. Save one from a message with Save as Snippet…, or choose New snippet.");
  await page.keyboard.press("Escape"); await wait();
  check("then closes the page, the draft and the focus as they were", [await open(), await draft(), await field.evaluate((el) => el === document.activeElement)], [0, "Use this please", true]);
  await page.keyboard.press("End"); await wait();
  await menu({ type: "save-snippet" });
  check("with nothing selected, the whole draft", await text.inputValue(), "Use this please");
  await name.fill("From draft"); await page.keyboard.press("Enter"); await page.keyboard.press("Enter"); await wait();
  check("saved once, and still open", [await store(), await shown(), await off("Save"), await draft()], [[["From draft", "Use this please"]], "From draft", "true", "Use this please"]);
  await click("Close settings");
  check("saved: closing asks nothing", await open(), 0);
  await field.click(); await page.keyboard.press("End"); await page.keyboard.type(" /save"); await wait(150); await page.keyboard.press("Enter"); await wait(150);
  check("from the / list, without its own word", [await shown(), await text.inputValue()], ["New snippet", "Use this please "]);
  await page.keyboard.press("Escape"); await page.keyboard.press("Escape"); await wait();

  // ── The list ──
  await bump("standup", "Yesterday:\nToday:");
  await toggle("snippets");
  check("sorted, with how each starts", await page.locator("[data-snippet]").allInnerTexts().then((all) => all.map((t) => t.replace(/\n+/g, "|"))), ["From draft|,|Use this please", "standup|,|Yesterday: Today:"]);
  check("the folder", await page.locator(".settings-folder code").textContent(), "~/Library/Application Support/Lokkit/snippets");
  check("what wasn't loaded, and why", (await page.getByRole("region", { name: "Not loaded", exact: true }).locator("li").innerText()).split(/\n+/), ["notes.md~", "Its name has characters Lokkit doesn't use."]);
  await click("Show in Finder");
  check("Show in Finder", await page.evaluate(() => window.revealed), 1);

  // ── One snippet ──
  await row("standup");
  check("it opens on Name, Save off", [await shown(), await name.inputValue(), await text.inputValue(), await off("Save"), await at()], ["standup", "standup", "Yesterday:\nToday:", "true", "snippetName"]);
  await click("All snippets");
  check("back, on its row", [await shown(), await at()], ["list", "standup"]);
  await row("standup"); await name.fill("standup-2"); await click("Save");
  check("renamed", [await store(), await shown()], [[["From draft", "Use this please"], ["standup-2", "Yesterday:\nToday:"]], "standup-2"]);
  await name.fill("no/slash");
  check("a name Lokkit doesn't use says why", [await page.locator(".settings-snippet .error").textContent(), await name.getAttribute("aria-invalid"), await off("Save")], ["Use letters, numbers, spaces, dots, dashes and underscores, not starting with a dot.", "true", "true"]);
  await name.fill("standup-2");

  // ── Nothing typed is lost without asking ──
  const QUESTION = "Discard your changes to standup-2?";
  await text.fill("Edited");
  const ways = [
    ["All snippets", () => click("All snippets"), "All snippets"],
    ["Escape", async () => { await text.focus(); await page.keyboard.press("Escape"); await wait(); }, "snippetText"],
    ["another section", () => click("Agents"), "Agents"],
    ["its own section", () => click("Snippets"), "Snippets"],
    ["×", () => click("Close settings"), "Close settings"],
    ["the gear", async () => { await text.focus(); await toggle(); }, "snippetText"],
    ["a tab's click", async () => { await text.focus(); await menu({ type: "close-settings" }); }, "snippetText"],
    ["another command", async () => { await text.focus(); await menu({ type: "toggle-plans" }); }, "snippetText"],
    ["Save as Snippet…", async () => { await text.focus(); await menu({ type: "save-snippet" }); }, "snippetText"],
  ];
  for (const [way, leave, from] of ways) {
    await leave();
    const question = [await asked(), await at()];
    await click("Keep Editing");
    check(`${way} asks first; Keep Editing keeps the text and the focus`, [...question, await open(), await text.inputValue(), await at()], [QUESTION, "Keep Editing", 1, "Edited", from]);
  }
  await text.focus();
  const presses = [];
  for (let i = 0; i < 6; i++) { await page.keyboard.press("Escape"); await wait(); presses.push(`${await open()} ${(await asked()) ? "asked" : "editing"} ${await at()}`); }
  check("Escape again and again asks and keeps editing, never closes", presses, [0, 1, 2].flatMap(() => ["1 asked Keep Editing", "1 editing snippetText"]));
  await click("All snippets"); await click("Discard");
  check("Discard to the list, on its row, saving nothing", [await shown(), await at(), (await store()).at(-1)], ["list", "standup-2", ["standup-2", "Yesterday:\nToday:"]]);
  await row("standup-2"); await text.fill("Edited"); await click("Snippets"); await click("Discard");
  check("Discard from its own section's row: the list", await shown(), "list");
  await row("standup-2"); await text.fill("Edited"); await click("Agents"); await click("Discard");
  check("Discard to another section", await shown(), "Agents");
  await click("Snippets"); await row("standup-2"); await text.fill("Edited"); await toggle(); await click("Discard");
  check("Discard to the project", await open(), 0);
  await toggle("snippets"); await row("standup-2"); await text.fill("Edited"); await menu({ type: "save-snippet" }); await click("Discard");
  check("Discard to Save as Snippet…'s own", [await shown(), await text.inputValue()], ["New snippet", "Use this please "]);
  await click("All snippets");

  // ── A name in use, in any case ──
  await click("New snippet"); await name.fill("STANDUP-2"); await text.fill("dup"); await click("Save");
  check("a name in use, under Name", [await page.locator(".settings-snippet .error").textContent(), await name.getAttribute("aria-invalid")], ["A snippet named STANDUP-2 already exists.", "true"]);
  await click("All snippets"); await click("Discard");
  check("a discarded new one: the first row", await at(), "From draft");

  // ── Delete ──
  await row("From draft"); await page.evaluate(() => { window.confirmDelete = false; }); await click("Delete…");
  check("Cancel in Lokkit's dialog changes nothing", [await shown(), (await store()).length, await alerts()], ["From draft", 2, []]);
  await page.evaluate(() => { window.confirmDelete = true; }); await click("Delete…");
  check("deleted: the list, on its first row", [await shown(), await rows(), await at()], ["list", ["standup-2"], "standup-2"]);

  // ── Changed or deleted outside Lokkit ──
  const conflict = page.locator(".snippets-conflict p");
  await row("standup-2"); await text.fill("Mine"); await bump("standup-2", "Theirs"); await click("Save");
  check("changed outside: nothing overwritten, your text kept", [await conflict.textContent(), await text.inputValue(), await store()], ["standup-2 changed outside Lokkit since you opened it.", "Mine", [["standup-2", "Theirs"]]]);
  await click("Reload");
  check("Reload shows the file's text", [await text.inputValue(), await conflict.count()], ["Theirs", 0]);
  await text.fill("Mine again"); await bump("standup-2", "Theirs 2"); await click("Save"); await click("Save a Copy");
  check("Save a Copy keeps both", [await store(), await shown()], [[["standup-2", "Theirs 2"], ["standup-2 copy", "Mine again"]], "standup-2 copy"]);
  await text.fill("Orphan"); await page.evaluate(() => window.store.delete("standup-2 copy")); await click("Save");
  check("deleted outside: only Save a Copy", [await conflict.textContent(), await button("Reload").count()], ["standup-2 copy was deleted outside Lokkit.", 0]);
  await click("Save a Copy");
  check("your text as a copy", await store(), [["standup-2", "Theirs 2"], ["standup-2 copy copy", "Orphan"]]);
  await click("All snippets"); await page.evaluate(() => window.store.delete("standup-2 copy copy")); await row("standup-2 copy copy"); await wait(150);
  check("one gone since the list was read says why, and its row goes", [await alerts(), await rows()], [["standup-2 copy copy was deleted outside Lokkit."], ["standup-2"]]);

  // ── §28 L5: with the keyboard and each request held 150 ms, the focus stays on what was pressed, which does nothing twice ──
  const settle = () => wait(400);
  await page.evaluate(() => { window.store.clear(); window.bump("one", "1"); window.storeDelay = 150; });
  await press("New snippet"); await page.keyboard.type("two"); await text.fill("2"); await press("Save");
  check("saving: the focus, its state, and no disabled control", [await at(), await off("Saving…"), await text.evaluate((el) => el.readOnly), await page.locator(".settings :disabled").count()], ["Saving…", "true", true, 0]);
  await page.keyboard.press("Enter"); await button("All snippets").evaluate((el) => el.click()); await settle();
  check("a new one saved once: stays on Save", [await at(), await shown(), await store()], ["Save", "two", [["one", "1"], ["two", "2"]]]);
  await name.fill("three"); await page.keyboard.press("Enter"); await settle();
  check("renamed from the field: stays in it", [await at(), await shown()], ["snippetName", "three"]);
  await name.fill("one"); await press("Save"); await settle();
  check("refused: stays on Save", [await at(), await page.locator(".settings-snippet .error").textContent()], ["Save", "A snippet named one already exists."]);
  await name.fill("three"); await text.fill("mine"); await bump("three", "theirs"); await press("Save"); await settle();
  check("a conflict: stays on Save", [await at(), await conflict.count()], ["Save", 1]);
  await press("Reload"); await settle();
  check("reloaded: the Text field", [await at(), await text.inputValue()], ["snippetText", "theirs"]);
  await text.fill("mine"); await bump("three", "theirs 2"); await press("Save"); await settle(); await press("Save a Copy"); await settle();
  check("copied: the Text field", [await at(), await shown()], ["snippetText", "three copy"]);
  await text.fill("again"); await bump("three copy", "x"); await press("Save"); await settle();
  await page.evaluate(() => window.store.delete("three copy")); await press("Reload"); await settle();
  check("gone at Reload: Save a Copy", [await at(), await button("Reload").count()], ["Save a Copy", 0]);
  await page.keyboard.press("Enter"); await settle();
  await page.evaluate(() => { window.confirmDelete = false; }); await press("Delete…");
  const deleting = await at(); await settle();
  check("deleting, then canceled: the focus stays", [deleting, await at()], ["Delete…", "Delete…"]);
  } catch (error) {
    check(`the script ran to its end (${String(error).slice(0, 300)})`, "threw", "no error");
  }
  return out.join("\n");
}
