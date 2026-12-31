// Onboarding (OpenProject.md "Welcome and agents", SessionPanel.md "The first message"): the agents' rows, the sign-in and
// its Cancel, the way to First run, Set up an agent over a project, the suggestions and the git notes, in the whole window
// on fixtures. Buttons are pressed with Return, so their focus can be followed. Run by run.sh; returns one PASS or FAIL line
// per check.
async page => {
  const out = [];
  const check = (name, got, want) => out.push(`${JSON.stringify(got) === JSON.stringify(want) ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(want) ? "" : ` want ${JSON.stringify(want)}`}`);
  const wait = (ms = 100) => page.waitForTimeout(ms);
  page.setDefaultTimeout(5000);
  // Not this Mac's own setting, which null would bring back.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const index = page.url().split("?")[0];
  const load = async (query) => { await page.goto("about:blank"); await page.goto(`${index}?app&${query}`); await wait(200); };
  const set = (name, value) => page.evaluate(([name, value]) => { window.lk[name] = value; }, [name, value]);
  const answer = (name, value) => page.evaluate(([name, value]) => { window.lk.answers[name] = value; }, [name, value]);
  const agent = (cli, status) => page.evaluate(([cli, status]) => { window.lk.agents[cli] = status; }, [cli, status]);
  const count = (name) => page.evaluate((name) => window.lk.count(name), name);
  const args = (name) => page.evaluate((name) => window.lk.calls.filter((c) => c.name === name).map((c) => c.args[0]), name);
  const starts = async () => (await count("startSession")) + (await count("startParts"));
  const menu = async (type) => { await page.evaluate((type) => window.lk.menu({ type }), type); await wait(); };
  const button = (name) => page.getByRole("button", { name, exact: true });
  const press = async (name, ms) => { await button(name).focus(); await page.keyboard.press("Enter"); await wait(ms); };
  // The focused element's name: a button's or field's label, else its text.
  const focus = () => page.evaluate(() => { const el = document.activeElement; return el.getAttribute("aria-label") ?? (el === document.body ? "BODY" : el.textContent.trim()); });
  const row = (cli) => page.evaluate((cli) => {
    const li = document.querySelector(`[data-agent="${cli}"]`);
    return [li.querySelector(".setup-line").textContent, [...li.querySelectorAll(".setup-agent button")].map((b) => b.textContent).join("|"), li.querySelector(".setup-help p")?.textContent ?? "", li.querySelector("code")?.textContent ?? ""];
  }, cli);
  const foot = () => page.evaluate(() => { const b = document.querySelector(".setup-foot button"); return [document.querySelector(".setup-foot span").textContent, b.textContent, b.disabled, document.querySelectorAll(".button-primary").length]; });
  const title = () => page.locator("h1").allTextContents();
  const field = page.locator('.start-conversation [contenteditable="true"]');
  const typed = () => field.evaluate((el) => el.textContent.replace(/\n$/, ""));

  // ── Welcome and agents ──
  await load("open=none&checking=claude,codex");
  await page.evaluate(() => {
    window.seen = [];
    const read = () => window.seen.push(...[...document.querySelectorAll(".setup-line")].map((el) => el.textContent));
    read();
    new MutationObserver(read).observe(document.body, { childList: true, characterData: true, subtree: true });
  });
  check("while both are checked", [await row("claude"), await row("codex"), await foot()], [["Checking…", "", "", ""], ["Checking…", "", "", ""], ["", "Continue", true, 0]]);
  await agent("claude", { signedIn: true, version: "2.1.346" }); await wait();
  await agent("codex", { signedIn: true, version: "0.151.0" }); await wait();
  check("nothing said \"Not signed in\" on the way", [...new Set(await page.evaluate(() => window.seen))], ["Checking…", "2.1.346", "0.151.0"]);
  check("both ready", await foot(), ["Nothing starts until you send a message.", "Continue", false, 1]);

  await load("open=none&signedout=claude&missing=codex");
  check("signed out, and not found", [await row("claude"), await row("codex"), await foot()], [["Not signed in", "Sign in…", "", ""], ["Not found on this Mac", "How to install", "", ""], ["Your first message needs an agent.", "Set up later", false, 1]]);
  await press("Sign in: Claude Code");
  check("signing in", [await row("claude"), await focus()], [["Finish in your browser", "Cancel", "", ""], "Cancel: Claude Code"]);
  await page.evaluate(() => window.lk.line("claude", "Opening your browser…")); await wait();
  check("the login's own line", await page.locator('[data-agent="claude"] .panel-signin-lines').textContent(), "Opening your browser…");
  await page.keyboard.press("Enter"); await wait();
  check("Cancel", [await count("cancelSignIn"), await row("claude"), await focus()], [1, ["Not signed in", "Sign in…", "", ""], "Sign in: Claude Code"]);
  await page.keyboard.press("Enter"); await wait();
  check("Sign in… again starts another", [await count("signIn"), (await row("claude"))[0]], [2, "Finish in your browser"]);
  await page.evaluate(() => window.lk.signed("claude")); await wait();
  check("signed in: the focus goes to Continue", [await page.locator('[data-agent="claude"]').textContent(), await focus(), (await foot())[1]], ["Claude CodeFound on this MacSigned in", "Continue", "Continue"]);

  await load("open=none&signedout=claude&missing=codex");
  await answer("signIn", { signedIn: false, error: "Still not signed in to Claude Code." });
  await press("Sign in: Claude Code");
  check("a sign-in that didn't finish", [(await row("claude")).slice(0, 2), await focus()], [["Still not signed in", "Sign in…"], "Sign in: Claude Code"]);
  await answer("signIn", { terminal: "claude auth login" });
  await press("Sign in: Claude Code");
  const terminal = ["Sign-in couldn't start from Lokkit", "Check again", "Run this in Terminal, then check again.", "claude auth login"];
  check("a sign-in for Terminal", [await row("claude"), await focus()], [terminal, "Check again: Claude Code"]);
  await page.keyboard.press("Enter"); await wait();
  check("still signed out: the command stays", [await row("claude"), await focus()], [["Still not signed in", ...terminal.slice(1)], "Check again: Claude Code"]);
  await agent("claude", { signedIn: true, version: "2.1.346" }); await page.keyboard.press("Enter"); await wait();
  check("signed in from Terminal", [await row("claude"), await focus()], [["2.1.346", "", "", ""], "Continue"]);

  await press("How to install Codex");
  const install = ["Hide|Check again", "Paste this into Terminal. When it finishes, check again.", "curl -fsSL https://chatgpt.com/codex/install.sh | sh"];
  check("How to install", [await row("codex"), await focus()], [["Not found on this Mac", ...install], "Hide how to install Codex"]);
  await press("Copy: Codex", 60);
  check("Copy asks by name, and says so", [await args("copyCommand"), await focus()], [["codex-install"], "Copied: Codex"]);
  await wait(1700);
  check("for a moment", await focus(), "Copy: Codex");
  await page.evaluate(() => { window.lk.delay = 300; });
  await press("Check again: Codex");
  check("while it checks", [(await row("codex"))[0], await focus(), await page.evaluate(() => [document.activeElement.getAttribute("aria-disabled"), document.activeElement.getAttribute("aria-busy")])], ["Checking…", "Check again: Codex", ["true", "true"]]);
  await page.evaluate(() => { window.lk.delay = 30; }); await wait(400);
  check("still not found", [await row("codex"), await focus()], [["Still not found", "Hide|Check again", "Lokkit looked in every folder on your shell's PATH. Run this in a new Terminal window to see if it installed.", "codex --version"], "Check again: Codex"]);
  await agent("codex", { signedIn: false }); await page.keyboard.press("Enter"); await wait();
  check("installed: its help closes, and the focus is on Sign in…", [await row("codex"), await focus()], [["Not signed in", "Sign in…", "", ""], "Sign in: Codex"]);

  // The smallest page: the 900×600 window under the strip.
  await page.setViewportSize({ width: 900, height: 560 });
  await load("open=none&signedout=claude&missing=codex");
  await answer("signIn", { signedIn: false, error: "x" });
  await button("Sign in: Claude Code").click(); await wait(10);
  await page.evaluate(() => { for (let n = 1; n < 30; n++) window.lk.line("claude", `Line ${n} from the login`); });
  await wait(); await press("How to install Codex");
  check("900×560, long: only the list scrolls, its open help is in view, and so is the footer", await page.evaluate(() => {
    const inside = (el, r = el.getBoundingClientRect()) => r.top >= 0 && r.bottom <= innerHeight;
    const list = document.querySelector(".setup-agents"), help = document.querySelector('[data-agent="codex"] .setup-help').getBoundingClientRect(), box = list.getBoundingClientRect();
    return [list.scrollHeight > list.clientHeight, help.top >= box.top - 1 && help.bottom <= box.bottom + 1, inside(document.querySelector(".setup-card")), inside(document.querySelector(".setup-foot button")), document.documentElement.scrollHeight <= innerHeight];
  }), [true, true, true, true, true]);
  await page.setViewportSize({ width: 1280, height: 800 });

  // The way on: to First run, or straight to a project.
  await load("open=none&signedout=claude,codex");
  await menu("open-project");
  check("⌘O, canceled, stays", [await count("openProject"), await title()], [1, ["Welcome to Lokkit"]]);
  await answer("openProject", { status: "error", error: "Lokkit can't open “x”: It isn't a folder.", refused: { name: "x", reason: "It isn't a folder." } });
  await menu("open-project");
  check("refused, First run says why", [await title(), await page.getByRole("alert").locator("p").allTextContents()], [["Open a project"], ["Lokkit can't open “x”", "It isn't a folder."]]);
  await load("open=none&signedout=claude,codex");
  await answer("openProject", { status: "opened", project: { path: "/project", name: "project" } });
  await menu("open-project");
  check("opened, the project shows", [await title(), await page.locator(".app").count()], [[], 1]);
  const running = () => page.evaluate(() => document.getAnimations().filter((a) => a.animationName).length);
  await load("open=none");
  await button("Continue").click(); await wait(60);
  check("Continue: the cards slide into First run, its title focused", [await running() > 0, await focus()], [true, "Open a project"]);
  await wait(700);
  check("and come to rest", await running(), 0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await load("open=none");
  await button("Continue").click(); await wait(30);
  check("Reduce Motion: it's just there", [await running(), await page.evaluate(() => getComputedStyle(document.querySelector(".first-run-words")).opacity), await title()], [0, "1", ["Open a project"]]);
  await load("empty&git=commit");
  check("and no fade on a suggestion", await page.evaluate(() => getComputedStyle(document.querySelector(".suggestion")).transitionDuration), "0s");
  await page.emulateMedia({ reducedMotion: "no-preference" });

  // ── Set up an agent, from the first message ──
  await load("empty&signedout=claude&missing=codex");
  const note = page.getByText("No agent is ready");
  const send = button("Send");
  await field.click(); await page.keyboard.type("Fix the tides");
  await page.keyboard.press("Enter"); await wait();
  check("no agent is ready: the note, and Return sends nothing", [await note.count(), await send.isDisabled(), await typed(), await starts()], [1, true, "Fix the tides", 0]);
  await press("Set up an agent", 200);
  check("Set up an agent opens the screen over the project, and checks both again", [await title(), await focus(), await page.locator(".app").isVisible(), await count("authStatus")], [["Welcome to Lokkit"], "Welcome to Lokkit", false, 4]);
  await press("Sign in: Claude Code");
  await page.evaluate(() => window.lk.signed("claude")); await wait();
  await page.keyboard.press("Enter"); await wait();
  check("signed in, then Continue: the draft is there, the field has the focus, and nothing started", [await title(), await typed(), await field.evaluate((el) => el === document.activeElement), await note.count(), await send.isDisabled(), await starts()], [[], "Fix the tides", true, 0, false, 0]);

  // Another agent is ready: the picked one's own sign-in panel, and its sign-in sends the draft once.
  await load("empty&signedout=claude");
  await page.evaluate(() => { window.lk.answers.startSession = { ok: false, error: "Claude Code isn't signed in.", signedOut: true }; });
  await page.locator(".start-conversation .agent-picker").click(); await wait();
  await page.getByRole("radio", { name: "Claude Code, Not signed in" }).press("Space"); await page.keyboard.press("Escape"); await wait();
  await field.click(); await page.keyboard.type("Fix it"); await page.keyboard.press("Enter"); await wait();
  check("with another agent ready, Send asks, and its own panel shows", [await starts(), await note.count(), await typed()], [1, 0, "Fix it"]);
  await page.getByRole("button", { name: "Sign in…" }).click(); await wait();
  await page.evaluate(() => window.lk.signed("claude")); await wait();
  check("and signing in there sends it, once", await starts(), 2);

  // A draft in another conversation, behind the screen.
  await load("signedout=claude,codex");
  await page.locator(".threads .thread").filter({ hasText: "Fix the header" }).click(); await wait();
  await page.getByRole("button", { name: "Resume" }).click(); await wait(200);
  const other = page.locator('.centre main:not([hidden]) [contenteditable="true"]');
  await other.click(); await page.keyboard.type("Not sent yet");
  await menu("new-conversation");
  await press("Set up an agent", 200);
  await button("Set up later").click(); await wait();
  await page.locator(".threads .thread").filter({ hasText: "Fix the header" }).click(); await wait();
  check("a draft in another conversation is kept", await other.evaluate((el) => el.textContent.replace(/\n$/, "")), "Not sent yet");

  // A menu command leaves the screen first, so nothing opens behind it.
  await load("empty&signedout=claude,codex");
  await press("Set up an agent", 200); await menu("new-conversation");
  check("⌘T leaves it, for the field", [await title(), await field.evaluate((el) => el === document.activeElement)], [[], true]);
  await press("Set up an agent", 200); await menu("save-snippet");
  check("Save as Snippet… leaves it, for Settings", [await title(), await page.locator(".settings h1").textContent(), await page.locator(".settings-snippet").isVisible()], [["Snippets"], "Snippets", true]);

  // ── The suggestions ──
  await load("empty");
  const caret = () => page.evaluate(() => { const s = getSelection(); return s.anchorNode.nodeType === 3 ? s.anchorOffset : -1; });
  const said = ["Explain how this project is put together, and where to start reading.", "Find one small thing worth fixing, and tell me about it before you change anything.", "plan "];
  check("three suggestions", await page.locator(".suggestion").evaluateAll((all) => all.map((el) => [...el.children].map((c) => c.textContent))), [["Explain how this project is put together", "Discuss"], ["Find one small thing worth fixing", "Discuss"], ["Plan a change", "Plan"]]);
  for (const [i, text] of said.entries()) {
    await page.locator(".suggestion").nth(i).focus(); await page.keyboard.press("Enter"); await wait(60);
    check(`suggestion ${i + 1} fills the field, with the caret at its end`, [await typed(), await field.evaluate((el) => el === document.activeElement), await caret(), await page.locator(".suggestion").count(), await starts()], [text, true, text.length, 3, 0]);
  }
  await page.keyboard.press("Enter"); await wait();
  check("\"plan\" alone isn't sent", [await send.isDisabled(), await starts(), await typed()], [true, 0, "plan "]);
  await page.keyboard.type("the tides"); await wait(60);
  check("the rows go once it's the user's own text", [await page.locator(".suggestion").count(), await send.isDisabled()], [0, false]);
  await page.evaluate(() => { window.lk.answers.startSession = { ok: false, error: "x" }; });
  await page.keyboard.press("Enter"); await wait();
  check("and Return sends it", await starts(), 1);
  await load("signedout=");
  await menu("new-conversation");
  check("none in a project with conversations", await page.locator(".suggestion").count(), 0);

  // ── The first message, with a file ──
  await load("empty");
  await answer("pickAttachments", [{ path: "/project/tides.csv", kind: "file" }]);
  await button("Attach files").click(); await wait();
  await field.click(); await page.keyboard.type("Read the tides");
  const files = () => page.locator(".start-conversation .attachment-name").allTextContents();
  const listed = () => page.locator(".threads .thread").count();
  const sent = () => page.evaluate(() => window.lk.calls.filter((c) => c.name === "startSession" || c.name === "startParts").map((c) => [c.name, c.args[1], c.args[3]]));
  const first = ["startSession", "Read the tides", ["/project/tides.csv"]];
  // Two presses before the page can draw between them, then one after it has.
  await page.evaluate(() => { window.lk.delay = 300; window.lk.answers.startSession = { ok: false, error: "No room for another agent." }; });
  await field.evaluate((el) => { for (let i = 0; i < 2; i++) el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true })); });
  await page.keyboard.press("Enter"); await wait();
  check("the first message, Return pressed again and again: one start; the text and the file stay while it's asked", [await sent(), await typed(), await files()], [[first], "Read the tides", ["tides.csv"]]);
  await page.evaluate(() => { window.lk.delay = 30; }); await wait(500);
  check("refused: the reason, the text and the file, and no conversation", [await page.locator(".start-conversation").getByRole("alert").allTextContents(), await typed(), await files(), await listed()], [["No room for another agent."], "Read the tides", ["tides.csv"], 0]);
  await answer("startSession", { ok: true, session: { id: "123e4567-e89b-42d3-a456-426614174009", cli: "claude", mode: "home", version: "1.0", expectedVersion: "1.0" } });
  await field.click(); await page.keyboard.press("Enter"); await wait(300);
  check("sent again: both go, and one conversation is listed", [await sent(), await listed()], [[first, first], 1]);
  await menu("new-conversation");
  check("and the first message's field and file are gone", [await typed(), await files()], ["", []]);

  // ── The git notes ──
  const git = () => page.evaluate(() => { const el = document.querySelector(".git-note"); return el && [el.querySelector("h3").textContent, el.querySelector("code")?.textContent ?? "", [...el.querySelectorAll(".git-note-actions button")].map((b) => b.textContent).join("|")]; });
  const notes = {
    tools: ["Builds need git", "xcode-select --install", "Check again|Not now"],
    repository: ["Builds need git", "git init", "Check again|Not now"],
    top: ["Builds run from the top folder", "", "Open tides|Not now"],
    commit: ["Builds need a first commit", "", "Check again|Not now"],
    identity: ["Git doesn't know your name yet", 'git config --global user.name "Your Name"\ngit config --global user.email "you@example.com"', "Check again|Not now"],
  };
  const shown = {};
  for (const need of Object.keys(notes)) { await load(`empty&git=${need}`); shown[need] = await git(); }
  check("each git note", shown, notes);
  for (const need of ["ready", "failed"]) { await load(`empty&git=${need}`); check(`none when the check says ${need}`, [await git(), await page.getByText("ready for Builds").count()], [null, 0]); }
  await load("git=repository");
  check("a project that opens on a conversation isn't asked about", await count("gitCheck"), 0);
  await load("empty&git=repository");
  await press("Copy: Builds need git", 60);
  check("its command is copied by name", await args("copyCommand"), ["git-init"]);
  await set("git", "commit"); await press("Check again");
  check("Check again shows the next one, its button focused", [await git(), await focus()], [notes.commit, "Check again"]);
  await page.evaluate(() => { window.lk.delay = 300; }); await page.keyboard.press("Enter"); await wait();
  check("while it checks", [await focus(), await page.evaluate(() => document.activeElement.getAttribute("aria-busy"))], ["Checking…", "true"]);
  await page.evaluate(() => { window.lk.delay = 30; }); await wait(400);
  await set("git", "ready"); await page.keyboard.press("Enter"); await wait();
  check("then it's ready, and the field has the focus", [await git(), await page.getByText("This project is ready for Builds.").count(), await field.evaluate((el) => el === document.activeElement)], [null, 1, true]);
  await load("empty&git=commit");
  await press("Not now"); await menu("new-conversation");
  check("Not now puts them away", [await git(), await count("gitCheck"), await field.evaluate((el) => el === document.activeElement)], [null, 1, true]);
  await load("empty&git=top");
  await press("Open tides");
  check("Open tides asks for the top folder, naming nothing, and the note stays", [await page.evaluate(() => window.lk.calls.filter((c) => c.name === "openTopFolder").map((c) => c.args)), await git()], [[[]], notes.top]);
  await answer("openTopFolder", { status: "error", error: "Lokkit can't open “tides”: It's your home folder." });
  await press("Open tides");
  check("a refusal shows in the window's alert", await page.locator(".app-alert").textContent(), "Lokkit can't open “tides”: It's your home folder.");
  check("and none of this started an agent", await starts(), 0);
  return out.join("\n");
}
