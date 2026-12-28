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
  // run.sh keeps one browser, so an earlier matrix may have left the section used last.
  await page.evaluate(() => localStorage.clear());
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
  check("Connections: each server, where it came from, and its switch", await page.locator(".servers .settings-row").evaluateAll((rows) => rows.map((r) => `${r.querySelector("p").textContent}|${(r.querySelector(".settings-row-line span") ?? r.querySelector(".settings-row-line")).textContent}|${r.querySelector('[aria-checked="true"]').textContent}`)),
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
  await scope("postgres").getByRole("radio", { name: "All projects" }).click(); await wait(150);
  check("in all projects: this one's own list stays as it was", [await chosen("postgres"), (await saved()).allowed, await page.evaluate(() => window.lk.everywhere)], ["All projects", ["playwright", "tide-gauges", "postgres"], ["postgres"]]);
  await scope("postgres").getByRole("radio", { name: "This project" }).click(); await wait(150);
  await answer("setConnection", { ok: false, error: "Those servers changed while you were asked. Try again." });
  await scope("chrome-devtools").getByRole("radio", { name: "This project" }).click(); await wait(150);
  check("a refusal says why, and it stays off", [await chosen("chrome-devtools"), await alerts()], ["Off", ["Those servers changed while you were asked. Try again."]]);
  check("one found nowhere has only Off and where it is on", await scope("tide-gauges").getByRole("radio").allTextContents(), ["Off", "This project"]);
  await scope("tide-gauges").getByRole("radio", { name: "Off" }).click(); await wait(150);
  check("one found nowhere can only be turned off", [await scope("tide-gauges").getByRole("radio").allTextContents(), (await saved()).allowed, await alerts()], [[], ["playwright", "postgres"], []]);
  check("its row goes, and the focus stays in the section", await focus(), "Add server…");
  await answer("getConnections", { ok: false, error: "Codex didn't answer." });
  await button("Agents").click(); await button("Connections").click(); await wait(150);
  check("a read that failed, for both lists", [await alerts(), await scope("postgres").count()], [["Codex didn't answer.", "Codex didn't answer."], 0]);
  await page.getByRole("region", { name: "MCP servers", exact: true }).getByRole("button", { name: "Try again" }).click(); await wait(150);
  check("Try again reads it again", [await alerts(), await chosen("postgres")], [[], "This project"]);

  // Connectors.
  const connectors = page.getByRole("region", { name: "Connectors", exact: true });
  const rows = () => connectors.locator(".settings-row").evaluateAll((all) => all.map((r) => [...r.querySelectorAll("p")].map((p) => p.textContent).concat(r.querySelector('[aria-checked="true"]')?.textContent ?? r.querySelector("button").textContent).join("|")));
  const said = () => page.locator(".settings .visually-hidden[role=status]").textContent();
  const list = (value) => page.evaluate((value) => { window.lk.connectors = value; }, value);
  const again = async () => { await button("Agents").click(); await button("Connections").click(); await wait(150); };
  await load(); await page.evaluate(() => { window.lk.answers.getConnectors = () => new Promise((done) => setTimeout(() => done(structuredClone(window.lk.connectors)), 900)); }); await toggle("connections"); await wait(200);
  check("while the connectors load, it says so in their place", [await connectors.getByText("Loading your connectors…").count(), await connectors.locator("ul").count(), await said()], [1, 0, "Loading your connectors…"]);
  check("the servers don't wait for them", await page.locator(".servers .settings-row").count(), 4);
  await wait(1000);
  check("the connectors, with what applies and their switch; the end is said", [await rows(), await said()], [["Gmail|Shows you each email before it's sent.|Off", "Google Calendar|Also on in field-recorder|Off", "Google Drive|Off", "Linear|Off"], "Your connectors have loaded."]);
  await scope("Gmail").getByRole("radio", { name: "This project" }).click(); await wait(150);
  check("on in this project, with no dialog, and said by its short name", [await chosen("Gmail"), (await saved()).allowed.includes("claude.ai Gmail"), await said(), await focus()], ["This project", true, "Gmail is on in this project.", "This project"]);
  await answer("setConnection", { ok: false, error: "At most 16 connectors can be on in one project. Turn one off first." });
  await scope("Linear").getByRole("radio", { name: "This project" }).click(); await wait(150);
  check("a refusal says why above everything, and it stays off", [await chosen("Linear"), await alerts(), await page.locator(".settings-column > :first-child").getAttribute("role")], ["Off", ["At most 16 connectors can be on in one project. Turn one off first."], "alert"]);
  const fold = connectors.getByRole("button", { name: "3 more need sign-in on claude.ai" });
  check("the rest are folded", [await fold.getAttribute("aria-expanded"), await connectors.getByText("Figma").count()], ["false", 0]);
  await fold.focus(); await page.keyboard.press("Enter"); await wait();
  check("open, each has its button", [await fold.getAttribute("aria-expanded"), (await rows()).slice(4), await connectors.getByRole("button", { name: "Sign in on claude.ai, Figma" }).count()], ["true", ["Figma|Sign in on claude.ai", "Notion|Sign in on claude.ai", "Slack|Sign in on claude.ai"], 1]);
  const reads = await count("getConnectors");
  const back = async () => { await page.evaluate(() => window.dispatchEvent(new Event("focus"))); await wait(150); };
  await back();
  check("the focus alone reads nothing", await count("getConnectors"), reads);
  await connectors.getByRole("button", { name: "Sign in on claude.ai, Figma" }).click(); await wait(150);
  check("a sign-in opens claude.ai by its name alone", await page.evaluate(() => window.lk.calls.filter((c) => c.name === "openLink").at(-1).args), ["connectors"]);
  await page.evaluate(() => { window.lk.connectors.connectors.find((c) => c.name === "claude.ai Figma").needsSignIn = false; }); await back();
  check("back from claude.ai: read once more, the rest stays open", [await count("getConnectors"), (await rows())[0], await connectors.getByRole("button", { name: "2 more need sign-in on claude.ai" }).getAttribute("aria-expanded")], [reads + 1, "Figma|Off", "true"]);
  check("the button that went gives the focus to the part's", await focus(), "Open claude.ai");
  await back(); check("and only once", await count("getConnectors"), reads + 1);
  await answer("openLink", { ok: false, error: "Your Mac couldn't open that." }); await press("Open claude.ai", 150); await back();
  check("a link that didn't open says so, and reads nothing", [await alerts(), await count("getConnectors")], [["Your Mac couldn't open that."], reads + 1]);
  await page.getByRole("combobox", { name: "Project", exact: true }).selectOption({ label: "field-notes" }); await wait(150);
  check("another project: its own choices, with no new read", [await chosen("Gmail"), await count("getConnectors")], ["Off", reads + 1]);
  await page.getByRole("combobox", { name: "Project", exact: true }).selectOption(KEY); await wait(150);
  check("back on the first, one is on", await chosen("Gmail"), "This project");
  await page.evaluate(() => { window.lk.answers.getConnections = () => new Promise((done) => setTimeout(() => done({ ok: false, error: "Codex didn't answer." }), 400)); });
  await again();
  check("until what is on is read, none shows as off", [await connectors.locator("ul").count(), await connectors.getByText("Loading your connectors…").count()], [0, 1]);
  await wait(400); await connectors.getByRole("button", { name: "Try again" }).click(); await wait(200);
  check("nor when that failed; Try again reads it", await chosen("Gmail"), "This project");
  // Gone from the account, or needing a sign-in now: off or narrower only.
  await scope("Google Drive").getByRole("radio", { name: "All projects" }).click(); await wait(150);
  await list({ ok: true, account: "account", connectors: [{ name: "claude.ai Gmail", needsSignIn: true, showsEmail: true }] }); await again();
  check("one no longer listed, or that needs a sign-in, keeps its row", await rows(), ["Gmail|Needs sign-in on claude.ai. Shows you each email before it's sent.|This project", "Google Drive|Not in your claude.ai account now.|All projects"]);
  check("and its choices only narrow", [await scope("Gmail").getByRole("radio").allTextContents(), await scope("Google Drive").getByRole("radio").allTextContents()], [["Off", "This project"], ["Off", "This project", "All projects"]]);
  await scope("Google Drive").getByRole("radio", { name: "Off" }).click(); await wait(150);
  check("turned off, its row goes and the focus stays in the section", [await scope("Google Drive").count(), await focus()], [0, "Open claude.ai"]);
  await list({ ok: true, account: "none", connectors: [] }); await again();
  check("signed out: how to see them, and one that is on can still be turned off", [await connectors.locator(".settings-empty p").textContent(), await rows()], ["Sign in to Claude Code with your claude.ai account to see your connectors.", ["Gmail|Shows you each email before it's sent.|This project"]]);
  await press("Open Agents", 150);
  check("Open Agents opens that section, and the focus is on it", [await title(), await focus()], ["Agents", "Agents"]);
  await list({ ok: false, error: "Lokkit couldn't read your connectors from Claude Code." }); await button("Connections").click(); await wait(150);
  check("a read that failed doesn't hide the servers", [await alerts(), await page.locator(".servers .settings-row").count()], [["Lokkit couldn't read your connectors from Claude Code."], 4]);
  await list({ ok: true, account: "account", connectors: [] }); await scope("Gmail").getByRole("radio", { name: "Off" }).click(); await wait(150); await press("Try again", 200);
  check("Try again reads them again; none yet", [await connectors.locator(".settings-empty p").textContent(), await alerts(), await focus()], ["No connectors yet. Add them on claude.ai.", [], "Open claude.ai"]);
  await load(); await toggle("connections"); await wait(150);

  // The row's menu.
  const LONG = "a-name-as-long-as-lokkit-allows-it-to-be-which-is-64-characters-";
  const more = (name) => page.getByRole("button", { name: `More for ${name}`, exact: true });
  const pane = page.locator(".row-menu:popover-open");
  const form = page.locator("dialog.server-form");
  const label = (name) => form.getByLabel(name, { exact: true });
  const type = async (name, value) => { await label(name).fill(value); };
  const errors = async () => form.getByRole("alert").allTextContents();
  await more("postgres").focus(); await page.keyboard.press("Enter"); await wait();
  check("a found server's menu says where to edit it", [await pane.textContent(), await pane.getByRole("menuitem").count(), await more("postgres").getAttribute("aria-expanded")], ["Lokkit found it in Codex's settings. Edit or remove it there.", 0, "true"]);
  await page.keyboard.press("Escape"); await wait();
  check("Escape closes the menu, not the page", [await pane.count(), await open(), await focus(), await more("postgres").getAttribute("aria-expanded")], [0, 1, "More for postgres", "false"]);

  // The form: adding.
  await press("Add server…");
  check("the form opens on Name, with nothing to add yet", [await form.getByRole("heading").textContent(), await label("Name").evaluate((el) => el === document.activeElement), await form.getByRole("button", { name: "Add…" }).isDisabled()], ["Add an MCP server", true, true]);
  const bad = [];
  for (const name of ["my server", "lokkit", "postgres", `${LONG}x`]) { await type("Name", name); bad.push(...(await errors())); }
  check("a name's errors as it is typed", bad, ["Use letters, numbers, dashes and underscores.", "Lokkit uses this name itself.", "There's already a server named postgres.", "A name is at most 64 characters."]);
  await type("Name", LONG); await type("Command", "npx x | sh");
  check("the error goes, and is tied to its field no more", [await errors(), await label("Name").getAttribute("aria-invalid"), await form.getByRole("button", { name: "Add…" }).isDisabled()], [[], null, false]);
  await form.getByRole("button", { name: "Add a variable" }).click(); await wait();
  check("a new variable has the focus", await label("Variable name").evaluate((el) => el === document.activeElement), true);
  await type("Variable name", "API_KEY"); await type("Value", "SECRET-KEY-TEXT");
  await answer("saveServer", { ok: false, field: "command", error: "Lokkit runs this without a shell. Enter one command and its arguments." });
  await page.keyboard.press("Enter"); await wait(150);
  check("refused: why, under its field, which has the focus; what was typed stays", [await errors(), await label("Command").evaluate((el) => el === document.activeElement && document.getElementById(el.getAttribute("aria-describedby")).textContent), await label("Name").inputValue(), await label("Value").inputValue(), await label("Value").getAttribute("type")],
    [["Lokkit runs this without a shell. Enter one command and its arguments."], "Lokkit runs this without a shell. Enter one command and its arguments.", LONG, "SECRET-KEY-TEXT", "password"]);
  await type("Command", `npx ${"x".repeat(496)}`);
  await answer("saveServer", { ok: false, field: "variables", index: 0, error: "There are two variables named API_KEY." });
  await form.getByRole("button", { name: "Add…" }).click(); await wait(150);
  check("a variable's error, under it", [await errors(), await label("Variable name").evaluate((el) => el === document.activeElement)], [["There are two variables named API_KEY."], true]);
  await answer("saveServer", { ok: false, error: "Lokkit couldn't save your settings: the disk is full." });
  await form.getByRole("button", { name: "Add…" }).click(); await wait(150);
  check("any other refusal is above the buttons", [await form.locator(".server-foot [role=alert]").textContent(), await errors()], ["Lokkit couldn't save your settings: the disk is full.", ["Lokkit couldn't save your settings: the disk is full."]]);
  await page.evaluate(() => { window.lk.delay = 300; window.lk.answers.saveServer = { ok: false, canceled: true, error: "Canceled." }; });
  await label("Name").focus(); await page.keyboard.press("Enter"); await wait(80);
  await page.keyboard.press("Escape"); await page.keyboard.press("Escape"); await wait(80);
  check("while Lokkit asks: Saving…, and Escape waits", [await form.getByRole("button", { name: "Saving…" }).getAttribute("aria-disabled"), await form.count(), await label("Name").evaluate((el) => el.readOnly && el === document.activeElement)], ["true", 1, true]);
  await wait(400); await page.evaluate(() => { window.lk.delay = 30; });
  check("Cancel in the native dialog keeps the form as it was", [await errors(), await label("Value").inputValue(), await form.getByRole("button", { name: "Add…" }).isDisabled()], [[], "SECRET-KEY-TEXT", false]);
  await form.getByRole("radio", { name: "All projects" }).click();
  await form.getByRole("button", { name: "Add…" }).click(); await wait(200);
  check("added: the form closes, the row is there, and the focus is back", [await form.count(), await chosen(LONG), await focus(), await page.locator(".settings .visually-hidden[role=status]").textContent()], [0, "All projects", "Add server…", `Added ${LONG}.`]);
  const last = () => page.evaluate(() => window.lk.calls.filter((c) => c.name === "saveServer").at(-1).args);
  check("what was asked: the key, once, and no path", await last(), ["1".padStart(32, "0"), { was: null, name: LONG, scope: "all", command: `npx ${"x".repeat(496)}`, variables: [{ name: "API_KEY", value: "SECRET-KEY-TEXT" }] }]);
  const page_ = () => page.evaluate(() => document.documentElement.outerHTML + [...document.querySelectorAll("input")].map((i) => i.value).join());
  check("the typed key is gone from the page", (await page_()).includes("SECRET-KEY-TEXT"), false);

  // Editing and removing one added here.
  await more(LONG).focus(); await page.keyboard.press("Enter"); await wait();
  const items = [await focus()];
  for (const key of ["ArrowDown", "ArrowDown", "End", "Home", "ArrowUp"]) { await page.keyboard.press(key); items.push(await focus()); }
  check("the menu's keys", items, ["Edit…", "Remove…", "Edit…", "Remove…", "Edit…", "Remove…"]);
  await page.keyboard.press("Tab"); await wait();
  check("Tab closes it, back to its button", [await pane.count(), await focus()], [0, `More for ${LONG}`]);
  await page.keyboard.press("Enter"); await wait(); await page.keyboard.press("Enter"); await wait();
  check("Edit…: its name, command and variables, and a saved key as a placeholder", [await form.getByRole("heading").textContent(), (await label("Command").inputValue()).length, await label("Variable name").inputValue(), await label("Value").inputValue(), await label("Value").getAttribute("placeholder"), await form.locator('.server-group [aria-checked="true"]').textContent()],
    [`Edit ${LONG}`, 500, "API_KEY", "", "Saved. Leave empty to keep it.", "All projects"]);
  await label("Name").fill("weather"); await label("Value").fill("TYPED-THEN-LEFT");
  await page.keyboard.press("Escape"); await wait();
  check("Escape closes the form, not the page: nothing saved, the focus back", [await form.count(), await open(), await focus(), (await page_()).includes("TYPED-THEN-LEFT")], [0, 1, `More for ${LONG}`, false]);
  await page.keyboard.press("Enter"); await wait(); await page.keyboard.press("Enter"); await wait();
  await type("Name", "weather"); await form.getByRole("radio", { name: "At a web address" }).click();
  check("the other kind has its own fields", [await label("Access token, if it needs one").getAttribute("type"), await form.getByText("Keys and other variables").count(), await form.getByRole("button", { name: "Save…" }).isDisabled()], ["password", 0, true]);
  await type("Address", " https://weather.example/mcp "); await page.keyboard.press("Enter"); await wait(200);
  check("renamed: its row is new, so the focus is on Add server…", [(await last())[1], await focus(), await scope(LONG).count(), await chosen("weather")], [{ was: LONG, name: "weather", scope: "all", url: "https://weather.example/mcp", token: "" }, "Add server…", 0, "All projects"]);
  await answer("removeServer", { ok: false, canceled: true, error: "Canceled." });
  const remove = async () => { await more("weather").focus(); await page.keyboard.press("Enter"); await wait(); await page.keyboard.press("End"); await page.keyboard.press("Enter"); await wait(200); };
  await remove();
  check("Remove… canceled: still there, the focus on its button", [await scope("weather").count(), await focus(), await alerts()], [1, "More for weather", []]);
  await answer("removeServer", { ok: false, error: "Lokkit couldn't save your settings." });
  await remove();
  check("refused: why, above the list", [await scope("weather").count(), await alerts()], [1, ["Lokkit couldn't save your settings."]]);
  await remove();
  check("removed, and said", [await scope("weather").count(), await alerts(), await focus(), await page.locator(".settings .visually-hidden[role=status]").textContent()], [0, [], "Add server…", "Removed weather."]);

  // Another tab's change, and what else a row says. A read that fails later keeps the rows.
  await page.evaluate(() => { window.lk.servers = [{ name: "chrome-devtools", clis: [], command: "npx chrome-devtools-mcp@latest", alsoOn: ["field-recorder", "ledger"], trouble: "key", own: { web: false, variables: [{ name: "K", hasValue: true }], hasToken: false } }, { name: "playwright", clis: ["claude"], command: "/bin/pw", trouble: "start" }]; window.lk.tell({ ...window.lk.app }); });
  await wait(150);
  check("read again when something is saved anywhere", await page.locator(".servers .settings-row").evaluateAll((rows) => rows.map((r) => [...r.querySelectorAll(".settings-row-line")].map((l) => l.textContent))),
    [["Lokkit can't read this server's key. Edit it to enter it again.", "Also on in field-recorder and ledger", "Added here npx chrome-devtools-mcp@latest"], ["Didn't start. Lokkit tries again with your next message.", "From Claude Code /bin/pw"], ["Not in your Claude Code or Codex settings now."]]);
  await answer("getConnections", { ok: false, error: "Codex didn't answer." }); await page.evaluate(() => window.lk.tell({ ...window.lk.app })); await wait(150);
  check("a later read that fails keeps the rows", [await scope("playwright").count(), await alerts()], [1, []]);
  await more("chrome-devtools").click(); await wait(); await pane.getByRole("menuitem", { name: "Edit…" }).click(); await wait();
  check("one whose key can't be read asks for it", await label("Value").getAttribute("placeholder"), "Value");
  await form.getByRole("button", { name: "Remove variable" }).click(); await wait();
  check("a variable removed: the focus stays by the list", [await label("Variable name").count(), await focus()], [0, "Add a variable"]);
  await form.getByRole("button", { name: "Cancel" }).click(); await wait();
  check("Cancel closes it", [await form.count(), await focus()], [0, "More for chrome-devtools"]);
  await page.evaluate(() => { window.lk.servers = [{ name: "playwright", clis: ["claude"], command: "/bin/pw" }, { name: "postgres", clis: ["codex"], command: "/bin/pg" }]; });

  // ── Sign-ins to web servers ──
  const TIDES = "tide-gauges", ADDRESS = "https://mcp.tide-gauges.example/mcp";
  const dialog = page.getByRole("dialog", { name: /^Sign(ed)? in to / });
  const lines = () => dialog.locator("li").evaluateAll((all) => all.map((li) => [li.querySelector("p"), ...li.querySelectorAll("[role=status] p")].map((p) => p.textContent).join("|")));
  const buttons = () => dialog.getByRole("button").evaluateAll((all) => all.map((b) => `${b.getAttribute("aria-label") ?? b.textContent}${b.classList.contains("button-primary") ? "*" : ""}`));
  const inDialog = (name) => dialog.getByRole("button", { name, exact: true });
  const ends = async (state, reason) => { await page.evaluate(([state, reason]) => window.lk.signInEnds(state, reason), [state, reason]); await wait(150); };
  const row = (name) => page.locator(".servers .settings-row").filter({ has: page.locator(`p[title="${name}"]`) });
  const rowLines = (name) => row(name).locator(".settings-row-line").allTextContents();
  /** One web server, on here, and what each agent says of it. */
  const tides = async (says, own = { web: true, variables: [], hasToken: false }, clis = []) => {
    await load(); await page.evaluate(([name, command, says, own, clis]) => {
      window.lk.servers = [{ name, clis, command, ...(own ? { own } : {}) }, { name: "playwright", clis: ["claude"], command: "/bin/pw" }];
      window.lk.settings["1".padStart(32, "0")].allowed = [name]; window.lk.signIns = says;
    }, [TIDES, ADDRESS, says, own, clis]);
  };
  const BOTH = { "claude tide-gauges": "needed", "codex tide-gauges": "needed" };
  await tides(BOTH);
  await page.evaluate(() => { let done; const wait = new Promise((ok) => (done = ok)); window.lk.checked = () => done({ ok: true, state: "needed" }); window.lk.answers.serverSignInStatus = () => wait; });
  await toggle("connections"); await wait(150);
  check("while Lokkit checks, the row says so and has no button", [await rowLines(TIDES), await row(TIDES).getByRole("button").count()], [["Checking…", `Added here ${ADDRESS}`], 1]);
  await page.evaluate(() => window.lk.checked()); await wait();
  check("needs a sign-in: its line, and Sign in… before the scope", [await rowLines(TIDES), await row(TIDES).locator("button, [role=radiogroup]").evaluateAll((all) => all.filter((b) => b.role !== "radio" && !b.closest("[popover]") && !b.closest("[role=radiogroup] *")).map((b) => b.getAttribute("aria-label")))], [["Needs sign-in", `Added here ${ADDRESS}`], [`Sign in to ${TIDES}…`, TIDES, `More for ${TIDES}`]]);
  check("the page asked for each agent by name", await page.evaluate(() => window.lk.calls.filter((c) => c.name === "serverSignInStatus").map((c) => c.args.join(" ")).sort()), ["tide-gauges claude", "tide-gauges codex"]);
  await press(`Sign in to ${TIDES}…`);
  check("the dialog: where the browser goes, each agent, and one primary button, which has the focus", [await dialog.getByRole("heading").textContent(), await dialog.locator(".server-fields > .muted").textContent(), await lines(), await buttons(), await focus()],
    [`Sign in to ${TIDES}`, "Your browser opens the sign-in page for mcp.tide-gauges.example. Each agent keeps its own sign-in, and uses it in all your projects.", ["Claude Code|Not signed in", "Codex|Not signed in"], ["Sign in with Claude Code*", "Sign in with Codex", "Not now"], "Sign in with Claude Code"]);
  await page.keyboard.press("Enter"); await wait();
  check("waiting: Open the page again and Cancel, no primary button, the focus on Cancel", [await lines(), await buttons(), await focus()], [["Claude Code|Waiting for your browser…", "Codex|Not signed in"], ["Open the page again for Claude Code", "Cancel the sign-in with Claude Code", "Sign in with Codex", "Not now"], "Cancel the sign-in with Claude Code"]);
  await inDialog("Open the page again for Claude Code").click(); await wait();
  check("the page opens again by the server's name and the agent alone", await page.evaluate(() => window.lk.calls.filter((c) => c.name === "serverSignInOpen").map((c) => c.args)), [[TIDES, "claude"]]);
  await answer("serverSignInOpen", { ok: false, error: "Lokkit couldn't open the page. Cancel, then sign in again." });
  await inDialog("Open the page again for Claude Code").click(); await wait();
  check("a page that didn't open says so", await dialog.getByRole("alert").allTextContents(), ["Lokkit couldn't open the page. Cancel, then sign in again."]);
  await inDialog("Cancel the sign-in with Claude Code").press("Enter"); await wait(150);
  check("Cancel: as before, the focus on the primary button", [await lines(), await focus(), await count("serverSignInCancel"), await dialog.getByRole("alert").count()], [["Claude Code|Not signed in", "Codex|Not signed in"], "Sign in with Claude Code", 1, 0]);
  await page.keyboard.press("Enter"); await wait();
  await inDialog("Sign in with Codex").click(); await wait(150);
  check("another agent's sign-in ends the one that waits first", [await lines(), await page.evaluate(() => window.lk.calls.filter((c) => /^serverSignIn(Cancel)?$/.test(c.name)).slice(-3).map((c) => `${c.name} ${c.args[1]}`))], [["Claude Code|Not signed in", "Codex|Waiting for your browser…"], ["serverSignIn claude", "serverSignInCancel claude", "serverSignIn codex"]]);
  await ends("signedIn");
  check("one agent in: Sign out, the next is primary with the focus, and the last button says Done", [await dialog.getByRole("heading").textContent(), await lines(), await buttons(), await focus()], [`Sign in to ${TIDES}`, ["Claude Code|Not signed in", "Codex|Signed in"], ["Sign in with Claude Code*", `Sign out of ${TIDES} in Codex`, "Done"], "Sign in with Claude Code"]);
  await page.keyboard.press("Escape"); await wait();
  check("Escape closes the dialog, not the page; the row names the agent that is left, and the focus is back", [await dialog.count(), await open(), await rowLines(TIDES), await focus()], [0, 1, ["Claude Code needs sign-in", `Added here ${ADDRESS}`], `Sign in to ${TIDES}…`]);
  await page.keyboard.press("Enter"); await wait(); await page.keyboard.press("Enter"); await wait();
  await ends("unfinished", "It took longer than 5 minutes. (an address) <b>x</b>");
  check("not finished: why, as plain text, and Try again; it isn't the primary button", [await lines(), await buttons(), await focus()], [["Claude Code|The sign-in wasn't finished.|It took longer than 5 minutes. (an address) <b>x</b>", "Codex|Signed in"], ["Try again with Claude Code", `Sign out of ${TIDES} in Codex`, "Done"], "Done"]);
  await inDialog("Try again with Claude Code").press("Enter"); await wait(); await ends("signedIn");
  check("both in: its title, only the second sentence, and Done is primary with the focus", [await dialog.getByRole("heading").textContent(), await dialog.locator(".server-fields > .muted").textContent(), await buttons(), await focus()], [`Signed in to ${TIDES}`, "Each agent keeps its own sign-in, and uses it in all your projects.", [`Sign out of ${TIDES} in Claude Code`, `Sign out of ${TIDES} in Codex`, "Done*"], "Done"]);
  await page.keyboard.press("Enter"); await wait();
  check("Done closes it; the button that opened it is gone, so the focus is on the row's menu", [await dialog.count(), await rowLines(TIDES), await focus()], [0, [`Added here ${ADDRESS}`], `More for ${TIDES}`]);
  await page.keyboard.press("Enter"); await wait();
  const signItems = [await focus()]; for (let i = 0; i < 3; i++) { await page.keyboard.press("ArrowDown"); signItems.push(await focus()); }
  check("the menu has Sign-ins… first", signItems, ["Sign-ins…", "Edit…", "Remove…", "Sign-ins…"]);
  await page.keyboard.press("Enter"); await wait();
  await answer("serverSignOut", { ok: false, error: `Lokkit couldn't sign Codex out of ${TIDES}.` });
  await inDialog(`Sign out of ${TIDES} in Codex`).click(); await wait(150);
  check("a sign-out that failed says so", [await dialog.getByRole("alert").allTextContents(), (await lines())[1]], [[`Lokkit couldn't sign Codex out of ${TIDES}.`], "Codex|Signed in"]);
  await inDialog(`Sign out of ${TIDES} in Codex`).press("Enter"); await wait(150);
  check("signed out: that agent needs a sign-in again", [await lines(), await dialog.getByRole("alert").count(), await focus()], [["Claude Code|Signed in", "Codex|Not signed in"], 0, "Sign in with Codex"]);
  await page.keyboard.press("Enter"); await wait(); const canceled = await count("serverSignInCancel");
  await page.keyboard.press("Escape"); await wait(150);
  check("closing the dialog ends a sign-in that waits", [await dialog.count(), await count("serverSignInCancel"), await focus()], [0, canceled + 1, `More for ${TIDES}`]);
  await press(`Sign in to ${TIDES}…`); await page.keyboard.press("Enter"); await wait(); await ends("refused");
  check("one the server doesn't accept: no button, and a token instead", [await lines(), await buttons(), await dialog.locator(".settings-folder p").textContent()], [["Claude Code|Signed in", "Codex|This server doesn't accept Codex."], [`Sign out of ${TIDES} in Claude Code`, "Edit server…", "Done"], "If the server gives you an access token, you can add that instead."]);
  await inDialog("Edit server…").click(); await wait();
  check("Edit server… opens the form instead", [await dialog.count(), await form.getByRole("heading").textContent(), await form.locator(".server-hint").textContent()], [0, `Edit ${TIDES}`, "Leave it empty if the server signs you in through your browser. Lokkit asks you to sign in after you add it."]);
  await type("Access token, if it needs one", "SECRET-TOKEN"); await page.keyboard.press("Enter"); await wait(200);
  check("with a token, there is nothing to sign in to", [await rowLines(TIDES), await dialog.count(), await row(TIDES).getByRole("button").count(), (await page_()).includes("SECRET-TOKEN")], [[`Added here ${ADDRESS}`], 0, 1, false]);
  await tides({ ...BOTH, "claude tide-gauges": "cant" }); await toggle("connections"); await wait(150);
  await press(`Sign in to ${TIDES}…`);
  check("a Claude Code that can't sign in from here says so", [await rowLines(TIDES), await lines(), await buttons()], [["Codex needs sign-in", `Added here ${ADDRESS}`], ["Claude Code|This version of Claude Code can't sign in from Lokkit.", "Codex|Not signed in"], ["Sign in with Codex*", "Not now"]]);
  await answer("serverSignIn", { ok: false, error: `A sign-in to ${TIDES} is already waiting. Finish it or cancel it first.` });
  await page.keyboard.press("Enter"); await wait(150);
  check("one that couldn't start says why", [await dialog.getByRole("alert").allTextContents(), (await lines())[1], await focus()], [[`A sign-in to ${TIDES} is already waiting. Finish it or cancel it first.`], "Codex|Not signed in", "Sign in with Codex"]);
  await tides(BOTH); await answer("serverSignInStatus", { ok: false, error: `Lokkit couldn't check ${TIDES} in Claude Code.` }); await toggle("connections"); await wait(150);
  await press(`Sign in to ${TIDES}…`);
  check("a check that failed: the row names the other agent, and the dialog says why with a way on", [await rowLines(TIDES), await lines(), await buttons()], [["Codex needs sign-in", `Added here ${ADDRESS}`], [`Claude Code|Lokkit couldn't check ${TIDES} in Claude Code.`, "Codex|Not signed in"], ["Sign in with Claude Code*", "Sign in with Codex", "Not now"]]);

  // Added without a token, or at another address: checked, then the dialog.
  await tides({}); await page.evaluate(() => { window.lk.servers = []; window.lk.settings["1".padStart(32, "0")].allowed = []; window.lk.signIns = { "claude tide-gauges": "needed", "codex tide-gauges": "needed" }; }); await toggle("connections"); await wait(150);
  const addWeb = async (name, address) => { await press("Add server…"); await form.getByRole("radio", { name: "At a web address" }).click(); await type("Name", name); await type("Address", address); await page.keyboard.press("Enter"); await wait(300); };
  await addWeb(TIDES, ADDRESS);
  check("added without a token: it is checked, and the dialog opens", [await form.count(), await lines(), await focus()], [1, ["Claude Code|Not signed in", "Codex|Not signed in"], "Sign in with Claude Code"]);
  await page.keyboard.press("Escape"); await wait();
  check("Not now: the row keeps the line", [await dialog.count(), await rowLines(TIDES)], [0, ["Needs sign-in", `Added here ${ADDRESS}`]]);
  await addWeb("open-docs", "https://docs.example/mcp");
  check("one open to all opens nothing, and says nothing", [await dialog.count(), await rowLines("open-docs"), await row("open-docs").getByRole("button").count()], [0, ["Added here https://docs.example/mcp"], 1]);
  await page.evaluate(() => { window.lk.signIns = { "claude tide-gauges": "signedIn", "codex tide-gauges": "signedIn" }; window.lk.tell({ ...window.lk.app }); }); await wait(150);
  const edit = async (address) => { await more(TIDES).click(); await wait(); await pane.getByRole("menuitem", { name: "Edit…" }).click(); await wait(); if (address) await type("Address", address); await form.getByRole("button", { name: "Save…" }).click(); await wait(300); };
  await edit();
  check("saved with nothing else changed: no dialog", [await dialog.count(), await rowLines(TIDES)], [0, [`Added here ${ADDRESS}`]]);
  await page.evaluate(() => { window.lk.signIns = { "claude tide-gauges": "needed", "codex tide-gauges": "needed" }; });
  await edit("https://two.tide-gauges.example/mcp");
  check("at another address: checked again, and the dialog names the new one", [await dialog.count(), (await dialog.locator(".server-fields > .muted").textContent()).slice(0, 63)], [1, "Your browser opens the sign-in page for two.tide-gauges.example"]);
  await page.keyboard.press("Enter"); await wait(); const before = await count("serverSignInCancel");
  await page.evaluate(() => { window.lk.settings["1".padStart(32, "0")].allowed = []; window.lk.tell({ ...window.lk.app }); }); await wait(200);
  check("turned off elsewhere: the dialog closes, and the sign-in ends", [await dialog.count(), await count("serverSignInCancel")], [0, before + 1]);
  await answer("removeServer", { ok: true, signedIn: ["codex"] });
  await more(TIDES).focus(); await page.keyboard.press("Enter"); await wait(); await page.keyboard.press("End"); await page.keyboard.press("Enter"); await wait(200);
  check("removed, and which agent couldn't sign out", await alerts(), [`Removed ${TIDES}. Lokkit couldn't sign Codex out of it, so it may still be signed in there.`]);

  // One from an agent's own settings, and an agent the user isn't signed in to.
  await tides({ "codex tide-gauges": "signedIn" }, null, ["codex"]); await toggle("connections"); await wait(150);
  await more(TIDES).click(); await wait();
  check("a found server's menu: Sign-ins…, then where to edit it", [await pane.getAttribute("role"), await pane.getByRole("menuitem").allTextContents(), await pane.locator("p").textContent()], ["menu", ["Sign-ins…"], "Lokkit found it in Codex's settings. Edit or remove it there."]);
  await page.keyboard.press("Enter"); await wait();
  check("its dialog has that agent alone, and no Sign out", [await lines(), await buttons()], [["Codex|Signed in"], ["Done*"]]);
  await page.keyboard.press("Escape"); await wait();
  await load("signedout=codex"); await page.evaluate(([name, command]) => { window.lk.servers = [{ name, clis: [], command, own: { web: true, variables: [], hasToken: false } }]; window.lk.settings["1".padStart(32, "0")].allowed = [name]; window.lk.signIns = { [`claude ${name}`]: "needed", [`codex ${name}`]: "needed" }; }, [TIDES, ADDRESS]);
  await toggle("connections"); await wait(150);
  check("an agent the user isn't signed in to is left out", [await rowLines(TIDES), await page.evaluate(() => window.lk.calls.filter((c) => c.name === "serverSignInStatus").map((c) => c.args[1]))], [["Needs sign-in", `Added here ${ADDRESS}`], ["claude"]]);
  await press(`Sign in to ${TIDES}…`); await page.keyboard.press("Enter"); await wait(); const last_ = await count("serverSignInCancel");
  await page.evaluate(() => window.lk.menu({ type: "close-settings" })); await wait(150);
  check("Settings closed: a sign-in that waits ends", [await open(), await count("serverSignInCancel")], [0, last_ + 1]);
  await load(); await page.evaluate(() => { window.lk.servers = [{ name: "playwright", clis: ["claude"], command: "/bin/pw" }, { name: "postgres", clis: ["codex"], command: "/bin/pg" }]; }); await toggle("connections"); await wait(150);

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
