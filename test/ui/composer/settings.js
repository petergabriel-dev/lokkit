// Settings (Settings.md): opening, closing and the focus, over a project and over the open screen, and its sections, in the
// whole window on fixtures. Run by run.sh; returns one PASS or FAIL line per check.
// Its screenshots are shots-settings.js.
async page => {
  const out = [];
  const check = (name, got, want) => out.push(`${JSON.stringify(got) === JSON.stringify(want) ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(want) ? "" : ` want ${JSON.stringify(want)}`}`);
  const wait = (ms = 100) => page.waitForTimeout(ms);
  page.setDefaultTimeout(5000);
  const cdp = await page.context().newCDPSession(page);
  const media = (scheme, solid) => cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-transparency", value: solid ? "reduce" : "no-preference" }, { name: "prefers-reduced-motion", value: "no-preference" }] });
  await media("dark");
  const index = page.url().split("?")[0];
  const load = async (query = "") => { await page.goto("about:blank"); await page.goto(`${index}?app&${query}`); await wait(200); };
  const count = (name) => page.evaluate((name) => window.lk.count(name), name);
  const starts = async () => (await count("startSession")) + (await count("startParts"));
  const menu = async (command) => { await page.evaluate((command) => window.lk.menu(command), command); await wait(); };
  const toggle = (section) => menu({ type: "settings", ...(section ? { section } : {}) });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const press = async (name, ms) => { await button(name).focus(); await page.keyboard.press("Enter"); await wait(ms); };
  const focus = () => page.evaluate(() => { const el = document.activeElement; return el.getAttribute("aria-label") ?? (el === document.body ? "BODY" : el.textContent.trim()); });
  const open = () => page.locator(".settings").count();
  const appShown = () => page.evaluate(() => { const app = document.querySelector(".app"); return app && getComputedStyle(app).display !== "none"; });
  const reported = () => page.evaluate(() => window.lk.calls.filter((c) => c.name === "reportTab").at(-1)?.args[0].settings);
  const field = page.locator('.start-conversation [contenteditable="true"]');
  const typed = () => field.evaluate((el) => el.textContent.replace(/\n$/, ""));
  const title = () => page.locator(".settings h1").textContent();

  // A throw is one FAIL line after the checks that ran, never the only line.
  try {
  // ── Opening and closing ──
  await load("empty");
  await field.click(); await page.keyboard.type("Fix the header"); await page.keyboard.press("ArrowLeft"); await page.keyboard.press("ArrowLeft");
  await toggle();
  check("opens over the project, on its section's row", [await open(), await appShown(), await focus(), await title(), await reported()], [1, false, "General", "General", true]);
  check("fills the page", await page.locator(".settings").evaluate((el) => { const r = el.getBoundingClientRect(); return [r.x, r.y, r.width === innerWidth, r.height === innerHeight]; }), [0, 0, true, true]);
  await toggle();
  check("the gear again closes it, and the draft has the focus", [await open(), await appShown(), await typed(), await field.evaluate((el) => el === document.activeElement), await reported()], [0, true, "Fix the header", true, false]);
  await page.keyboard.type("X");
  check("with its caret where it was", await typed(), "Fix the headXer");
  await toggle(); await page.keyboard.press("Escape"); await wait();
  check("Escape closes it", [await open(), await field.evaluate((el) => el === document.activeElement)], [0, true]);
  await toggle(); await press("Close settings");
  check("× closes it", [await open(), await field.evaluate((el) => el === document.activeElement)], [0, true]);
  await toggle(); await menu({ type: "close-settings" });
  check("a tab's click closes it", await open(), 0);
  await menu({ type: "close-settings" });
  check("and never opens it", await open(), 0);
  await toggle("agents"); await toggle("agents");
  check("a command that names a section never closes it", await open(), 1);
  await menu({ type: "close-session" });
  check("⌘W does nothing", [await open(), await typed()], [1, "Fix the headXer"]);
  await menu({ type: "toggle-plans" });
  check("another command shows the project first", [await open(), await appShown(), await page.locator(".app[data-plans], .pane[data-overlay]").count()], [0, true, 1]);
  await page.evaluate(() => document.body.appendChild(document.createElement("dialog")).showModal());
  await toggle();
  check("Settings stays closed under a dialog", await open(), 0);

  // ── The / list ──
  for (const [label, section] of [["Defaults…", "Defaults"], ["Build Setup Command…", "Builds"], ["Connections…", "Connections"]]) {
    await load("empty"); await field.click(); await page.keyboard.type(`Fix /${label.slice(0, 5).toLowerCase()}`); await wait(150);
    await page.locator(".mention-option", { hasText: label }).click(); await wait(150);
    const at = await title();
    await page.keyboard.press("Escape"); await wait();
    check(`${label} opens its section, and the message stays`, [at, await open(), await typed()], [section, 0, "Fix "]);
  }
  await toggle("agents");

  // ── A worker window, a running conversation ──
  await load("window");
  const log = page.locator(".centre main:not([hidden]) .chat-transcript").first();
  await page.locator(".centre").getByRole("button", { name: "Open", exact: true }).first().click(); await wait(300);
  const windowOpen = () => page.locator("dialog.worker-modal[open]").count();
  check("a worker window is open", await windowOpen(), 1);
  await toggle();
  check("it closes first", [await windowOpen(), await open(), await count("close")], [0, 1, 0]);
  await page.keyboard.press("Escape"); await wait();
  check("and stays closed after", await windowOpen(), 0);
  const where = () => log.evaluate((el) => [el.scrollTop, el.scrollHeight > el.clientHeight]);
  await log.evaluate((el) => { el.scrollTop = 40; }); await wait();
  await toggle(); await page.keyboard.press("Escape"); await wait();
  check("the conversation is scrolled to where it was", await where(), [40, true]);

  // ── Over the open screen ──
  await load("open=saved");
  await toggle();
  check("over Open a project", [await open(), await page.locator(".open-project").isVisible(), await focus()], [1, false, "Agents"]);
  await page.keyboard.press("Escape"); await wait();
  check("which comes back", [await open(), await page.locator(".open-project").isVisible()], [0, true]);

  // ── General ──
  const group = (name) => page.getByRole("radiogroup", { name, exact: true });
  const picked = (name) => group(name).locator('[aria-checked="true"]').evaluate((el) => `${el.textContent}${el.hasAttribute("data-on") ? " (filled)" : ""}`);
  const alert = () => page.locator(".settings [role=alert]").allTextContents();
  const app = () => page.evaluate(() => window.lk.app);
  const answerSet = (value) => page.evaluate((value) => { window.lk.answers.setSetting = value; }, value);
  await load(); await toggle("general"); await wait();
  check("General: the start values", [await title(), await picked("Appearance"), await picked("Keep the Mac awake"), await alert()], ["General", "Match the Mac", "Off", []]);
  await group("Appearance").locator('[tabindex="0"]').focus(); await page.keyboard.press("ArrowRight"); await wait(150); await page.keyboard.press("ArrowRight"); await wait(150);
  check("the arrows pick, and each save is one setting", [await picked("Appearance"), await focus(), await page.evaluate(() => window.lk.calls.filter((c) => c.name === "setSetting").map((c) => c.args))], ["Dark", "Dark", [[{ name: "appearance", value: "light" }], [{ name: "appearance", value: "dark" }]]]);
  await group("Keep the Mac awake").getByRole("radio", { name: "On", exact: true }).click(); await wait(150);
  check("Keep the Mac awake goes on, and the other stays", [await picked("Keep the Mac awake"), await app()], ["On (filled)", { appearance: "dark", keepAwake: true, quiet: [] }]);
  await answerSet({ ok: false, error: "Lokkit couldn't save that. Nothing changed." });
  await group("Appearance").getByRole("radio", { name: "Light", exact: true }).click(); await wait(150);
  check("a failed save says so, and nothing changes", [await picked("Appearance"), await alert(), (await app()).appearance], ["Dark", ["Lokkit couldn't save that. Nothing changed."], "dark"]);
  await group("Appearance").getByRole("radio", { name: "Light", exact: true }).click(); await wait(150);
  check("the next save clears it", [await picked("Appearance"), await alert()], ["Light", []]);
  await page.evaluate(() => window.lk.tell({ appearance: "system", keepAwake: false, quiet: [] })); await wait();
  check("a change in another tab shows at once", [await picked("Appearance"), await picked("Keep the Mac awake")], ["Match the Mac", "Off"]);
  await page.evaluate(() => window.lk.tell({ appearance: "system", keepAwake: false, quiet: [], error: "Lokkit couldn't read your settings, so it's using the start values. Your next change replaces the file." })); await wait();
  check("a file that couldn't be read says so", await alert(), ["Lokkit couldn't read your settings, so it's using the start values. Your next change replaces the file."]);

  // ── Notifications ──
  const EVENTS = ["An agent needs you", "A Build is ready to review", "A plan is ready", "A merge you ordered is done"];
  const switches = () => Promise.all(EVENTS.map(picked));
  await load(); await toggle("notifications"); await wait();
  check("Notifications: all on", [await title(), await switches(), await alert()], ["Notifications", ["On (filled)", "On (filled)", "On (filled)", "On (filled)"], []]);
  await group(EVENTS[2]).locator('[tabindex="0"]').focus(); await page.keyboard.press("ArrowLeft"); await wait(150);
  check("the arrows switch one off", [await switches(), await focus(), (await app()).quiet], [["On (filled)", "On (filled)", "Off", "On (filled)"], "Off", ["plan"]]);
  await page.evaluate(() => { window.lk.delay = 200; });
  for (const name of [EVENTS[0], EVENTS[3]]) await group(name).getByRole("radio", { name: "Off", exact: true }).click();
  await wait(600); await page.evaluate(() => { window.lk.delay = 30; });
  check("two switched before the first saved: both are kept", [await switches(), (await app()).quiet], [["Off", "On (filled)", "Off", "Off"], ["plan", "needs", "merged"]]);
  await answerSet({ ok: false, error: "Lokkit couldn't save that. Nothing changed." });
  await group(EVENTS[0]).getByRole("radio", { name: "On", exact: true }).click(); await wait(150);
  check("a failed save says so, and it stays off", [await picked(EVENTS[0]), await alert()], ["Off", ["Lokkit couldn't save that. Nothing changed."]]);
  await press("Open macOS settings for notifications", 150);
  check("the link goes by its name, and clears the error", [await page.evaluate(() => window.lk.calls.filter((c) => c.name === "openLink").map((c) => c.args)), await alert()], [[["notifications"]], []]);
  await page.evaluate(() => { window.lk.answers.openLink = { ok: false, error: "Your Mac couldn't open that." }; });
  await press("Open macOS settings for notifications", 150);
  check("one that didn't open says so", await alert(), ["Your Mac couldn't open that."]);

  // ── Agents ──
  await load("signedout=codex");
  await toggle("agents");
  check("the agents", await page.locator("[data-agent]").evaluateAll((rows) => rows.map((r) => r.innerText.replace(/\n+/g, "|"))), ["Claude Code|2.1.346|Signed in", "Codex|Not signed in|Sign in…"]);
  await page.evaluate(() => { window.lk.delay = 200; }); await press("Check again", 60);
  check("Check again checks both, and says so", [await count("authStatus"), await focus(), await button("Checking…").getAttribute("aria-busy")], [4, "Checking…", "true"]);
  await wait(400); await page.evaluate(() => { window.lk.delay = 30; });
  check("then it can again", await focus(), "Check again");
  await press("Sign in: Codex");
  check("signing in", [await page.locator('[data-agent="codex"] .setup-line').textContent(), await focus()], ["Finish in your browser", "Cancel: Codex"]);
  await page.evaluate(() => window.lk.signed("codex")); await wait();
  check("signed in: the focus goes to Check again", [(await page.locator('[data-agent="codex"]').innerText()).split(/\n+/), await focus()], [["Codex", "Found on this Mac", "Signed in"], "Check again"]);

  // A Send that found its agent signed out is sent again after that sign-in, but never after one made here.
  await load("empty");
  await page.evaluate(() => { window.lk.answers.startSession = { ok: false, error: "Not signed in.", signedOut: true }; });
  await field.click(); await page.keyboard.type("Fix the header"); await press("Send", 200);
  const refused = await starts();
  await toggle("agents"); await press("Sign in: Claude Code"); await page.evaluate(() => window.lk.signed("claude")); await wait(200);
  await page.keyboard.press("Escape"); await wait();
  check("a sign-in here never sends the kept draft", [refused, await starts(), await typed()], [1, 1, "Fix the header"]);

  // ── Defaults ──
  const KEY = "1".padStart(32, "0"), OTHER = "2".padStart(32, "0");
  const saved = (key = KEY) => page.evaluate((key) => window.lk.settings[key], key);
  const answer = (name, value) => page.evaluate(([name, value]) => { window.lk.answers[name] = value; }, [name, value]);
  const part = (name) => page.getByRole("group", { name, exact: true });
  const values = (name) => part(name).locator("select").evaluateAll((all) => all.map((s) => `${s.selectedOptions[0].textContent}${s.disabled ? " (off)" : ""}`));
  const alerts = () => page.locator(".settings [role=alert]").allTextContents();
  await load(); await toggle("defaults"); await wait();
  check("Defaults: the tab's own project, and its values", [await title(), await page.getByRole("combobox", { name: "Project", exact: true }).evaluate((s) => s.selectedOptions[0].textContent), await values("Conversations"), await values("Planners")],
    ["Defaults", "storefront", ["Claude Code", "Opus", "high"], ["Not set", "Default model (off)", "Default effort (off)"]]);
  await part("Planners").getByRole("combobox", { name: "Agent", exact: true }).selectOption("codex"); await wait(150);
  check("a pick saves at once, and changes only its row", [await values("Planners"), (await saved()).defaults], [["Codex", "Default model", "Default effort (off)"], { home: { cli: "claude", model: "opus", effort: "high" }, planner: { cli: "codex" } }]);
  await part("Conversations").getByRole("combobox", { name: "Agent", exact: true }).selectOption("codex"); await wait(150);
  check("another agent sets the other two back", [await values("Conversations"), (await saved()).defaults.home], [["Codex", "Default model", "Default effort (off)"], { cli: "codex" }]);
  await page.evaluate(() => { window.lk.delay = 150; });
  await part("Planners").getByRole("combobox", { name: "Model", exact: true }).selectOption("gpt");
  await part("Conversations").getByRole("combobox", { name: "Agent", exact: true }).selectOption("claude"); await wait(30);
  check("while they save", await page.locator(".settings fieldset").evaluateAll((all) => all.map((f) => f.getAttribute("aria-busy"))), ["true", "true", null]);
  await wait(900);
  check("two rows at once both save", (await saved()).defaults, { planner: { cli: "codex", model: "gpt" }, home: { cli: "claude" } });
  await page.evaluate(() => { window.lk.delay = 30; });
  await answer("setDefaults", { ok: false, error: "That agent, model or effort isn't one Lokkit has for it." });
  await part("Conversations").getByRole("combobox", { name: "Model", exact: true }).selectOption("opus"); await wait(200);
  check("a refusal puts the old value back and says why", [await values("Conversations"), await alerts()], [["Claude Code", "Default model", "Default effort (off)"], ["That agent, model or effort isn't one Lokkit has for it."]]);
  const away = page.getByRole("textbox", { name: "Away time (minutes)", exact: true });
  await away.fill("300");
  check("a wrong away time says so, and saves nothing", [await alerts().then((all) => all.at(-1)), await away.getAttribute("aria-invalid"), await away.evaluate((el) => document.getElementById(el.getAttribute("aria-describedby")).textContent)], ["Enter a whole number of minutes from 1 to 240.", "true", "Enter a whole number of minutes from 1 to 240."]);
  await away.press("Enter"); await wait(150);
  const kept = (await saved()).defaults.awayMinutes ?? null;
  await away.fill("12"); await away.press("Enter"); await wait(150);
  check("Return saves it", [kept, (await saved()).defaults.awayMinutes], [null, 12]);
  await away.fill("20"); await page.keyboard.press("Tab"); await wait(150);
  check("so does leaving the field", (await saved()).defaults.awayMinutes, 20);
  await away.fill("25"); await page.keyboard.press("Escape"); await wait(150);
  check("and closing the page", [await open(), (await saved()).defaults.awayMinutes], [0, 25]);
  await toggle(); await wait();
  check("Settings opens again on the section used last", await title(), "Defaults");
  await page.getByRole("combobox", { name: "Project", exact: true }).selectOption({ label: "field-notes" }); await wait(150);
  await part("Planners").getByRole("combobox", { name: "Agent", exact: true }).selectOption("claude"); await wait(150);
  check("another project's values, saved to it alone", [await values("Conversations"), await saved(OTHER), (await saved()).defaults.planner], [["Not set", "Default model (off)", "Default effort (off)"], { defaults: { planner: { cli: "claude" } } }, { cli: "codex", model: "gpt" }]);

  // ── Connections ──
  const scope = (name) => page.getByRole("radiogroup", { name, exact: true });
  const chosen = async (name) => (await scope(name).locator('[aria-checked="true"]').textContent()) + ((await scope(name).getAttribute("aria-busy")) ? " (asking)" : "");
  await load(); await toggle("connections"); await wait(150);
  check("Connections: each server, where it came from, and its switch", await page.locator(".settings-row").evaluateAll((rows) => rows.map((r) => `${r.querySelector("p").textContent}|${(r.querySelector(".settings-row-line span") ?? r.querySelector(".settings-row-line")).textContent}|${r.querySelector('[aria-checked="true"]').textContent}`)),
    ["chrome-devtools|From Claude Code and Codex|Off", "playwright|From Claude Code|This project", "postgres|From Codex|Off", "tide-gauges|Not in your Claude Code or Codex settings now.|This project"]);
  await scope("postgres").locator('[tabindex="0"]').focus(); await page.keyboard.press("ArrowRight"); await wait();
  check("the arrows only move the focus there", [await focus(), await count("setConnection"), await chosen("postgres")], ["This project", 0, "Off"]);
  await page.evaluate(() => { window.lk.delay = 300; window.lk.answers.setConnection = { ok: false, canceled: true, error: "Canceled." }; });
  await page.keyboard.press("Space"); await wait(80);
  check("while Lokkit asks, the choice waits", await chosen("postgres"), "Off (asking)");
  await wait(400); await page.evaluate(() => { window.lk.delay = 30; });
  check("Cancel leaves it where it was, with no error", [await chosen("postgres"), await focus(), await alerts()], ["Off", "This project", []]);
  await page.keyboard.press("Space"); await wait(150);
  check("allowed, it's on in this project alone, and said", [await chosen("postgres"), (await saved()).allowed, await page.locator(".settings .visually-hidden[role=status]").textContent()], ["This project", ["playwright", "tide-gauges", "postgres"], "postgres is on in this project."]);
  await answer("setConnection", { ok: false, error: "Those servers changed while you were asked. Try again." });
  await scope("chrome-devtools").getByRole("radio", { name: "This project" }).click(); await wait(150);
  check("a refusal says why, and it stays off", [await chosen("chrome-devtools"), await alerts()], ["Off", ["Those servers changed while you were asked. Try again."]]);
  await scope("tide-gauges").getByRole("radio", { name: "Off" }).click(); await wait(150);
  check("one found nowhere can only be turned off", [await scope("tide-gauges").getByRole("radio").allTextContents(), (await saved()).allowed, await alerts()], [["Off"], ["playwright", "postgres"], []]);
  await answer("getConnections", { ok: false, error: "Codex didn't answer." });
  await button("Agents").click(); await button("Connections").click(); await wait(150);
  check("a read that failed", [await alerts(), await scope("postgres").count()], [["Codex didn't answer."], 0]);
  await press("Try again", 150);
  check("Try again reads it again", [await alerts(), await chosen("postgres")], [[], "This project"]);

  // ── Builds ──
  await page.evaluate(() => { window.lk.settings["1".padStart(32, "0")].setupCommand = "npm ci"; });
  await toggle(); await toggle("builds"); await wait();
  await page.getByRole("combobox", { name: "Project", exact: true }).selectOption({ label: "storefront" }); await wait(150);
  const command = page.getByRole("region", { name: "Setup command", exact: true }).getByLabel("Command", { exact: true }), save = page.getByRole("region", { name: "Setup command", exact: true }).getByRole("button");
  const state = async () => [await command.inputValue(), await save.textContent(), await save.getAttribute("aria-disabled")];
  check("Builds: the saved command, Save… off", await state(), ["npm ci", "Save…", "true"]);
  await command.fill("npm ci && npm run build"); await answer("setSetupCommand", { ok: false, canceled: true, error: "Canceled." });
  await save.press("Enter"); await wait(150);
  check("Cancel in Lokkit's dialog keeps what was typed", [await state(), await alerts(), await focus()], [["npm ci && npm run build", "Save…", "false"], [], "Save…"]);
  await answer("setSetupCommand", { ok: false, error: "A setup command is one line." });
  await save.press("Enter"); await wait(150);
  check("a refusal says why", [await state(), await alerts()], [["npm ci && npm run build", "Save…", "false"], ["A setup command is one line."]]);
  await command.press("Enter"); await wait(150);
  check("saved", [await state(), await alerts(), (await saved()).setupCommand], [["npm ci && npm run build", "Save…", "true"], [], "npm ci && npm run build"]);
  // The test command: the same field under its own heading, saved on its own.
  const tests = page.getByRole("region", { name: "Test command", exact: true }), test = tests.getByLabel("Command", { exact: true });
  const own = async () => [await test.inputValue(), await tests.getByRole("button").textContent(), await tests.getByRole("button").getAttribute("aria-disabled")];
  check("no test command: npm test as the placeholder, Save… off", [await own(), await test.getAttribute("placeholder")], [["", "Save…", "true"], "npm test"]);
  await test.fill("npm test"); await answer("setTestCommand", { ok: false, canceled: true, error: "Canceled." });
  await tests.getByRole("button").click(); await wait(150);
  check("Cancel keeps the test command that was typed", [await own(), await alerts()], [["npm test", "Save…", "false"], []]);
  await answer("setTestCommand", { ok: false, error: "The test command is one line." });
  await tests.getByRole("button").click(); await wait(150);
  check("its refusal shows under its own field", [await own(), await tests.locator('[role="alert"]').allTextContents(), await state()], [["npm test", "Save…", "false"], ["The test command is one line."], ["npm ci && npm run build", "Save…", "true"]]);
  await test.press("Enter"); await wait(150);
  check("the test command saved, the setup command as it was", [await own(), await alerts(), (await saved()).testCommand, (await saved()).setupCommand], [["npm test", "Save…", "true"], [], "npm test", "npm ci && npm run build"]);
  await answer("projectSettings", { ok: false, error: "Lokkit no longer has that project saved." });
  await button("Defaults").click(); await wait(150);
  check("a project that can't be read says why", await alerts(), ["Lokkit no longer has that project saved."]);
  await load("open=none"); await menu({ type: "close-settings" });
  await toggle("defaults"); await wait();
  check("with no saved project, only what's for all projects", await page.locator(".settings-nav-row").allTextContents(), ["General", "Notifications", "Agents", "Snippets"]);
  } catch (error) {
    check(`the script ran to its end (${String(error).slice(0, 300)})`, "threw", "no error");
  }
  return out.join("\n");
}
