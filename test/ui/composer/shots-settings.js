// Settings (Settings.md): a screenshot of each section and state at 900, 1280 and 1680 px, light, dark and Reduce
// transparency, in out/ui-composer/shots, to compare with docs/design/reference/settings/images. Run by run.sh; returns one
// PASS or FAIL line per state: nothing is wider than its box.
async page => {
  const out = [];
  const wait = (ms = 100) => page.waitForTimeout(ms);
  page.setDefaultTimeout(5000);
  const cdp = await page.context().newCDPSession(page);
  const media = (scheme, solid) => cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-transparency", value: solid ? "reduce" : "no-preference" }] });
  const index = page.url().split("?")[0];
  const menu = (command) => page.evaluate((command) => window.lk.menu(command), command);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const text = page.getByRole("textbox", { name: "Text", exact: true });
  const SNIPPETS = [["test first", "Write a failing test before the fix, and show me that it fails."], ["small steps", "Work in small steps. After each one, run the tests and tell me what passed."],
    ["review", "Review this change for bugs first, then for clarity.\nList each finding with its file and line.\nSay so if there's nothing to fix."], ["handoff summary", "Summarize what changed, what's left and what you'd check first. Keep it under ten lines."],
    ["a-name-as-long-as-lokkit-allows-it-to-be-which-is-64-characters", "x".repeat(200)]];
  const openSnippet = async (name) => {
    await page.evaluate((all) => { for (const [name, text] of all) window.bump(name, text); }, SNIPPETS);
    await button("Agents").click(); await button("Snippets").click(); await page.locator(`[data-snippet="${name}"]`).click(); await wait();
  };
  // The servers of the pictures.
  const board = async () => {
      await page.evaluate(() => {
        const mac = (name, clis, command, more = {}) => ({ name, clis, command, ...more });
        const own = { web: false, variables: [], hasToken: false };
        window.lk.servers = [mac("chrome-devtools", [], "npx chrome-devtools-mcp@latest", { own }), mac("context7", ["claude", "codex"], "npx -y @upstash/context7-mcp"), mac("playwright", ["claude"], "npx @playwright/mcp@latest"), mac("postgres", ["codex"], "npx -y @modelcontextprotocol/server-postgres")];
        window.lk.settings["1".padStart(32, "0")].allowed = ["chrome-devtools", "playwright", "claude.ai Gmail"]; window.lk.everywhere = ["context7", "claude.ai Google Drive"];
        window.lk.tell({ ...window.lk.app });
      });
      await wait(150);
    };
  const field = (name) => page.locator("dialog.server-form").getByLabel(name, { exact: true });
  const add = async () => { await board(); await button("Add server…").click(); };
  // A web server that signs in, over those of the pictures: what each agent says of it.
  const TIDES = "tide-gauges";
  const tides = async (claude, codex, own = { web: true, variables: [], hasToken: false }) => {
    await board(); await page.evaluate(([name, claude, codex, own]) => {
      window.lk.servers = [{ name, clis: own ? [] : ["claude", "codex"], command: "https://mcp.tide-gauges.example/mcp", ...(own ? { own } : {}) }, ...window.lk.servers.slice(0, 3)];
      window.lk.settings["1".padStart(32, "0")].allowed.push(name); window.lk.signIns = { [`claude ${name}`]: claude, [`codex ${name}`]: codex };
      window.lk.tell({ ...window.lk.app });
    }, [TIDES, claude, codex, own]);
    await wait(200);
  };
  const signIn = async (claude = "needed", codex = "needed") => { await tides(claude, codex); await button(`Sign in to ${TIDES}…`).click(); await wait(); };
  const ends = async (state, reason) => { await page.evaluate(([state, reason]) => window.lk.signInEnds(state, reason), [state, reason]); await wait(); };
  const row = async () => { await tides("signedIn", "needed"); await page.setViewportSize({ width: 900, height: 560 }); await page.locator(".settings-body").evaluate((el) => el.scrollTo(0, el.scrollHeight)); };
  // Each state: its name, the fixture's query, the section, and what to do there.
  const states = [
    ["general", "", "general"],
    ["general-on", "", "general", async () => { await page.evaluate(() => window.lk.tell({ appearance: "dark", keepAwake: true, quiet: [], error: "Lokkit couldn't read your settings, so it's using the start values. Your next change replaces the file." })); }],
    ["notifications", "", "notifications"],
    ["notifications-off", "", "notifications", async () => { await page.evaluate(() => { window.lk.tell({ appearance: "system", keepAwake: false, quiet: ["needs", "plan"] }); window.lk.answers.openLink = { ok: false, error: "Your Mac couldn't open that." }; }); await button("Open macOS settings for notifications").click(); }],
    ["agents", "signedout=codex", "agents"],
    ["agents-help", "signedout=claude&missing=codex", "agents", () => button("How to install Codex").click()],
    ["connections", "", "connections"],
    ["servers", "", "connections", board],
    ["server-menu", "", "connections", async () => { await board(); await button("More for chrome-devtools").click(); }],
    ["server-menu-found", "", "connections", async () => { await board(); await button("More for postgres").click(); }],
    ["servers-trouble", "", "connections", async () => { await board(); await page.evaluate(() => { Object.assign(window.lk.servers[2], { trouble: "start" }); Object.assign(window.lk.servers[0], { trouble: "key", alsoOn: ["field-recorder", "invoice-parser"] }); window.lk.tell({ ...window.lk.app }); }); }],
    ["servers-many", "", "connections", async () => { await page.evaluate(() => { window.lk.servers = Array.from({ length: 16 }, (_, i) => ({ name: `${"a-name-as-long-as-lokkit-allows-it-to-be-which-is-64-character"}${String(i).padStart(2, "0")}`, clis: [], command: `npx ${"x".repeat(496)}`, alsoOn: ["a-project-with-a-very-long-name-".repeat(4), "another-very-long-project-name-".repeat(4)], own: { web: false, variables: [], hasToken: false } })); window.lk.everywhere = window.lk.servers.map((s) => s.name); window.lk.tell({ ...window.lk.app }); }); }],
    ["server-add", "", "connections", async () => { await add(); await field("Name").fill("chrome-devtools-2"); await field("Command").fill("npx chrome-devtools-mcp@latest"); }],
    ["server-add-empty", "", "connections", add],
    ["server-add-web", "", "connections", async () => { await add(); await page.getByRole("radio", { name: "At a web address" }).click(); await field("Name").fill("deepwiki"); await field("Address").fill("https://mcp.deepwiki.com/mcp"); }],
    ["server-add-key", "", "connections", async () => { await add(); await field("Name").fill("weather"); await field("Command").fill("npx -y weather-mcp-server"); await button("Add a variable").click(); await field("Variable name").fill("WEATHER_API_KEY"); await field("Value").fill("sixteen-letters!"); await page.locator("dialog.server-form").getByRole("radio", { name: "All projects" }).click(); }],
    ["server-errors", "", "connections", async () => {
      await add(); await field("Name").fill("a-name-as-long-as-lokkit-allows-it-to-be-which-is-64-characters-"); await field("Command").fill(`npx ${"x".repeat(496)}`);
      for (let i = 0; i < 6; i++) await button("Add a variable").click();
      await page.locator(".server-variable input").evaluateAll((all) => all.length); await page.locator(".server-variable").nth(4).getByLabel("Variable name").fill("9KEY");
      await page.evaluate(() => { window.lk.answers.saveServer = { ok: false, field: "variables", index: 0, error: "Use letters, numbers and underscores, not starting with a number." }; });
      await button("Add…").click();
    }],
    ["server-edit", "", "connections", async () => { await board(); await page.evaluate(() => { Object.assign(window.lk.servers[0].own, { variables: [{ name: "API_KEY", hasValue: true }] }); window.lk.settings["1".padStart(32, "0")].allowed = []; window.lk.tell({ ...window.lk.app }); }); await wait(150); await button("More for chrome-devtools").click(); await page.getByRole("menuitem", { name: "Edit…" }).click(); await page.evaluate(() => { window.lk.answers.saveServer = { ok: false, error: "At most 16 servers can be on in one project. Turn one off first." }; }); await button("Save…").click(); }],
    ["connectors-open", "", "connections", async () => { await board(); await button("3 more need sign-in on claude.ai").click(); }],
    ["connectors-loading", "", "connections", async () => { await board(); await page.evaluate(() => { window.lk.delay = 60000; }); await button("Agents").click(); await button("Connections").click(); }],
    ["connectors-out", "", "connections", async () => { await board(); await page.evaluate(() => { window.lk.connectors = { ok: true, account: "none", connectors: [] }; window.lk.settings["1".padStart(32, "0")].allowed = []; window.lk.everywhere = []; }); await button("Agents").click(); await button("Connections").click(); }],
    ["connectors-failed", "", "connections", async () => { await board(); await page.evaluate(() => { window.lk.connectors = { ok: false, error: "Lokkit couldn't read your connectors from Claude Code." }; }); await button("Agents").click(); await button("Connections").click(); }],
    ["connectors-stress", "", "connections", async () => { await board(); await page.evaluate(() => {
      const long = (i) => `claude.ai ${i} ${"A connector with a very long name ".repeat(5)}`;
      window.lk.connectors = { ok: true, account: "account", connectors: [0, 1, 2, 3].map((i) => ({ name: long(i), needsSignIn: i > 1, ...(i ? {} : { showsEmail: true }) })) };
      window.lk.alsoOn = { [long(0)]: Array.from({ length: 12 }, (_, i) => `a-long-project-name-${i}`), [long(1)]: ["x".repeat(200)] };
      window.lk.settings["1".padStart(32, "0")].allowed = ["claude.ai Gone", long(2)]; window.lk.everywhere = [long(0)];
    }); await button("Agents").click(); await button("Connections").click(); await wait(150); await button("2 more need sign-in on claude.ai").click(); }],
    ["connections-none", "", "connections", async () => { await page.evaluate(() => { window.lk.connectors = { ok: true, account: "account", connectors: [] }; window.lk.alsoOn = {}; window.lk.servers = []; window.lk.settings = {}; }); await button("Agents").click(); await button("Connections").click(); }],
    ["connections-failed", "", "connections", async () => { await page.evaluate(() => { window.lk.answers.getConnections = { ok: false, error: "Codex didn't answer." }; }); await button("Agents").click(); await button("Connections").click(); }],
    ["sign-in-needed", "", "connections", async () => { await tides("needed", "needed"); }],
    ["sign-in-row", "", "connections", row],
    ["sign-in-checking", "", "connections", async () => { await page.evaluate(() => { window.lk.answers.serverSignInStatus = () => new Promise(() => {}); }); await tides("needed", "needed"); }],
    ["sign-in", "", "connections", () => signIn()],
    ["sign-in-waiting", "", "connections", async () => { await signIn(); await button("Sign in with Claude Code").click(); }],
    ["sign-in-one-left", "", "connections", () => signIn("signedIn")],
    ["sign-in-failed", "", "connections", async () => { await signIn(); await button("Sign in with Codex").click(); await wait(); await ends("refused"); await button("Sign in with Claude Code").click(); await wait(); await ends("unfinished"); }],
    ["sign-in-reasons", "", "connections", async () => { await signIn("needed", "cant"); await button("Sign in with Claude Code").click(); await wait(); await ends("unfinished", `The server answered HTTP 500. ${"a-long-reason-".repeat(18)}`); await page.evaluate(() => { window.lk.answers.serverSignIn = { ok: false, error: "A sign-in to tide-gauges is already waiting. Finish it or cancel it first." }; }); await button("Try again with Claude Code").click(); await wait(); await button("Sign in with Claude Code").click(); await wait(); await ends("unfinished", `The server answered HTTP 500. ${"a-long-reason-".repeat(18)}`); }],
    ["sign-ins-menu", "", "connections", async () => { await tides("signedIn", "signedIn"); await button(`More for ${TIDES}`).click(); }],
    ["sign-ins-menu-found", "", "connections", async () => { await tides("signedIn", "signedIn", null); await button(`More for ${TIDES}`).click(); }],
    ["sign-out", "", "connections", async () => { await tides("signedIn", "signedIn"); await button(`More for ${TIDES}`).click(); await page.getByRole("menuitem", { name: "Sign-ins…" }).click(); }],
    ["sign-in-long", "", "connections", async () => { await page.evaluate(() => { const name = "a-name-as-long-as-lokkit-allows-it-to-be-which-is-64-characters-"; window.lk.servers = [{ name, clis: [], command: `https://${"a-very-long-host-name.".repeat(8)}example/mcp`, own: { web: true, variables: [], hasToken: false } }]; window.lk.settings["1".padStart(32, "0")].allowed = [name]; window.lk.signIns = { [`claude ${name}`]: "signedIn", [`codex ${name}`]: "needed" }; window.lk.tell({ ...window.lk.app }); }); await wait(200); await page.getByRole("button", { name: /^Sign in to a-name/ }).click(); await wait(); await button("Sign in with Codex").click(); }],
    ["defaults", "", "defaults"],
    ["builds", "", "builds"],
    ["builds-both", "", "builds", async () => { await page.evaluate(() => { window.lk.settings["1".padStart(32, "0")].testCommand = "npm test"; window.lk.answers.setTestCommand = { ok: false, error: "Lokkit couldn't save the test command." }; }); await button("Agents").click(); await button("Builds").click(); await wait(150); const field = page.getByRole("region", { name: "Test command", exact: true }).getByLabel("Command", { exact: true }); await field.fill("npm run a-long-test-script -- --reporter=dot --concurrency=4 && npm run lint && npm run typecheck && npm run build"); await field.press("Enter"); }],
    ["snippets", "", "snippets", async () => { await page.evaluate((all) => { for (const [name, text] of all) window.bump(name, text); }, SNIPPETS); await button("Agents").click(); await button("Snippets").click(); }],
    ["snippets-none", "", "snippets"],
    ["snippet", "", "snippets", () => openSnippet("review")],
    ["snippet-new", "", "snippets", () => button("New snippet").click()],
    ["snippet-guard", "", "snippets", async () => { await openSnippet("review"); await text.fill("Mine"); await button("Close settings").click(); }],
    ["snippet-conflict", "", "snippets", async () => { await openSnippet("review"); await text.fill("Mine"); await page.evaluate(() => window.bump("review", "Theirs")); await button("Save").click(); }],
  ];
  for (const [name, query, section, act] of states) {
    const wide = [];
    try {
      await page.setViewportSize({ width: 1280, height: 760 });
      await page.goto("about:blank"); await page.goto(`${index}?app&${query}`); await wait(200);
      await menu({ type: "settings", section }); await wait(150);
      if (act) { await act(); await wait(150); }
      for (const [width, height] of [[900, 560], [1280, 760], [1680, 1010]]) for (const [look, scheme, solid] of [["dark", "dark"], ["light", "light"], ["solid-dark", "dark", true], ["solid-light", "light", true]]) {
        await page.setViewportSize({ width, height }); await media(scheme, solid); await wait(150);
        if (await page.evaluate(() => [document.documentElement, ...document.querySelectorAll(".settings-body, .settings-part > *, .server-fields, .sign-ins, .row-menu:popover-open")].some((el) => el.scrollWidth > el.clientWidth + 1))) wide.push(`${width} ${look}`);
        await page.screenshot({ path: `shots/settings-${name}-${width}-${look}.png` });
      }
      out.push(`${wide.length ? "FAIL" : "PASS"} ${name}${wide.length ? `: wider than its box at ${wide.join(", ")}` : ""}`);
    } catch (error) {
      out.push(`FAIL ${name}: ${String(error).split("\n")[0]}`);
    }
  }
  return out.join("\n");
}
