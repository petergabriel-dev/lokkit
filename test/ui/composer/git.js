// The Git pane and its list of branches (GitPane.md), in the whole window on fixtures (app.tsx GIT_CASES): when it asks
// for reads and checks, the list by keyboard alone, and where the focus is. Run by run.sh; returns one PASS or FAIL line
// per check.
async page => {
  const out = [];
  const check = (name, got, want) => out.push(`${JSON.stringify(got) === JSON.stringify(want) ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(want) ? "" : ` want ${JSON.stringify(want)}`}`);
  const wait = (ms = 100) => page.waitForTimeout(ms);
  page.setDefaultTimeout(5000);
  const index = page.url().split("?")[0];
  const load = async (query) => { await page.goto("about:blank"); await page.goto(`${index}?app&${query}`); await wait(200); };
  const list = page.locator(".branch-list:popover-open");
  const key = async (name) => { await page.keyboard.press(name); await wait(); };
  const type = async (text) => { await page.keyboard.type(text); await wait(150); };
  const calls = (...names) => page.evaluate((names) => window.lk.calls.splice(0).filter((c) => names.includes(c.name)).map((c) => [c.name, ...c.args]), names);
  const focused = () => page.evaluate(() => { const el = document.activeElement; return el.ariaLabel || el.placeholder || el.textContent.trim().slice(0, 40) || el.tagName; });
  /** Each group in sight: its name, then its rows' names. */
  const groups = () => page.evaluate(() => [...document.querySelectorAll(".branch-group")].map((g) => [g.firstElementChild.textContent, ...[...g.querySelectorAll(".branch-name")].map((n) => n.textContent)]));
  const foot = () => page.evaluate(() => [document.querySelector(".branch-foot p").textContent, document.querySelector(".branch-foot button").textContent]);
  /** A change in the folder, as the server sends it. */
  const change = async (git) => { await page.evaluate((git) => { window.lk.state.git = { ...window.lk.state.git, ...git }; window.lk.push(); }, git); await wait(150); };
  const RECENT = ["Recent", "main", "map-tiles", "harbor-notes", "pricing-page", "station-search"], REMOTE = ["On GitHub only", "tide-chart-ios", "offline-maps"], FOLDED = ["Already in main5"];

  await page.setViewportSize({ width: 1280, height: 800 });
  await load("pane");
  check("the page asks for a read and a check when the project opens", await calls("gitView", "gitFetch"), [["gitView"], ["gitFetch", false]]);
  // By keyboard alone. The pane is the page's first stop, before Conversations.
  await key("Tab");
  check("Tab goes to the branch first", await focused(), "Branch: main");
  await key("Enter");
  check("it opens with the focus in the field, and asks for a check nobody pressed for", [await list.count(), await focused(), await page.locator(".git-branch").getAttribute("aria-expanded"), await calls("gitBranches", "gitFetch")], [1, "Find or create a branch", "true", [["gitBranches", ""], ["gitFetch", false]]]);
  check("the groups, the last one folded", await groups(), [RECENT, REMOTE, FOLDED]);
  check("a dialog named Branches, the current branch marked", [await page.getByRole("dialog", { name: "Branches" }).count(), await page.locator(".branch-row[aria-current=true]").textContent()], [1, "mainToday"]);
  await type("ti");
  check("a search opens the fold", await groups(), [["Recent", "map-tiles", "station-search"], ["On GitHub only", "tide-chart-ios"], ["Already in main1", "tide-icons"]]);
  await type("zz");
  check("nothing matches, so it can be made", [await groups(), await page.locator(".branch-note").textContent(), await page.locator(".branch-create").textContent()], [[], "", "Create “tizz”From main. Your uncommitted files come along."]);
  for (let i = 0; i < 4; i++) await page.keyboard.press("Backspace");
  await wait(150);
  check("cleared, everything is back and folded", await groups(), [RECENT, REMOTE, FOLDED]);
  await key("Tab");
  check("Tab goes to the fold", await focused(), "Already in main5");
  await key("Space");
  check("Space unfolds it, and it keeps the focus", [(await groups())[2], await focused()], [["Already in main5", "old-header", "fix-login", "tide-icons", "new-footer", "first-map"], "Already in main5"]);
  await key("Enter");
  check("Return folds it", (await groups())[2], FOLDED);
  await key("Tab");
  check("then to the foot", [await focused(), await foot()], ["Check now", ["Checked GitHub 2 min ago", "Check now"]]);
  await calls();
  await key("Enter");
  check("Check now asks for one, says so, and the button keeps the focus", [await calls("gitFetch", "gitCancel"), await foot(), await focused()], [[["gitFetch", true]], ["Checking GitHub…", "Cancel"], "Cancel"]);
  await key("Enter");
  check("Cancel ends it", [await calls("gitFetch", "gitCancel"), await foot(), await focused()], [[["gitCancel"]], ["Couldn't check GitHub", "Check now"], "Check now"]);
  await change({ check: { at: new Date().toISOString() }, behind: 3 });
  check("a check that worked: just now, and the list is read again", [await foot(), await calls("gitBranches"), await page.locator(".git-counts").textContent()], [["Checked GitHub just now", "Check now"], [["gitBranches", ""]], "3 uncommittedPull 3"]);
  await key("Escape");
  check("Escape closes only the list, and the focus is on the branch", [await list.count(), await focused(), await page.locator(".git-branch").getAttribute("aria-expanded"), await calls("stop")], [0, "Branch: main", "false", []]);
  await key("Tab");
  check("Tab goes on to the files", await focused(), "3 uncommitted files");
  await key("Tab");
  check("then to the push or the pull", await focused(), "Pull 3 commits from GitHub");
  await key("Tab");
  check("then to Conversations", await focused(), "New conversation");
  await page.evaluate(() => window.lk.menu({ type: "focus-threads" })); await wait();
  check("F6 goes to the conversations", await page.evaluate(() => document.activeElement.classList.contains("thread")), true);

  // By pointer.
  await page.locator(".git-branch").click(); await wait(150);
  await page.getByRole("button", { name: "Check now" }).dblclick(); await wait(150);
  check("a double click on Check now doesn't cancel it", await foot(), ["Checking GitHub…", "Cancel"]);
  await page.locator(".branch-row", { hasText: "pricing-page" }).click(); await wait();
  check("a click on a branch open elsewhere does nothing", [await list.count(), await calls("gitSwitch")], [1, []]);
  await page.mouse.click(1000, 400); await wait();
  check("a click outside closes it", await list.count(), 0);

  // What changes while the list is open.
  await load("pane"); await page.locator(".git-branch").click(); await wait(150); await calls();
  await page.evaluate(() => {
    // The older text's answer comes last.
    const answer = (name, ms) => new Promise((done) => setTimeout(() => done({ ok: true, base: "main", recent: { rows: [{ name, at: new Date().toISOString() }], total: 1 }, remote: { rows: [], total: 0 }, merged: { rows: [], total: 0 } }), ms));
    window.lk.answers.gitBranches = (query) => answer(`old ${query}`, 400);
  });
  await page.keyboard.type("a"); await wait(60);
  await page.evaluate(() => { window.lk.answers.gitBranches = async (query) => ({ ok: true, base: "main", recent: { rows: [{ name: `new ${query}`, at: new Date().toISOString() }], total: 1 }, remote: { rows: [], total: 0 }, merged: { rows: [], total: 0 } }); });
  await page.keyboard.type("b"); await wait(700);
  check("a late answer to an older text is ignored", [await groups(), (await calls("gitBranches")).map((c) => c[1])], [[["Recent", "new ab"]], ["a", "ab"]]);
  await load("pane"); await page.locator(".git-branch").click(); await wait(150); await calls();
  await change({ files: 4 });
  check("another file doesn't read the list again", await calls("gitBranches"), []);
  await change({ branch: "map-tiles" });
  check("another branch does", [await calls("gitBranches"), await list.count()], [[["gitBranches", ""]], 1]);
  await page.evaluate(() => { window.lk.answers.gitBranches = { ok: false, error: "Couldn't list the branches." }; });
  await change({ head: "b".repeat(40) });
  check("a failure says so, with the field and the foot in place", [await page.locator(".branch-groups").textContent(), await page.locator(".branch-find input").count(), await page.locator(".branch-foot").count()], ["Couldn't list the branches.Try again", 1, 1]);
  await page.locator(".branch-retry").press("Enter"); await wait(150);
  check("Try again reads it, and the focus goes to the field", [await groups(), await focused()], [[RECENT, REMOTE, FOLDED], "Find or create a branch"]);
  await change({ busy: "merge" });
  check("a merge that begins elsewhere closes the list, and the focus stays in the pane", [await page.locator(".branch-list").count(), await page.locator(".git-pane").textContent(), await focused()], [0, "map-tilesMerge in progress", "Git"]);
  await load("pane=alone"); await page.locator(".git-branch").click(); await wait(150);
  check("without a remote there is no foot", [await list.count(), await page.locator(".branch-foot").count()], [1, 0]);

  // Not read, and Try again.
  await load("pane=unread");
  check("not read: never an old branch", await page.locator(".git-pane").textContent(), "Couldn't read git here.Try again");
  await calls();
  await page.evaluate(() => { window.lk.answers.gitView = () => { window.lk.state.git = { branch: "main", head: "a".repeat(40), files: 0 }; window.lk.push(); return { ok: true }; }; });
  await page.getByRole("button", { name: "Try again" }).press("Enter"); await wait(150);
  check("Try again asks for a read, and the focus goes to the branch", [await calls("gitView"), await focused()], [[["gitView"]], "Branch: main"]);

  // Picking and creating, by keyboard alone. `ask` is what the fixture's switch was asked for.
  const asked = async () => (await calls("gitSwitch")).map(([, { to, how, from, yes, commit }]) => [to, how, from, ...(yes ? ["yes"] : []), ...(commit ? [commit.message, commit.print] : [])]);
  const entered = () => page.evaluate(() => document.querySelector(".branch-row[data-enter] .branch-name")?.textContent ?? null);
  const opened = async (query = "pane") => { await load(query); await key("Tab"); await key("Enter"); await calls(); };
  const branch = () => page.locator(".git-name").textContent();
  await opened();
  await key("Enter");
  check("Enter in an empty field does nothing", [await list.count(), await entered(), await asked()], [1, null, []]);
  const path = [];
  for (const k of ["ArrowUp", "ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown"]) { await key(k); path.push(await page.evaluate(() => document.activeElement.querySelector(".branch-name")?.textContent ?? document.activeElement.tagName)); }
  check("Down goes from the field through the rows, past the muted ones", path, ["INPUT", "main", "map-tiles", "harbor-notes", "tide-chart-ios"]);
  for (let i = 0; i < 4; i++) await key("ArrowUp");
  check("Up goes back to the field", await focused(), "Find or create a branch");
  await key("ArrowDown"); await key("Tab");
  check("Tab from a row goes to the fold", await focused(), "Already in main5");
  await key("Shift+Tab"); await key("ArrowDown"); await key("Enter");
  check("picking the current branch only closes the list", [await list.count(), await focused(), await asked()], [0, "Branch: main", []]);
  await key("Enter"); await type("map"); check("the row that Enter takes is marked", await entered(), "map-tiles");
  await key("Enter"); await wait();
  check("search and Enter: the list closes, the folder switches, and the focus is on the branch", [await list.count(), await asked(), await branch(), await focused()], [0, [["map-tiles", "here", "main"]], "map-tiles", "Branch: map-tiles"]);
  await key("Enter"); await type("tide chart");
  check("a match goes before a new branch", [await entered(), await page.locator(".branch-create .branch-name").textContent()], ["tide-chart-ios", "Create “tide-chart”"]);
  await page.screenshot({ path: "shots/git-create.png" });
  await key("Enter"); await wait();
  check("a branch on GitHub only", await asked(), [["tide-chart-ios", "remote", "map-tiles"]]);
  await key("Enter"); await type("tide chart"); await key("ArrowDown"); check("Down goes to the create row first", (await focused()).startsWith("Create “tide-chart”"), true);
  await key("Enter"); await wait();
  check("a new branch, with dashes for its spaces", [await asked(), await focused()], [[["tide-chart", "new", "tide-chart-ios"]], "Branch: tide-chart"]);
  await opened(); await type("Pricing Page");
  check("a refused name: the reason, and Enter does nothing", [await page.getByRole("alert").textContent(), await entered()], ["There is already a branch named pricing-page.", null]);
  await page.screenshot({ path: "shots/git-refused.png" });
  await key("Enter"); check("  the list stays", [await list.count(), await asked()], [1, []]);
  await opened(); await type("station-search"); await key("Enter");
  check("a muted row is never taken by Enter", [await list.count(), await asked()], [1, []]);
  await key("Escape"); check("Escape: the focus is on the branch", [await list.count(), await focused()], [0, "Branch: main"]);
  await opened(); await type("ma");
  await page.evaluate(() => { window.lk.answers.gitBranches = () => new Promise(() => {}); });
  await type("p"); await key("Enter");
  check("Enter does nothing before the answer to the text is there", [await list.count(), await asked()], [1, []]);
  await opened(); await type("map");
  await page.evaluate(() => document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true }))); await wait();
  check("nor while a text is composed", [await list.count(), await asked()], [1, []]);

  /** The next switch waits for Launch 2.4: window.ends(result) ends it as the server does. */
  const waits = (holder = { thread: "t", name: "Launch 2.4" }) => page.evaluate((holder) => {
    window.lk.answers.gitSwitch = ({ to, how, commit }) => new Promise((done) => {
      const { state } = window.lk;
      state.git.switching = { to, isNew: how === "new", commits: Boolean(commit), waits: true };
      state.checkout = { holder, waiting: [], merges: [] };
      window.ends = (result, git = {}) => { delete state.git.switching; delete state.checkout; Object.assign(state.git, git); window.lk.push(); done(result); };
      window.lk.push();
    });
  }, holder);
  const block = () => page.locator(".git-pane").evaluate((pane) => pane.querySelector(".git-wait, .git-alert")?.textContent ?? null);
  await opened(); await waits(); await type("map"); await key("Enter"); await wait(150);
  check("a switch that waits: for whom, with Cancel, and the focus on the branch", [await block(), await focused(), await page.locator(".git-counts").count()], ["Switching to map-tiles when Launch 2.4 stops editing.Cancel", "Branch: main", 0]);
  await page.screenshot({ path: "shots/git-waits.png" });
  await key("Enter"); check("  the branch button still opens the list", await list.count(), 1); await key("Escape");
  await page.evaluate(() => { window.lk.answers.cancelSwitchWait = () => { window.ends({ ok: false, error: "Canceled.", canceled: true }); return true; }; });
  await key("Tab"); check("  Tab goes to Cancel", await focused(), "Cancel");
  await key("Enter"); await wait();
  check("Cancel ends it: the counts are back, nothing is said, and the focus is on the branch", [await calls("cancelSwitchWait"), await block(), await page.locator(".git-counts").textContent(), await focused()], [[["cancelSwitchWait"]], null, "3 uncommittedPush 2", "Branch: main"]);
  await calls(); await waits(); await key("Enter"); await type("tide-chart-x"); await key("Enter"); await wait(150);
  check("a new branch waits too", await block(), "Creating tide-chart-x when Launch 2.4 stops editing.Cancel");
  await page.evaluate(() => { window.lk.state.git.switching.waits = false; window.lk.push(); }); await wait();
  check("it runs: the branch is plain text, and the pane has the focus", [await page.locator(".git-pane").textContent(), await focused()], ["mainSwitching to tide-chart-x…", "Git"]);
  await page.evaluate(() => window.ends({ ok: true, switched: { along: 3 } }, { branch: "tide-chart-x" })); await wait();
  check("it is done: the focus is on the branch again", [await branch(), await focused(), await block()], ["tide-chart-x", "Branch: tide-chart-x", null]);

  // What turned up while it waited is an alert, never a dialog; Try again starts at the first check.
  const dialog = page.locator("dialog.switch-dialog[open]");
  const FILES = { ok: false, ask: { to: "map-tiles", how: "here", files: [{ path: "src/alerts/copy.ts", diff: "@@ -1 +1 @@\n-a\n+b" }], total: 1, others: 2, print: "a".repeat(64) } };
  const WORK = { ok: false, ask: { to: "map-tiles", how: "here", work: [{ kind: "build", title: "Quiet hours", state: "", done: 2, total: 5 }], along: 3 } };
  await opened(); await waits(); await type("map"); await key("Enter"); await wait(150);
  await page.evaluate((files) => window.ends({ ...files, waited: true }), FILES); await wait();
  check("files that turned up while it waited: an alert, no dialog, and the focus stays", [await block(), await dialog.count(), await focused()], ["Nothing was switched: files on main are in the way of map-tiles.Try againClose", 0, "Branch: main"]);
  await page.screenshot({ path: "shots/git-alert.png" });
  await calls(); await page.evaluate((files) => { window.lk.answers.gitSwitch = files; }, FILES);
  for (let i = 0; i < 3; i++) await key("Tab");
  await key("Enter"); await wait();
  check("Try again: the same switch from the first check, which now asks in a dialog", [await asked(), await dialog.count(), await block(), await focused()], [[["map-tiles", "here", "main"]], 1, null, "INPUT"]);
  await key("Escape");
  check("Escape closes the dialog: the button is gone, so the focus is on the branch", [await dialog.count(), await focused(), await asked()], [0, "Branch: main", []]);
  await page.evaluate((error) => { window.lk.answers.gitSwitch = { ok: false, error }; }, "git couldn't switch: the disk is full.");
  await key("Enter"); await type("map"); await key("Enter"); await wait();
  check("a refusal is an alert", [await block(), await focused()], ["git couldn't switch: the disk is full.Try againClose", "Branch: main"]);
  for (let i = 0; i < 4; i++) await key("Tab");
  await key("Enter");
  check("Close closes it, and the focus is on the branch", [await block(), await focused()], [null, "Branch: main"]);

  // Both dialogs, by keyboard.
  await calls(); await page.evaluate((files) => { window.lk.answers.gitSwitch = files; }, FILES);
  await key("Enter"); await type("map"); await key("Enter"); await wait();
  check("files in the way: the dialog, the focus in its message", [await list.count(), await dialog.locator(".dialog-title").textContent(), await focused()], [0, "Commit before you switch to map-tiles", "INPUT"]);
  await page.evaluate((work) => { window.lk.answers.gitSwitch = { ...work, ask: { ...work.ask, committed: 1 } }; }, WORK);
  await type("Fix the tide alert"); await key("Enter"); await wait();
  check("Enter commits, and the open work is asked about next", [await asked(), await dialog.locator(".dialog-title").textContent(), await focused(), (await dialog.locator(".switch-words").textContent()).startsWith("Committed on main. ")], [[["map-tiles", "here", "main"], ["map-tiles", "here", "main", "Fix the tide alert", "a".repeat(64)]], "Switch to map-tiles?", "Stay on main", true]);
  await key("Tab"); await key("Enter"); await wait();
  check("Switch: the folder is on the branch, and the focus on its button", [await asked(), await dialog.count(), await branch(), await focused()], [[["map-tiles", "here", "main", "yes"]], 0, "map-tiles", "Branch: map-tiles"]);
  await page.evaluate((work) => { window.lk.answers.gitSwitch = { ...work, ask: { ...work.ask, to: "harbor-notes" } }; }, WORK);
  await key("Enter"); await type("harbor"); await key("Enter"); await wait(); await key("Enter"); await wait();
  check("Stay changes nothing", [await dialog.count(), await branch(), await focused()], [0, "map-tiles", "Branch: map-tiles"]);
  await page.evaluate((work) => { window.lk.answers.gitSwitch = { ...work, ask: { ...work.ask, to: "harbor-notes" } }; }, WORK);
  await key("Enter"); await type("harbor"); await key("Enter"); await wait();
  await waits({ lokkit: "merge" }); await key("Tab"); await key("Enter"); await wait(150);
  check("a dialog's button whose switch has to wait closes the dialog, and the pane says so", [await dialog.count(), await block(), await focused()], [0, "Switching to harbor-notes when Lokkit has merged a Build.Cancel", "Branch: map-tiles"]);

  // The files panel, by keyboard alone.
  const panel = page.locator(".git-panel:popover-open"), field = panel.locator(".dialog-input");
  const ticks = () => panel.locator("input[type=checkbox]").evaluateAll((all) => all.map((el) => [el.ariaLabel.slice(7), el.checked, el.disabled]));
  const says = () => page.locator(".git-pane > div[role=status], .git-pane [role=status]").first().textContent();
  const sent = async () => (await calls("gitCommit")).map(([, { files, message, push, ...rest }]) => [files.map((file) => file.path), message, push === true, rest]);
  const AT = { branch: "main", head: await page.evaluate(() => window.lk.gitCases.main.head) };
  const toFiles = async (query = "pane") => { await load(query); await calls(); await key("Tab"); await key("Tab"); await key("Enter"); await wait(); };
  const ALL = [["docs/alerts.md", true, false], ["src/alerts/copy.ts", true, false], ["src/map/tiles.ts", true, false]];
  await toFiles();
  check("3 uncommitted opens its panel: every file ticked, and the focus in the message", [await page.getByRole("dialog", { name: "Uncommitted on main" }).count(), await ticks(), await focused(), await page.locator(".git-counts button").first().getAttribute("aria-expanded"), await calls("gitFiles")], [1, ALL, "INPUT", "true", [["gitFiles"]]]);
  await page.screenshot({ path: "shots/git-files.png" });
  await key("Enter");
  check("Enter without a message does nothing", [await sent(), await panel.count()], [[], 1]);
  await type("Keep more map tiles");
  await key("Shift+Tab"); await key("Shift+Tab");
  check("back to the last file's row", await page.evaluate(() => document.activeElement.className), "preview-line");
  await key("Enter");
  check("Enter opens its changes", [await panel.locator(".diff-l").count(), await sent()], [3, []]);
  await page.screenshot({ path: "shots/git-files-open.png" });
  await key("Shift+Tab"); await key("Space");
  check("Space unticks it, and the button counts", [(await ticks())[2], await focused(), await panel.locator("button[type=submit]").textContent()], [["src/map/tiles.ts", false, false], "Commit src/map/tiles.ts", "Commit 2 files"]);
  await change({ files: 4 });
  check("another file: the list is read again, a tick stays off, and the focus stays", [await calls("gitFiles"), (await ticks())[2], await focused()], [[["gitFiles"]], ["src/map/tiles.ts", false, false], "Commit src/map/tiles.ts"]);
  await page.evaluate(() => { const { files } = window.lk.files; files[0].print = "b".repeat(64); files.push({ path: "zebra.txt", print: "a".repeat(64), word: "empty" }); window.lk.state.checkout = { holder: { thread: "t", name: "Launch 2.4" }, waiting: [], merges: [] }; files[1].editing = "Launch 2.4"; window.lk.push(); }); await wait(150);
  check("a conversation that edits: read again; its file, a changed one and a new one aren't ticked", [await calls("gitFiles"), await ticks(), await panel.locator(".files-by").allTextContents()], [[["gitFiles"]], [["docs/alerts.md", false, false], ["src/alerts/copy.ts", false, true], ["src/map/tiles.ts", false, false], ["zebra.txt", false, false]], ["Launch 2.4 is editing this. You can commit it when it's done."]]);
  await key("Space"); await field.focus();
  await page.evaluate(() => { window.lk.answers.gitCommit = { ok: false, moved: true, error: "Nothing was committed: files changed since you opened this. Check them, then press Commit again." }; });
  await key("Enter"); await wait();
  const [press, reads] = await page.evaluate(() => { const all = window.lk.calls.splice(0); return [all.filter((c) => c.name === "gitCommit").map((c) => { const { files, message, push, ...rest } = c.args[0]; return [files.map((file) => file.path), message, push === true, rest]; }), all.filter((c) => c.name === "gitFiles").map((c) => [c.name])]; });
  check("a refusal: said above the buttons, the message kept, the list read again, and the focus stays", [press, await panel.getByRole("alert").textContent(), await field.inputValue(), reads, await focused()], [[[["src/map/tiles.ts"], "Keep more map tiles", false, AT]], "Nothing was committed: files changed since you opened this. Check them, then press Commit again.", "Keep more map tiles", [["gitFiles"]], "INPUT"]);
  await page.screenshot({ path: "shots/git-files-refused.png" });
  await key("Escape");
  check("Escape closes it, and the focus is on its button", [await panel.count(), await focused(), await block()], [0, "4 uncommitted files", null]);
  await key("Enter"); await wait();
  check("opened again: the message is still there, the refusal isn't", [await field.inputValue(), await panel.getByRole("alert").count()], ["Keep more map tiles", 0]);

  /** The next commit waits for Launch 2.4: window.ends(result) ends it as the server does. */
  const commitWaits = () => page.evaluate(() => {
    window.lk.answers.gitCommit = ({ files }) => new Promise((done) => {
      const { state } = window.lk;
      state.git.working = { doing: "commit", count: files.length, waits: true };
      state.checkout = { holder: { thread: "t", name: "Launch 2.4" }, waiting: [], merges: [] };
      window.ends = (result, git = {}) => { delete state.git.working; delete state.checkout; Object.assign(state.git, git); window.lk.push(); done(result); };
      window.lk.push();
    });
  });
  await toFiles(); await commitWaits(); await type("Fix the alert"); await key("Enter"); await wait(150);
  check("a commit that waits: the panel closes, and the pane says for whom, with Cancel", [await panel.count(), await block(), (await sent())[0].slice(0, 3), await page.evaluate(() => document.activeElement.closest(".git-pane") !== null)], [0, "Committing 3 files when Launch 2.4 stops editing.Cancel", [["docs/alerts.md", "src/alerts/copy.ts", "src/map/tiles.ts"], "Fix the alert", false], true]);
  await page.screenshot({ path: "shots/git-commit-waits.png" });
  await page.evaluate(() => { window.lk.answers.cancelGitWait = () => { window.ends({ ok: false, error: "Canceled.", canceled: true }); return true; }; });
  await key("Tab"); check("  Tab goes to Cancel", await focused(), "Cancel");
  await key("Enter"); await wait();
  check("Cancel ends it: the counts are back, and nothing is said", [await calls("cancelGitWait"), await block(), await page.locator(".git-counts").textContent(), await focused()], [[["cancelGitWait", "commit"]], null, "3 uncommittedPush 2", "Branch: main"]);
  await commitWaits(); await key("Tab"); await key("Enter"); await wait(); await key("Enter"); await wait(150);
  await page.evaluate(() => { const { working } = window.lk.state.git; working.waits = false; window.lk.push(); }); await wait();
  check("it runs: the row says so", await page.locator(".git-pane .git-work").textContent(), "Committing 3 files…");
  await page.evaluate(() => window.ends({ ok: false, waited: true, moved: true, error: "Nothing was committed: files changed since you opened this. Check them, then press Commit again." })); await wait();
  check("refused after a wait: an alert, and nothing opens", [await panel.count(), await block()], [0, "Nothing was committed: files changed since you opened this. Check them, then press Commit again.Show filesClose"]);
  await page.screenshot({ path: "shots/git-commit-alert.png" });
  await page.getByRole("button", { name: "Show files" }).focus(); await key("Enter"); await wait();
  check("Show files opens the panel with the message, and the alert goes", [await panel.count(), await field.inputValue(), await block(), await focused()], [1, "Fix the alert", null, "INPUT"]);
  await key("Escape"); check("  Escape: the focus is on the pane's button", await focused(), "3 uncommitted files");
  await page.evaluate(() => { delete window.lk.answers.gitCommit; });
  await key("Enter"); await wait(); await calls(); await key("Tab"); await key("Enter"); await wait(150);
  check("Commit and push: the panel closes, what worked is announced, and the focus stays in the pane", [(await sent())[0].slice(0, 3), await panel.count(), await page.locator(".git-counts").textContent(), await says(), await focused(), await block()], [[["docs/alerts.md", "src/alerts/copy.ts", "src/map/tiles.ts"], "Fix the alert", true], 0, "Nothing to commit", "Committed 3 files. Pushed 1 commit to GitHub", "Branch: main", null]);
  await toFiles("pane=alone"); check("without a remote there is no Commit and push", await panel.locator(".git-panel-actions button").allTextContents(), ["Commit 3 files"]);
  await change({ busy: "merge" }); check("a merge that begins elsewhere closes the panel, and the focus stays in the pane", [await panel.count(), await focused()], [0, "Git"]);
  await load("pane"); await page.evaluate(() => { window.lk.answers.gitFiles = { ok: false, error: "Couldn't read the files." }; });
  await key("Tab"); await key("Tab"); await key("Enter"); await wait(150);
  check("not read: Try again has the focus", [await panel.locator(".git-panel-body").textContent(), await focused()], ["Couldn't read the files.Try again", "Try again"]);
  await page.screenshot({ path: "shots/git-files-failed.png" });
  await page.evaluate(() => { delete window.lk.answers.gitFiles; }); await key("Enter"); await wait(150);
  check("  it reads them, and the focus is in the message", [(await ticks()).length, await focused()], [3, "INPUT"]);
  await page.evaluate(() => window.lk.menu({ type: "toggle-threads" })); await wait(); await page.evaluate(() => window.lk.menu({ type: "toggle-threads" })); await wait();
  check("hidden with the left column, it doesn't come back by itself", [await page.locator(".git-pane").count(), await panel.count()], [1, 0]);
  await page.locator(".git-counts button").first().click(); await wait(); await page.locator(".git-counts button").first().click(); await wait();
  check("a click on its button closes it", await panel.count(), 0);
  await page.locator(".git-counts button").first().click(); await wait(); await page.locator(".git-branch").click(); await wait();
  check("the branches take its place", [await panel.count(), await list.count()], [0, 1]);
  await page.mouse.click(1000, 400); await wait();
  for (const [width, height] of [[900, 600], [1280, 800], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await load("pane"); await page.locator(".git-counts button").first().click(); await wait(150);
    const [pane, box] = [await page.locator(".git-pane").boundingBox(), await panel.boundingBox()];
    check(`${width}×${height}: the files panel is 520 px wide, under the pane, whole, with no sideways scroll`, [box.x === pane.x, box.y - pane.y - pane.height, box.width, box.y + box.height <= height, await page.locator(".git-panel-body").first().evaluate((el) => el.scrollWidth <= el.clientWidth), await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)], [true, 4, 520, true, true, true]);
    await page.screenshot({ path: `shots/git-files-${width}.png` });
  }

  // The push and pull panel, by keyboard alone.
  const title = () => panel.locator(".git-panel-title").textContent(), foot2 = () => panel.locator(".git-panel-actions button").allTextContents();
  const toSync = async (query = "pane", more) => { await load(query); if (more) await page.evaluate((more) => Object.assign(window.lk.more, more), more); await page.locator(".git-counts button").last().focus(); await calls(); await key("Enter"); await wait(); };
  /** The next push or pull runs until window.ends(result) ends it as the server does; or it waits for Launch 2.4. */
  const runs = (doing, waits = false) => page.evaluate(([doing, waits]) => {
    const { state, answers } = window.lk;
    answers[doing === "push" ? "gitPush" : "gitPull"] = () => new Promise((done) => {
      state.git.working = { doing, count: doing === "push" ? 2 : 3, waits };
      if (waits) state.checkout = { holder: { thread: "t", name: "Launch 2.4" }, waiting: [], merges: [] };
      window.ends = (result, git = {}) => { delete state.git.working; delete state.checkout; Object.assign(state.git, git); window.lk.push(); done(result); };
      window.lk.push();
    });
  }, [doing, waits]);
  const ends = async (result, git) => { await page.evaluate(([result, git]) => window.ends(result, git), [result, git]); await wait(150); };
  const button2 = () => page.locator(".git-counts button").last().getAttribute("aria-label");
  const NO = { ok: false, error: "GitHub refused the push. Nothing was sent.", said: { text: "git@github.com: Permission denied (publickey).", signIn: true } };
  await toSync();
  check("Push 2 opens its panel with the commits, and the focus on its button", [await page.getByRole("dialog", { name: "Push main to GitHub" }).count(), await panel.locator(".sync-commits li").allTextContents(), await focused(), await calls("gitCommits")], [1, ["a41c3f8Write the 2.4 changelog", "7be90d2Show the town next to each station"], "Push 2 commits", [["gitCommits", "push"]]]);
  await page.screenshot({ path: "shots/git-push.png" });
  await key("Shift+Tab"); await key("Enter");
  check("Cancel closes it, and the focus is on its button", [await panel.count(), await focused(), await calls("gitPush", "gitCancel")], [0, "Push 2 commits to GitHub", []]);
  await key("Enter"); await wait(); await key("Enter"); await wait(150);
  check("Push: sent as it was shown; the panel closes, it is announced, and the focus stays in the pane", [await calls("gitPush"), await panel.count(), await says(), await page.locator(".git-counts").textContent(), await focused(), await block()], [[["gitPush", AT]], 0, "Pushed 2 commits to GitHub", "3 uncommitted", "Branch: main", null]);

  await toSync(); await runs("push"); await key("Enter"); await wait();
  check("while it runs: said on the button, which keeps the focus, and Cancel is there", [await foot2(), await focused(), await says(), await button2()], [["Cancel", "Pushing…"], "Pushing…", "Pushing…", "Pushing to GitHub"]);
  await page.screenshot({ path: "shots/git-pushing.png" });
  await key("Enter"); await key("Escape");
  check("Escape closes the panel and ends nothing: the loader is in the pane, and has the focus", [await panel.count(), await focused(), await page.locator(".git-counts button").last().textContent(), await calls("gitPush", "gitCancel")], [0, "Pushing to GitHub", "Pushing…", [["gitPush", AT]]]);
  await key("Enter"); await wait();
  check("it opens the panel again, where Cancel is", [await title(), await foot2(), await focused()], ["Push main to GitHub", ["Cancel", "Pushing…"], "Pushing…"]);
  await page.evaluate(() => { window.lk.answers.gitCancel = () => { window.ends({ ok: false, error: "Canceled.", canceled: true }); return { ok: true }; }; });
  await key("Shift+Tab"); await key("Enter"); await wait();
  check("Cancel ends it, and the commits are there again", [await calls("gitCancel"), await foot2(), await focused(), await panel.getByRole("alert").count()], [[["gitCancel"]], ["Cancel", "Push 2 commits"], "Cancel", 0]);
  await runs("push"); await key("Tab"); await key("Enter"); await wait(); await key("Escape"); await ends(NO);
  check("a refusal with the panel closed: an alert, and nothing opens", [await panel.count(), await block()], [0, "GitHub refused the push. Nothing was sent.Try againClose"]);
  await page.locator(".git-alert button").first().focus(); await key("Enter"); await wait();
  check("Try again opens the push, and the alert goes", [await title(), await block(), await focused(), await calls("gitPush")], ["Push main to GitHub", null, "Push 2 commits", [["gitPush", AT]]]);
  await page.evaluate((no) => { window.lk.answers.gitPush = no; }, NO); await key("Enter"); await wait();
  check("a refusal in the panel: what happened, the sign-in, git's words, and the focus on Try again", [await panel.getByRole("alert").locator("p").allTextContents(), await foot2(), await focused()], [["GitHub refused the push. Nothing was sent.", "Lokkit uses the GitHub sign-in that git has on this Mac. Git said:", "git@github.com: Permission denied (publickey)."], ["Close", "Try again"], "Try again"]);
  await page.screenshot({ path: "shots/git-push-refused.png" });
  await calls(); await page.evaluate(() => { window.lk.answers.gitPush = { ok: false, behind: true }; window.lk.state.git.behind = 3; });
  await key("Enter"); await wait(200);
  check("the remote has new commits: the same panel shows the pull, and the focus is on its button", [await calls("gitPush", "gitCommits"), await title(), await panel.locator(".git-panel-body p").allTextContents(), await panel.locator(".sync-commits li").count(), await focused()], [[["gitPush", AT], ["gitCommits", "pull"]], "Pull into main", ["New on GitHub", "You also have 2 commits that GitHub doesn't. Lokkit merges the two. If they clash, nothing changes and you see which files."], 3, "Pull 3 commits"]);
  await page.screenshot({ path: "shots/git-pull.png" });
  await key("Enter"); await wait(150);
  check("Pull: the panel closes, and it is announced", [await calls("gitPull"), await panel.count(), await says(), await focused()], [[["gitPull", { branch: "main" }]], 0, "Pulled 3 commits from GitHub", "Push 2 commits to GitHub"]);

  // A clash, what Lokkit can't push, a new branch, and what can't be read.
  await toSync("pane=pull"); await page.evaluate(() => { window.lk.answers.gitPull = { ok: false, clash: { files: ["src/alerts/copy.ts"], total: 1 } }; }); await key("Enter"); await wait();
  const CAN = "The conversation can merge the two versions and show you the result before it commits.";
  check("a clash: which file, what the conversation can do, and the focus on Ask the conversation", [await panel.locator(".git-panel-body p").allTextContents(), await panel.getByRole("alert").count(), await foot2(), await focused()], [["Pull stopped. Nothing was changed.", "You and GitHub both changed src/alerts/copy.ts.", CAN], 1, ["Close", "Ask the conversation"], "Ask the conversation"]);
  await page.screenshot({ path: "shots/git-clash.png" });
  await key("Shift+Tab"); await key("Enter"); check("  Close closes it", [await panel.count(), await focused(), await block()], [0, "Pull 3 commits from GitHub", null]);

  // Ask the conversation: the request in the box in view, by keyboard alone. Nothing is sent.
  const CLASH = { ok: false, clash: { files: ["src/alerts/copy.ts"], total: 1 } }, ASK = "Pull main and merge the two versions of src/alerts/copy.ts. Show me the result before you commit.";
  const box = page.locator(".centre main:not([hidden]) .chat-composer-input, .start-conversation .chat-composer-input");
  /** The box's text, whether the focus is in it with the caret at its end, the panel, the pane's alert, and what was sent. */
  const written = async () => [await box.evaluate((el) => el.innerText.replace(/\n$/, "")), await box.evaluate((el) => {
    const at = getSelection(), rest = document.createRange();
    if (document.activeElement !== el || !at.isCollapsed) return false;
    rest.selectNodeContents(el); rest.setStart(at.focusNode, at.focusOffset);
    return rest.toString().trim() === "";
  })];
  const boxed = async () => [...await written(), await panel.count(), await block(), await calls("send", "sendParts", "startSession", "startParts")];
  const clashes = async (result = CLASH) => { await page.evaluate((result) => { window.lk.answers.gitPull = result; }, result); await page.locator(".git-counts button").last().focus(); await key("Enter"); await wait(); await key("Enter"); await wait(150); };
  /** A conversation in view, with `text` in its box. */
  const inView = async (text) => {
    await load("pane=pull"); await page.getByRole("button", { name: /Fix the header/ }).first().click(); await wait();
    await page.evaluate(() => window.lk.opened("123e4567-e89b-42d3-a456-426614174000")); await wait();
    if (text) { await box.focus(); await type(text); }
    await calls();
  };
  await inView(); await clashes(); await key("Escape");
  check("Escape closes the clash, and the focus is back on its button", [await panel.count(), await focused(), await box.textContent()], [0, "Pull 3 commits from GitHub", ""]);
  await clashes(); await page.screenshot({ path: "shots/git-clash-ask.png" }); await key("Enter"); await wait();
  check("Ask the conversation: the request in its box, the caret at its end, the panel closed, nothing sent", await boxed(), [ASK, true, 0, null, []]);
  await page.screenshot({ path: "shots/git-clash-asked.png" });
  await key("Meta+z"); check("  Undo takes it back", await boxed(), ["", true, 0, null, []]);
  await key("Meta+Shift+z"); check("  Redo", (await boxed())[0], ASK);
  await inView("Look at @ the /tides"); await key("Escape"); await key("ArrowLeft"); await clashes(); await key("Enter"); await wait();
  check("a box with text keeps it, and the request goes on a line of its own", await boxed(), [`Look at @ the /tides\n${ASK}`, true, 0, null, []]);
  check("  no list of mentions or commands opens", await page.getByRole("listbox").count(), 0);
  await page.screenshot({ path: "shots/git-clash-asked-text.png" });
  await key("Meta+z"); check("  Undo takes only the request back", (await boxed())[0], "Look at @ the /tides");
  await inView(); await page.evaluate(() => { window.lk.answers.pickAttachments = [{ path: "/Users/me/tide notes.md", kind: "file" }]; window.lk.menu({ type: "attach" }); }); await wait(150);
  const pills = () => page.locator(".centre main:not([hidden]) .attachment-pill").count();
  await clashes(); await key("Enter"); await wait();
  check("a box with an attachment keeps it", [await pills(), ...await boxed()], [1, ASK, true, 0, null, []]);
  await page.screenshot({ path: "shots/git-clash-asked-attachment.png" });
  await key("Meta+z"); check("  Undo leaves it", [await pills(), (await boxed())[0]], [1, ""]);
  await load("pane=pull"); await calls(); await clashes(); await key("Enter"); await wait();
  check("no conversation in view: the box that starts one has it", [await page.locator(".start-conversation").count(), ...await boxed()], [1, ASK, true, 0, null, []]);
  await page.screenshot({ path: "shots/git-clash-asked-start.png" });
  await load("pane=pull"); await page.getByRole("button", { name: /Fix the header/ }).first().click(); await wait(); await calls(); await clashes(); await key("Enter"); await wait();
  check("a past conversation, which takes no message: the same", [await page.locator(".start-conversation").count(), ...await boxed()], [1, ASK, true, 0, null, []]);
  await inView(); await page.evaluate(() => window.lk.exit("123e4567-e89b-42d3-a456-426614174000")); await wait(); await calls(); await clashes(); await key("Enter"); await wait();
  check("one that has ended: the same", [await page.locator(".start-conversation").count(), ...await boxed()], [1, ASK, true, 0, null, []]);
  // From the pane's alert, also when the left column was hidden as the pull ended.
  await inView("Before"); await runs("pull"); await page.locator(".git-counts button").last().focus(); await key("Enter"); await wait(); await key("Enter"); await wait(); await key("Escape"); await ends(CLASH);
  check("a clash with the panel closed: an alert with Show, and nothing opens", [await panel.count(), await block(), await focused()], [0, "Pull stopped. Nothing was changed. You and GitHub both changed src/alerts/copy.ts.ShowClose", "Pull 3 commits from GitHub"]);
  await page.screenshot({ path: "shots/git-clash-alert.png" });
  const toggle = async () => { await page.evaluate(() => window.lk.menu({ type: "toggle-threads" })); await wait(); };
  await page.getByRole("button", { name: "Show", exact: true }).focus(); await key("Enter"); await wait();
  check("  Show opens the panel with the clash, and the focus on Ask the conversation", [await title(), await panel.locator(".git-panel-body p").allTextContents(), await block(), await foot2(), await focused(), await calls("gitPull")], ["Pull into main", ["Pull stopped. Nothing was changed.", "You and GitHub both changed src/alerts/copy.ts.", CAN], null, ["Close", "Ask the conversation"], "Ask the conversation", [["gitPull", { branch: "main" }]]]);
  await key("Enter"); await wait(); check("  and it asks", await boxed(), [`Before\n${ASK}`, true, 0, null, []]);
  await toggle(); check("  the left column hidden: the box and its focus stay", [await page.locator(".git-pane").count(), ...await written()], [0, `Before\n${ASK}`, true]);
  await inView(); await runs("pull"); await page.locator(".git-counts button").last().focus(); await key("Enter"); await wait(); await key("Enter"); await wait(); await toggle(); await ends(CLASH);
  check("the left column hidden while it pulled: nothing opens", [await page.locator(".git-pane").count(), await panel.count()], [0, 0]);
  await toggle(); check("  the pane has the alert when it is back", [await panel.count(), await block()], [0, "Pull stopped. Nothing was changed. You and GitHub both changed src/alerts/copy.ts.ShowClose"]);
  await page.getByRole("button", { name: "Show", exact: true }).focus(); await key("Enter"); await wait(); await key("Enter"); await wait();
  check("  Show, then Ask the conversation", await boxed(), [ASK, true, 0, null, []]);
  // While a conversation merges, and for a file that Lokkit doesn't merge.
  const merging = (state) => page.evaluate((state) => { window.lk.state.fixes = state && [{ id: "pull-00000000000a", conversation: "123e4567-e89b-42d3-a456-426614174000", branch: "main", remote: "GitHub", state, files: ["src/alerts/copy.ts"], total: 1 }]; window.lk.push(); }, state);
  await inView(); await merging("merging"); await wait(); await clashes();
  const askButton = panel.getByRole("button", { name: "Ask the conversation" });
  check("a conversation merges already: why, and the button off with the focus", [await panel.locator(".sync-about").textContent(), await askButton.getAttribute("aria-disabled"), await focused(), await askButton.evaluate((el) => document.getElementById(el.getAttribute("aria-describedby")).textContent)], ["A conversation is merging this already.", "true", "Ask the conversation", "A conversation is merging this already."]);
  await page.screenshot({ path: "shots/git-clash-merging.png" });
  await key("Enter"); check("  it does nothing", [await panel.count(), await box.textContent()], [1, ""]);
  await merging("ready"); await wait(); check("  the same while it waits for Commit", await askButton.getAttribute("aria-disabled"), "true");
  await merging("committed"); await wait(); check("  and it works once that ended", [await askButton.getAttribute("aria-disabled"), await panel.locator(".sync-about").textContent(), await focused()], [null, CAN, "Ask the conversation"]);
  await merging();
  await inView(); await clashes({ ok: false, clash: { files: ["src/a.ts", ".claude/settings.json"], total: 2 } });
  check("an agent settings file: git pull in Terminal, and only Close, which has the focus", [await panel.locator(".sync-about").textContent(), await foot2(), await focused()], ["To merge the two versions yourself, run git pull in Terminal.", ["Close"], "Close"]);
  await page.screenshot({ path: "shots/git-clash-settings.png" });
  await key("Escape");
  await toSync("pane", { cannot: "lfs" });
  check("Git LFS: why, the command, and Close with the focus", [await page.getByRole("dialog", { name: "Lokkit can't push this project" }).count(), await panel.locator(".preview-text").textContent(), await foot2(), await focused()], [1, "git push", ["Close"], "Close"]);
  await page.evaluate(() => { window.copied = []; window.addEventListener("copy", (event) => window.copied.push(event.clipboardData.getData("text/plain"))); });
  await key("Shift+Tab"); check("  Copy is before it", await focused(), "Copy code");
  await key("Enter"); await page.screenshot({ path: "shots/git-lfs.png" });
  check("  and copies it", [await page.evaluate(() => window.copied), await focused()], [["git push"], "Copied"]);
  await toSync("pane=local", { cannot: "elsewhere" }); check("a new branch that goes elsewhere", await panel.locator(".preview-text").textContent(), "git push -u origin HEAD");
  await toSync("pane=local", { commits: [], total: 0 });
  check("a new branch with no commits of its own", [await title(), await panel.locator(".git-panel-body p").allTextContents(), await foot2()], ["Push fix/#12 to GitHub", ["fix/#12 isn't on GitHub yet. This puts it there."], ["Cancel", "Push"]]);
  await key("Enter"); await wait(150); check("  and it is announced by its name", await says(), "Pushed fix/#12 to GitHub");
  await load("pane"); await page.evaluate(() => { window.lk.answers.gitCommits = { ok: false, error: "Couldn't read the commits." }; }); await page.locator(".git-counts button").last().focus(); await key("Enter"); await wait();
  check("not read: Try again has the focus", [await panel.locator(".git-panel-body").textContent(), await foot2(), await focused()], ["Couldn't read the commits.", ["Close", "Try again"], "Try again"]);
  await page.evaluate(() => { delete window.lk.answers.gitCommits; }); await key("Enter"); await wait(150);
  check("  it reads them", [await foot2(), await focused()], [["Cancel", "Push 2 commits"], "Push 2 commits"]);
  await change({ ahead: 0 }); await page.evaluate(() => { Object.assign(window.lk.more, { commits: [], total: 0 }); }); await change({ head: "e".repeat(40) });
  check("nothing left to push: Close has the focus", [await panel.locator(".git-panel-body").textContent(), await foot2(), await focused()], ["Nothing to push.", ["Close"], "Close"]);

  // A pull that waits, and the dialog for files in its way.
  const WAY = { ok: false, ask: { files: [{ path: "src/alerts/copy.ts", diff: "@@ -1 +1 @@\n-a\n+b" }], total: 1, others: 2, print: "a".repeat(64) } };
  await toSync("pane=pull"); await runs("pull", true); await key("Enter"); await wait(150);
  check("a pull that waits: the panel closes, and the pane says for whom", [await panel.count(), await block()], [0, "Pulling 3 commits when Launch 2.4 stops editing.Cancel"]);
  await page.screenshot({ path: "shots/git-pull-waits.png" });
  await page.evaluate(() => { window.lk.answers.cancelGitWait = () => { window.ends({ ok: false, error: "Canceled.", canceled: true }); return true; }; }); await calls();
  await page.locator(".git-wait button").focus(); await key("Enter"); await wait();
  check("  Cancel", [await calls("cancelGitWait"), await block(), await focused()], [[["cancelGitWait", "pull"]], null, "Branch: main"]);
  await toSync("pane=pull"); await runs("pull", true); await key("Enter"); await wait(150); await ends({ ...WAY, waited: true });
  check("files in the way after a wait: an alert, no dialog", [await block(), await dialog.count(), await panel.count()], ["Nothing was pulled: files on main are in the way.Try againClose", 0, 0]);
  await calls(); await page.evaluate((way) => { window.lk.answers.gitPull = way; }, WAY);
  await page.locator(".git-alert button").first().focus(); await key("Enter"); await wait();
  check("Try again pulls again, and now asks in the dialog, with the focus in the message", [await calls("gitPull"), await dialog.locator(".dialog-title").textContent(), await dialog.locator(".switch-words").textContent(), await focused(), await block()], [[["gitPull", { branch: "main" }]], "Commit before you pull", "GitHub has its own version of a file you haven't committed, so pulling would overwrite your changes. Nothing has changed yet.", "INPUT", null]);
  await page.screenshot({ path: "shots/git-pull-dialog.png" });
  await key("Escape"); check("Escape closes it, and the focus is on the pane's button", [await dialog.count(), await focused()], [0, "Pull 3 commits from GitHub"]);
  await page.evaluate((way) => { window.lk.answers.gitPull = way; }, WAY); await key("Enter"); await wait(); await key("Enter"); await wait();
  check("answered at once, the panel gives way to the dialog", [await panel.count(), await dialog.count(), await focused()], [0, 1, "INPUT"]);
  await calls(); await page.evaluate(() => { window.lk.answers.gitPull = { ok: false, error: "Nothing was changed. No room." }; }); await type("Fix the alert"); await key("Enter"); await wait();
  check("Commit and pull: the message and the files' print; a refusal stays in the dialog", [await calls("gitPull"), await dialog.getByRole("alert").textContent(), await focused()], [[["gitPull", { branch: "main", commit: { message: "Fix the alert", print: "a".repeat(64) } }]], "Nothing was changed. No room.", "INPUT"]);
  await runs("pull", true); await key("Enter"); await wait(150);
  check("  it waits: the dialog closes, and the pane says that it commits first", [await dialog.count(), await block()], [0, "Committing, then pulling when Launch 2.4 stops editing.Cancel"]);
  await ends({ ok: true, pulled: 3, committed: 1, waited: true }, { behind: 0, files: 0 });
  check("  and it is done", [await says(), await block()], ["Committed 1 file. Pulled 3 commits from GitHub", null]);

  // Commit and push that goes wrong: the push panel takes the files' place.
  await toFiles(); await type("Fix the alert"); await page.evaluate((no) => { window.lk.answers.gitCommit = { ok: true, committed: 3, push: no }; }, NO);
  await key("Tab"); await key("Enter"); await wait(200);
  check("Commit and push, refused: the push panel, which begins with the commit", [await title(), (await panel.locator(".git-panel-body p").allTextContents()).slice(0, 2), await focused(), await panel.count()], ["Push main to GitHub", ["Committed 3 files on main.", "GitHub refused the push. Nothing was sent."], "Try again", 1]);
  await page.screenshot({ path: "shots/git-commit-push-refused.png" });
  for (const [width, height] of [[900, 600], [1280, 800], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    for (const [name, query] of [["push", "pane"], ["pull", "pane=pull"]]) {
      await toSync(query);
      const [pane, box] = [await page.locator(".git-pane").boundingBox(), await panel.boundingBox()];
      check(`${width}×${height}: the ${name} panel is 400 px wide, under the pane, whole`, [box.x === pane.x, box.y - pane.y - pane.height, box.width, box.y + box.height <= height, await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)], [true, 4, 400, true, true]);
      await page.screenshot({ path: `shots/git-${name}-${width}.png` });
    }
  }

  // Where the list is: under the pane, on its left edge, whole.
  for (const [width, height] of [[900, 600], [1280, 800], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await load("pane"); await page.locator(".git-branch").click(); await wait(150);
    const [pane, box] = [await page.locator(".git-pane").boundingBox(), await list.boundingBox()];
    check(`${width}×${height}: 340 px wide, under the pane, whole, with no sideways scroll`, [box.x === pane.x, box.y - pane.y - pane.height, box.width, box.y + box.height <= height, await page.locator(".branch-groups").evaluate((el) => el.scrollWidth <= el.clientWidth), await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)], [true, 4, 340, true, true, true]);
    await page.screenshot({ path: `shots/git-list-${width}.png` });
  }

  // The worst of everything, in every look.
  const cdp = await page.context().newCDPSession(page);
  const media = (scheme, solid) => cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-transparency", value: solid ? "reduce" : "no-preference" }] });
  /** The Git parts that are cut short, and the ones that reach outside the pane or the list. */
  const fits = (box) => page.evaluate((box) => {
    const outer = document.querySelector(box).getBoundingClientRect(), all = [...document.querySelectorAll(`${box} *`)].filter((el) => el.checkVisibility());
    return { cut: [...new Set(all.filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).textOverflow === "ellipsis").map((el) => el.className || el.tagName))], out: all.filter((el) => { const r = el.getBoundingClientRect(); return r.left < outer.left || r.right > outer.right + 0.5; }).map((el) => el.className) };
  }, box);
  const most = () => page.evaluate(() => {
    const rows = (word, more = {}) => Array.from({ length: 62 }, (_, i) => ({ name: `${word}-${i + 1}`, at: new Date(Date.now() - i * 86_400_000).toISOString(), ahead: i * 400, ...more }));
    const long = `feature/${"tide-alerts-for-every-station-".repeat(7)}`.slice(0, 200);
    window.lk.branches = { base: "main", recent: [{ name: long, at: new Date().toISOString(), current: true, ahead: 1284 }, { name: "größe/ünï", at: new Date().toISOString(), worktree: `~/Projects/${"client-work-for-the-harbor-office/".repeat(5)}tides` }, { name: `${long.slice(0, 190)}-2`, at: new Date().toISOString(), lokkit: true }, { name: "<b>not bold</b>", at: new Date().toISOString() }, ...rows("recent")], remote: rows("remote"), merged: rows("merged", { ahead: 0 }) };
  });
  for (const [look, scheme, solid] of [["light", "light", false], ["dark", "dark", false], ["solid", "dark", true]]) {
    for (const [width, height] of [[900, 600], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      await load("pane"); await media(scheme, solid);
      const at = `${look}-${width}`, cut = {}, outside = [];
      await page.evaluate(() => { window.lk.state.checkout = { holder: { thread: "t", name: "Launch 2.4, with a long name and one-very-long-word-that-has-to-break-somewhere" }, waiting: [], merges: [] }; });
      for (const name of await page.evaluate(() => Object.keys(window.lk.gitCases))) {
        await page.evaluate((name) => { window.lk.state.git = structuredClone(window.lk.gitCases[name]); window.lk.push(); }, name); await wait(40);
        const { cut: short, out: past } = await fits(".git-pane");
        if (short.length) cut[name] = short;
        outside.push(...past);
        await page.screenshot({ path: `shots/git-pane-${at}-${name}.png`, clip: { x: 0, y: 0, width: 264, height: name.endsWith("long") ? 420 : 120 } });
      }
      await page.evaluate(() => { delete window.lk.state.checkout; });
      check(`${at}: in every variant only a long branch name is cut, and nothing leaves the pane`, [cut, outside], [{ long: ["git-name"] }, []]);
      await page.evaluate(() => { window.lk.state.git = structuredClone(window.lk.gitCases.long); window.lk.push(); });
      await most();
      await page.locator(".git-branch").click(); await wait(200);
      const box = await list.boundingBox();
      check(`${at}: 50 rows a group: the list is whole, the groups scroll, and the foot is in sight`, [box.y + box.height <= height, box.width, await page.locator(".branch-groups").evaluate((el) => [el.scrollHeight > el.clientHeight, el.scrollWidth <= el.clientWidth]), await page.evaluate(() => document.querySelector(".branch-foot").getBoundingClientRect().bottom <= innerHeight), (await fits(".branch-list")).out], [true, 340, [true, true], true, []]);
      check("  the field's placeholder is in the muted ink", await page.evaluate(() => getComputedStyle(document.querySelector(".branch-find input"), "::placeholder").color === getComputedStyle(document.querySelector(".branch-foot > p")).color), true);
      check("  50 rows a group at most, then how many more; markup is text", [await page.locator(".branch-group").evaluateAll((all) => all.map((g) => g.querySelectorAll("li").length)), await page.locator(".branch-more").allTextContents(), await page.locator(".branch-name", { hasText: "<b>not bold</b>" }).count()], [[50, 50, 0], ["and 16 more. Search to find them.", "and 12 more. Search to find them."], 1]);
      check("  Lokkit's own words and the button are never cut", await page.evaluate(() => [[...document.querySelectorAll(".branch-about")].filter((el) => el.textContent === "Lokkit is working on it"), [...document.querySelectorAll(".branch-foot .button")]].flat().every((el) => el.scrollWidth <= el.clientWidth)), true);
      await page.screenshot({ path: `shots/git-most-${at}.png` });
      const fold = page.locator(".branch-list .pane-fold");
      await fold.scrollIntoViewIfNeeded(); await fold.focus(); await page.screenshot({ path: `shots/git-fold-${at}.png`, clip: { x: 0, y: 0, width: 360, height } });
      check("  every target is at least 24 px high", await page.locator(".git-pane button, .branch-list button, .branch-list input").evaluateAll((all) => all.every((el) => el.getBoundingClientRect().height >= 24)), true);
      await page.evaluate(() => { window.lk.answers.gitBranches = { ok: false, error: "Couldn't list the branches." }; });
      await change({ check: { failed: true } });
      await page.getByRole("button", { name: "Check now" }).focus(); await page.screenshot({ path: `shots/git-foot-${at}-failed.png`, clip: { x: 0, y: 0, width: 360, height: 280 } });
      await page.keyboard.press("Enter"); await wait(150); await page.locator(".branch-retry").hover(); await wait(250);
      check("  a failed list, and a check that runs", [await page.locator(".branch-groups").textContent(), await foot()], ["Couldn't list the branches.Try again", ["Checking GitHub…", "Cancel"]]);
      await page.screenshot({ path: `shots/git-foot-${at}-checking.png`, clip: { x: 0, y: 0, width: 360, height: 280 } });
      await page.locator(".branch-find input").fill("no such branch, with a long text that has to wrap somewhere in the list"); await wait(150);
      check("  a new branch with a long name is read in full", [await page.locator(".branch-group").count(), await page.locator(".branch-create :is(.branch-name, .branch-about)").evaluateAll((all) => all.every((el) => el.scrollWidth <= el.clientWidth)), (await fits(".branch-list")).out], [0, true, []]);
      await page.screenshot({ path: `shots/git-none-${at}.png`, clip: { x: 0, y: 0, width: 360, height: 320 } });
      await page.evaluate((error) => { window.lk.answers.gitSwitch = { ok: false, error }; }, `git couldn't switch: ${"src/a-long-folder/".repeat(12)}copy.ts is in the way.`);
      await page.keyboard.press("Enter"); await wait(150);
      check("  a long refusal wraps in the pane, its buttons in full", [(await fits(".git-pane")).out, await page.locator(".git-alert .button").evaluateAll((all) => all.map((el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().height >= 24))], [[], [true, true]]);
      await page.screenshot({ path: `shots/git-refusal-${at}.png`, clip: { x: 0, y: 0, width: 264, height: 420 } });
    }
  }
  // Both dialogs of a switch at their worst, in every look: one row and 60, the longest names, a long message and an error.
  const BRANCH = `feature/${"tide-alerts-for-every-station-".repeat(7)}`.slice(0, 200), DIFF = `@@ -1,40 +1,40 @@\n${Array.from({ length: 40 }, (_, i) => `-const old${i} = "${"a long line of code that has to wrap ".repeat(4)}";\n+const new${i} = ${i};`).join("\n")}`;
  const wayFiles = (n) => Array.from({ length: Math.min(n, 50) }, (_, i) => i === 1 ? { path: "art/map.png", word: "binary" } : i === 2 ? { path: "data.sql", word: "long" } : i === 3 ? { path: "empty.txt", word: "empty" } : { path: i ? `src/alerts/copy-${i}.ts` : `src/${"stations-with-a-long-name/".repeat(12)}`.slice(0, 297) + ".ts", diff: DIFF });
  const row = (i) => [{ kind: "build", title: `Quiet hours, ${"with a title that goes on and on ".repeat(3)}`.slice(0, 100), state: "needs you", done: 2, total: 5 }, { kind: "build", title: "<b>Station</b> search", state: "", done: 4, total: 6, ordered: true }, { kind: "ordered", title: "Harbor map", more: 2, planning: true }, { kind: "feature", title: "trip planner", merged: 1, total: 4 }, { kind: "planner", title: "Smoother map zoom" }][i % 5];
  const WORST = {
    "one file": [{ files: wayFiles(1), total: 1, others: 0, print: "a".repeat(64) }, 1],
    "60 files": [{ files: wayFiles(60), total: 60, others: 5001, print: "a".repeat(64) }, 51],
    "files that can't": [{ files: [{ path: `build/${"cache/".repeat(40)}.env`, kept: "ignored" }, { path: ".claude/settings.json", kept: "settings" }], total: 2, others: 1, ignored: { path: `build/${"cache/".repeat(40)}.env`, count: 1 }, settings: { path: ".claude/settings.json", count: 1 } }, 2],
    "one row": [{ work: [row(0)], along: 1 }, 1],
    "60 rows": [{ work: Array.from({ length: 60 }, (_, i) => row(i)), along: 5001, committed: 3 }, 60],
  };
  for (const [look, scheme, solid] of [["light", "light", false], ["dark", "dark", false], ["solid", "dark", true]]) {
    for (const [width, height] of [[900, 600], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      await load("pane"); await media(scheme, solid);
      const measured = {}, wanted = {};
      for (const [name, [ask, count]] of Object.entries(WORST)) {
        const long = name !== "one file" && name !== "one row", to = long ? BRANCH : "map-tiles";
        await page.evaluate(([ask, to]) => { window.lk.answers.gitSwitch = { ok: false, ask: { to, how: "here", ...ask } }; }, [ask, to]);
        await page.locator(".git-branch").click(); await page.locator(".branch-row", { hasText: "map-tiles" }).click(); await dialog.waitFor(); await wait(220);
        const field = dialog.locator(".dialog-input"), message = await field.count() && long;
        if (message) {
          await field.fill("Fix the tide alert ".repeat(120).slice(0, 2000));
          await page.evaluate(([ask, to, error]) => { window.lk.answers.gitSwitch = { ok: false, error, ask: { to, how: "here", ...ask } }; }, [ask, to, "Nothing was committed: files changed since you opened this. Check them, then press Commit and switch again."]);
          await page.keyboard.press("Enter"); await dialog.getByRole("alert").waitFor(); await wait(80);
          await dialog.locator(".preview-line").nth(4).click().catch(() => {}); await wait(80);
        }
        measured[name] = await dialog.evaluate((el) => {
          const box = (e) => e.getBoundingClientRect(), own = box(el), list = el.querySelector(".switch-list"), foot = box(el.querySelector(".dialog-actions")), inside = [...el.querySelectorAll("*")].filter((e) => e.checkVisibility() && !e.closest(".switch-list"));
          return {
            rows: list.children.length, width: own.width, whole: own.top >= 0 && own.bottom <= innerHeight, buttons: foot.bottom <= own.bottom && foot.top >= box(list).bottom,
            scrolls: list.scrollHeight > list.clientHeight, sight: list.clientHeight >= 24, still: el.scrollHeight <= el.clientHeight && document.documentElement.scrollHeight <= innerHeight, sideways: [el, list, ...el.querySelectorAll(".switch-words, .preview-line, .switch-row")].some((e) => e.scrollWidth > e.clientWidth),
            out: inside.filter((e) => box(e).left < own.left || box(e).right > own.right + .5).length, targets: [...el.querySelectorAll("button, input")].every((e) => box(e).height >= 24), states: [...el.querySelectorAll(".switch-state")].every((e) => e.scrollWidth <= e.clientWidth)
              // A file's word or counts, beside its path: whole, inside the row. (Its arrow reaches out of its own box as it turns.)
              && [...el.querySelectorAll(".preview-meta")].every((e) => box(e).right <= box(e.parentElement).right && box(e).left >= box(e.parentElement.querySelector(".preview-text")).right),
          };
        });
        wanted[name] = { rows: count, width: 520, whole: true, buttons: true, scrolls: count > 50 || name === "files that can't" && measured[name].scrolls, sight: true, still: true, sideways: false, out: 0, targets: true, states: true };
        if (message) { measured[name].message = await field.inputValue().then((v) => v.length); wanted[name].message = 2000; }
        await page.screenshot({ path: `shots/git-dialog-${look}-${width}-${name.replace(/\W+/g, "-")}.png` });
        await page.keyboard.press("Escape"); await wait(60);
      }
      check(`${look}-${width}: both dialogs at their worst: the buttons in sight, the rows scroll, the page doesn't, nothing cut or outside`, measured, wanted);
      // Each refused name, in the server's own words.
      const refused = [];
      await page.locator(".git-branch").click(); await wait(80);
      for (const why of ["That isn't a name git accepts.", `There is already a branch named ${BRANCH}.`, `There is already a branch named ${BRANCH}/x, so git can't have ${BRANCH} too.`, "Lokkit keeps names that start with lokkit/ for itself."]) {
        await page.evaluate((refused) => { const none = { rows: [], total: 0 }; window.lk.answers.gitBranches = { ok: true, base: "main", recent: none, remote: none, merged: none, create: { refused } }; }, why);
        await page.locator(".branch-find input").fill(why.slice(0, 5 + refused.length)); await wait(90);
        refused.push(await page.locator(".branch-refused").evaluate((el) => [el.textContent, el.scrollWidth <= el.clientWidth, el.getAttribute("role")]).then(([text, fits, role]) => text === why && fits && role === "alert"));
        await page.screenshot({ path: `shots/git-refused-${look}-${width}-${refused.length}.png`, clip: { x: 0, y: 0, width: 360, height: 400 } });
      }
      check(`${look}-${width}: each refused name is said in full`, refused, [true, true, true, true]);
    }
  }
  await media("light", false);

  // Both panels at their worst, in every look, on a branch of 200 characters; at 900×600 also with both Usage rows open.
  const HUGE = `@@ -1,400 +1,400 @@\n${Array.from({ length: 400 }, (_, i) => `-const old${i} = "${"a line ".repeat(3)}";\n+const new${i} = ${i};`).join("\n")}`;
  const deep = (i) => `src/${i}/${"stations-with-a-long-name/".repeat(12)}`.slice(0, 297) + ".ts";
  const some = (path, more = {}) => ({ path, print: "a".repeat(64), diff: DIFF, ...more });
  const NAMES = ["Launch 2.4, with a long name that goes on and on and a-very-long-word-that-has-to-break-somewhere-in-the-row", "<b>Tide</b> alerts", "Map zoom"];
  const worstFiles = {
    files: [some(deep(0), { by: NAMES }), some("art/map.png", { diff: undefined, word: "binary", by: [NAMES[1]] }), some("data.sql", { diff: undefined, word: "long" }), some("empty.txt", { diff: undefined, word: "empty" }), some("src/huge.ts", { diff: HUGE }), some(deep(1), { editing: NAMES[0] }), some("<img src=x>.md"), ...Array.from({ length: 193 }, (_, i) => some(`src/stations/${i}.ts`))],
    total: 5000, settings: { path: ".claude/settings.json", count: 2 },
  };
  const titles = Array.from({ length: 20 }, (_, i) => ({ id: `${i}a41c3f8`.padEnd(40, "0"), title: i === 1 ? "<b>Bold</b>" : `Commit ${i}: ${"a title that goes on and on ".repeat(8)}` }));
  const LINES = [`remote: error: ${"GH006: Protected branch update failed for this branch. ".repeat(2)}`, "remote: - Changes must be made through a pull request.", `To https://example.com/${"harbor-office/".repeat(9)}tides.git`, "! [remote rejected] <b>main</b> (protected branch hook declined)"].join("\n").slice(0, 500);
  const refusal = (more = {}) => ({ ok: false, error: "GitHub refused the push. Nothing was sent.", said: { text: LINES, signIn: true }, ...more });
  const list20 = { commits: titles, total: 1284 };
  /** Which panel, what its list holds beside the commits, what its button is answered, and what then has to show: buttons, alerts and rows. */
  const SYNC = {
    "push": ["push", { ...list20, hook: true, isNew: true }, undefined, [["Cancel", "Push 1284 commits"], 0, 20]],
    "push that is refused": ["push", list20, refusal(), [["Close", "Try again"], 1, 0]],
    "push of a branch that moved": ["push", { ...list20, hook: true }, { ok: false, moved: true, error: "Nothing was sent: main has moved since you opened this. Check the commits, then press Push again." }, [["Cancel", "Push 1284 commits"], 1, 20]],
    "push after a commit, that is refused": ["push", list20, refusal(), [["Close", "Try again"], 1, 0], true],
    "push that runs": ["push", list20, "runs", [["Cancel", "Pushing…"], 0, 20]],
    "large files": ["push", { ...list20, cannot: "lfs" }, undefined, [["Close"], 0, 0]],
    "goes elsewhere": ["push", { ...list20, cannot: "elsewhere", isNew: true }, undefined, [["Close"], 0, 0]],
    "pull": ["pull", { ...list20, ours: 1284 }, undefined, [["Cancel", "Pull 1284 commits"], 0, 20]],
    "pull that clashes": ["pull", list20, { ok: false, clash: { files: Array.from({ length: 13 }, (_, i) => i ? `src/alerts/copy-${i}.ts` : deep(0)), total: 13 } }, [["Close", "Ask the conversation"], 1, 10]],
    "pull that runs": ["pull", { ...list20, ours: 2 }, "runs", [["Cancel", "Pulling…"], 0, 20]],
  };
  /** What must hold for a panel, whatever is in it. `sideways`: what is wider than its place and isn't cut with "…" on purpose; a field scrolls, and a row's arrow reaches out as it turns. */
  const holds = () => panel.evaluate((el) => {
    const box = (e) => e.getBoundingClientRect(), own = box(el), body = el.querySelector(".git-panel-body"), shown = [...el.querySelectorAll("*")].filter((e) => e.checkVisibility() && !e.closest(".visually-hidden, svg"));
    const actions = [...el.querySelectorAll(".git-panel-actions button")];
    return {
      width: own.width, whole: own.top >= 0 && own.bottom <= innerHeight && own.right <= innerWidth,
      buttons: actions.every((b) => { const r = box(b); return r.bottom <= own.bottom && r.top >= box(body).bottom - 1 && r.right <= own.right && b.scrollWidth <= b.clientWidth && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === b; }),
      sight: body.clientHeight >= 24, still: el.scrollHeight <= el.clientHeight && document.documentElement.scrollHeight <= innerHeight,
      sideways: [el, ...shown].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).textOverflow !== "ellipsis" && getComputedStyle(e).display !== "inline" && !e.matches("input, .preview-meta")).map((e) => e.className || e.tagName),
      out: shown.filter((e) => box(e).left < own.left || box(e).right > own.right + .5).map((e) => e.className || e.tagName),
      targets: [...el.querySelectorAll("button, label.files-tick, .dialog-input")].every((e) => box(e).height >= 24 && box(e).width >= 24),
    };
  });
  const HOLDS = { whole: true, buttons: true, sight: true, still: true, sideways: [], out: [], targets: true };
  /** The body scrolls to its end, and that is in sight. */
  const reaches = () => panel.locator(".git-panel-body").evaluate((el) => { el.scrollTop = el.scrollHeight; const last = el.lastElementChild.getBoundingClientRect(), own = el.getBoundingClientRect(); return [el.scrollHeight > el.clientHeight, last.bottom <= own.bottom + 1, document.documentElement.scrollTop]; });
  for (const [look, scheme, solid] of [["light", "light", false], ["dark", "dark", false], ["solid", "dark", true]]) {
    for (const [width, height] of [[900, 600], [1440, 900]]) {
      const at = `${look}-${width}`, shot = (name) => page.screenshot({ path: `shots/git-panel-${at}-${name.replace(/\W+/g, "-")}.png` });
      await page.setViewportSize({ width, height });
      const fresh = async () => {
        await load(width === 900 ? "pane&usage=ok,long" : "pane"); await media(scheme, solid);
        if (width === 900) for (const summary of await page.locator(".usage-summary").all()) await summary.click();
      };
      // The files.
      await fresh();
      await page.evaluate(([files, branch]) => { window.lk.files = files; Object.assign(window.lk.state.git, { branch, files: 5000 }); window.lk.push(); }, [worstFiles, BRANCH]); await wait(150);
      await page.locator(".git-counts button").first().click(); await panel.locator(".files-row").first().waitFor(); await wait(150);
      const field = panel.locator(".dialog-input"), message = "Fix the tide alert ".repeat(120).slice(0, 2000);
      await field.fill(message);
      check(`${at}, 200 of 5000 files: whole, its buttons in sight, nothing cut or outside, the page still`, await holds(), { width: 520, ...HOLDS });
      check("  what can be is ticked; markup is text", [await panel.locator(".files-row").count(), await panel.locator("input:checked").count(), await panel.locator("input:disabled").count(), await panel.locator(".git-panel-actions .button-primary").textContent(), await panel.locator("b, img").count()], [200, 199, 1, "Commit 199 files", 0]);
      await shot("files");
      for (const row of [4, 0]) await panel.locator(".files-row").nth(row).locator(".preview-line").click();
      await wait(80);
      check("  open, a path of 300 characters is read in full, and a file with a great many changes keeps inside", [await panel.locator(".preview-text").first().evaluate((el) => el.scrollWidth <= el.clientWidth && el.textContent.length), await holds()], [300, { width: 520, ...HOLDS }]);
      await shot("files-open");
      check("  its rows scroll to the last words", [await reaches(), await panel.locator(".files-note").allTextContents()], [[true, true, 0], ["and 4800 more. Commit these first.", "Lokkit never commits agent settings files. Commit .claude/settings.json and 1 more with git."]]);
      await page.evaluate(() => { window.lk.answers.gitCommit = { ok: false, error: "Nothing was committed: files changed since you opened this. Check them, then press Commit again." }; });
      await field.focus(); await page.keyboard.press("Enter"); await panel.getByRole("alert").waitFor(); await wait(120);
      check("  a refusal: the message kept, all in sight", [(await field.inputValue()).length, await panel.getByRole("alert").evaluate((el) => el.scrollWidth <= el.clientWidth), await holds()], [2000, true, { width: 520, ...HOLDS }]);
      await shot("files-end");
      await page.evaluate(() => { window.lk.answers.gitCommit = () => new Promise(() => { window.lk.state.git.working = { doing: "commit", count: 199, waits: false }; window.lk.push(); }); });
      await page.keyboard.press("Enter"); await wait(150);
      check("  while it commits", [await panel.locator('[aria-busy="true"]').textContent(), await holds()], ["Commit 199 files", { width: 520, ...HOLDS }]);
      await shot("files-commits");
      // The pushes and pulls.
      for (const [name, [way, more, answer, [buttons, alerts, rows], committed]] of Object.entries(SYNC)) {
        await fresh();
        await page.evaluate(([way, more, answer, branch]) => {
          const { state, answers } = window.lk, call = way === "push" ? "gitPush" : "gitPull";
          Object.assign(state.git, { branch, files: 5001, ahead: way === "push" ? 1284 : 2, behind: way === "pull" ? 1284 : 0 });
          Object.assign(window.lk.more, more);
          if (answer === "runs") answers[call] = () => new Promise(() => { state.git.working = { doing: way, count: 1284, waits: false }; window.lk.push(); });
          else if (answer) answers[call] = answer;
          window.lk.push();
        }, [way, more, answer, BRANCH]); await wait(120);
        if (committed) {
          await page.evaluate((push) => { window.lk.answers.gitCommit = { ok: true, committed: 5000, push }; }, answer);
          await page.locator(".git-counts button").first().click(); await panel.locator(".files-row").first().waitFor();
          await panel.locator(".dialog-input").fill("Fix it"); await panel.getByRole("button", { name: "Commit and push" }).click();
        } else {
          await page.locator(".git-counts button").last().click(); await panel.locator(".git-panel-actions").waitFor();
          if (answer) await panel.locator(".button-primary").click();
        }
        await page.mouse.move(width - 10, 10); await wait(220);
        check(`${at}, ${name}`, [await foot2(), await panel.getByRole("alert").count(), await panel.locator(rows === 10 ? ".sync-refused li" : ".sync-commits li").count(), await panel.locator("b").count(), await holds()], [buttons, alerts, rows, 0, { width: 400, ...HOLDS }]);
        await shot(name);
        if (rows) { const [, last, top] = await reaches(); check("  its end can be read", [last, top], [true, 0]); await shot(`${name}-end`); }
      }
      // The panes that go with them: the wait, the loader and the alert; and the pull's dialog.
      await fresh();
      const cut = {}, wide = [];
      for (const [name, git] of Object.entries({
        "commit waits": { working: { doing: "commit", count: 5000, waits: true } }, "pull waits": { working: { doing: "pull", count: 1284, waits: true } }, "pull commits first": { working: { doing: "pull", count: 1284, waits: false } }, "push runs": { working: { doing: "push", count: 1284, waits: false } },
      })) {
        await page.evaluate(([git, holder]) => { Object.assign(window.lk.state.git, { files: 5001, behind: 1284 }, git); window.lk.state.checkout = { holder: { thread: "t", name: holder }, waiting: [], merges: [] }; window.lk.push(); }, [git, NAMES[0]]); await wait(60);
        const { cut: short, out: past } = await fits(".git-pane");
        if (short.length) cut[name] = short;
        wide.push(...past);
        await page.screenshot({ path: `shots/git-panel-${at}-pane-${name.replace(/\W+/g, "-")}.png`, clip: { x: 0, y: 0, width: 264, height: 260 } });
      }
      check(`${at}, the pane while it waits or runs: nothing cut or outside`, [cut, wide], [{}, []]);
      await page.evaluate(([branch, ask]) => { const { lk } = window; delete lk.state.git.working; delete lk.state.checkout; Object.assign(lk.state.git, { branch, behind: 1284 }); lk.answers.gitPull = { ok: false, ask }; lk.push(); }, [BRANCH, { files: wayFiles(60), total: 60, others: 5001, print: "a".repeat(64) }]); await wait(80);
      await page.locator(".git-counts button").last().click(); await panel.locator(".button-primary").click(); await dialog.waitFor(); await wait(220);
      await dialog.locator(".dialog-input").fill(message);
      check(`${at}, the pull's dialog: whole, its buttons in sight, nothing sideways`, await dialog.evaluate((el) => { const own = el.getBoundingClientRect(), foot = el.querySelector(".dialog-actions").getBoundingClientRect(), list = el.querySelector(".switch-list"); return [own.width, own.top >= 0 && own.bottom <= innerHeight, foot.bottom <= own.bottom, list.scrollHeight > list.clientHeight, list.clientHeight >= 24, [el, list, ...el.querySelectorAll(".switch-words, .preview-line")].some((e) => e.scrollWidth > e.clientWidth), document.documentElement.scrollHeight <= innerHeight]; }), [520, true, true, true, true, false, true]);
      await shot("dialog");
    }
  }
  await media("light", false);

  // The smallest window, with everything in the left column at its tallest.
  await page.setViewportSize({ width: 900, height: 600 });
  await load("pane&usage=ok,long");
  for (const summary of await page.locator(".usage-summary").all()) await summary.click();
  await page.evaluate(() => {
    const [first] = window.lk.state.threads;
    for (let i = 0; i < 6; i++) window.lk.state.threads.push({ ...first, id: `123e4567-e89b-42d3-a456-42661417410${i}`, title: `Conversation ${i}` });
    window.lk.push();
  });
  await wait();
  const room = () => page.evaluate(() => {
    const box = (el) => el.getBoundingClientRect();
    const [column, git, conversations, add, usage] = [".left", ".git-pane", ".threads", ".threads-new", ".usage"].map((s) => box(document.querySelector(s)));
    const rows = [...document.querySelectorAll(".threads .thread")].filter((el) => {
      const r = box(el);
      return r.top >= add.bottom && r.bottom <= conversations.bottom && document.elementFromPoint(r.left + 20, r.top + 4)?.closest(".thread") === el && document.elementFromPoint(r.left + 20, r.bottom - 4)?.closest(".thread") === el;
    }).length;
    const own = document.querySelector(".usage-list");
    return { rows: rows >= 3, order: git.bottom < conversations.top && add.top >= conversations.top && conversations.bottom < usage.top, usage: usage.height <= column.height * 0.4, inside: own.scrollHeight > own.clientHeight, page: document.documentElement.scrollHeight <= innerHeight };
  });
  check("900×600 with both Usage rows open: New conversation and three conversations stay in sight, and Usage scrolls inside", await room(), { rows: true, order: true, usage: true, inside: true, page: true });
  await page.screenshot({ path: "shots/git-room.png" });
  await page.evaluate(() => { window.lk.state.checkout = { holder: { thread: "t", name: "Launch 2.4" }, waiting: [], merges: [] }; });
  await change({ switching: { to: "harbor-notes", isNew: false, commits: true, waits: true } });
  check("  also with a switch that waits", await room(), { rows: true, order: true, usage: true, inside: true, page: true });
  await page.screenshot({ path: "shots/git-room-waits.png" });

  // The card for a switch the user asked the conversation for (ApprovalCards.md, SwitchCard), by keyboard alone.
  const HEADER = "123e4567-e89b-42d3-a456-426614174000";
  const centre = page.locator(".centre main:not([hidden])");
  const asks = centre.getByRole("region", { name: "Branch switch to approve" });
  const emit = (...events) => page.evaluate(([h, events]) => { for (const e of events) window.lk.emit(h, e); }, [HEADER, events]);
  const converse = async () => {
    await load("pane");
    await page.getByRole("button", { name: /Fix the header/ }).first().click(); await wait();
    await page.evaluate((h) => window.lk.opened(h), HEADER); await wait();
  };
  const said = (text) => ({ type: "user", id: `u-${text}`, text });
  const THREE = [{ kind: "build", title: "Quiet hours", state: "", done: 2, total: 5 }, { kind: "build", title: "Station search", state: "", done: 4, total: 6, ordered: true }, { kind: "build", title: "Smoother map zoom", state: "ready to review", done: 3, total: 3 }];
  const asked2 = (more = {}) => ({ type: "switchAsk", id: "s1", from: "main", to: "map-tiles", isNew: false, work: THREE, along: 3, ...more });
  const ended2 = (state) => ({ type: "switchEnded", id: "s1", state });
  const idle = { type: "status", status: "idle" };
  const endOf = (card) => card.locator(".approval-end").textContent();
  const off = (card) => card.locator(".approval-actions button").evaluateAll((all) => all.map((b) => b.getAttribute("aria-disabled")));
  const at2 = () => page.evaluate(() => { const at = document.activeElement; return at === document.body ? "body" : at.className || at.tagName; });
  const needs = () => page.evaluate(() => window.lk.calls.filter((c) => c.name === "reportTab").at(-1)?.args[0].needs);
  const counts2 = async () => /1 needs you/i.test(await page.getByRole("button", { name: /Fix the header/ }).first().textContent());
  const answers = () => page.evaluate(() => window.lk.calls.filter((c) => c.name === "answerGit").map((c) => c.args));
  await page.setViewportSize({ width: 1280, height: 800 });
  await converse();
  const [was, had] = [await at2(), await needs()];
  await emit(said("Switch to map-tiles."), asked2(), idle); await wait();
  check("a switch's card: no focus taken, said once, and counted", [await at2() === was, await centre.locator("[role=status]").evaluateAll((all) => all.filter((el) => el.textContent === "A switch to another branch is waiting for you").length), await needs() - had, await counts2()], [true, 1, 1, true]);
  await page.evaluate(() => { window.lk.delay = 250; window.lk.answers.answerGit = { ok: false, error: "Nothing was switched: files on main are in the way of map-tiles." }; });
  await asks.getByRole("button", { name: "Switch", exact: true }).focus();
  await page.keyboard.press("Enter"); await page.keyboard.press("Enter"); await wait(60);
  check("  Switch: said, busy, both off, the focus kept", [await endOf(asks), await asks.getAttribute("aria-busy"), await off(asks), await at2()], ["Switching…", "true", ["true", "true"], "button button-primary"]);
  await page.keyboard.press("Tab"); await page.keyboard.press("Enter"); await wait(400);
  check("  refused: why, and both work again; Stay did nothing meanwhile", [await asks.getByRole("alert").textContent(), await endOf(asks), await off(asks), await answers()], ["Nothing was switched: files on main are in the way of map-tiles.", "", [null, null], [["s1", true]]]);
  await page.evaluate(() => { delete window.lk.answers.answerGit; window.lk.delay = 0; });
  await page.keyboard.press("Shift+Tab"); await page.keyboard.press("Space"); await wait();
  check("  a second try: how it ended, no buttons, the focus on the head, nothing counted, and the card's id each time", [await endOf(asks), await asks.getByRole("button").count(), await asks.getByRole("alert").count(), await at2(), await needs() - had, await counts2(), await answers()], ["Switched", 0, 0, "approval-head", 0, false, [["s1", true], ["s1", true]]]);
  await converse(); await emit(said("Switch to map-tiles."), asked2(), idle); await wait();
  await asks.getByRole("button", { name: "Stay on main" }).focus(); await page.keyboard.press("Enter"); await wait();
  check("  Stay: the same, and nothing switched", [await endOf(asks), await asks.getByRole("button").count(), await at2(), await answers(), await branch()], ["Not switched", 0, "approval-head", [["s1", false]], "main"]);

  // Its pictures: each state, size and look. Nothing is cut or wider than its box.
  const LONG = Array.from({ length: 8 }, (_, i) => ({ kind: i % 3 ? "build" : "ordered", title: `${i + 1} ${"Stations and their tides, day by day, ".repeat(5)}`.slice(0, i % 2 ? 160 : 40), ...(i % 3 ? { state: "", done: i, total: 12 } : { planning: true }) }));
  const never = () => page.evaluate(() => { window.lk.answers.answerGit = () => new Promise(() => {}); });
  const looks = [["dark", "dark", false], ["light", "light", false], ["solid", "dark", true], ["solid-light", "light", true]];
  const pictures = async (prefix, card, states) => {
    for (const [name, events, act] of states) {
      const wide = [];
      try {
        await page.setViewportSize({ width: 1280, height: 800 });
        await converse(); await emit(...events, idle); await wait();
        if (act) { await act(); await wait(); }
        for (const [look, scheme, solid] of looks) {
          await media(scheme, solid);
          for (const [width, height] of [[900, 600], [1280, 800], [1440, 900]]) {
            await page.setViewportSize({ width, height }); await wait(80);
            await card.evaluate((el) => el.scrollIntoView({ block: el.offsetHeight > el.closest(".chat-transcript").clientHeight ? "end" : "nearest" })); await wait(40);
            wide.push(...await card.evaluate((el) => [el, ...el.querySelectorAll("*")].filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 1 && !n.matches(".visually-hidden, .preview-text, .preview-body, .preview-body *")).map((n) => n.className || n.tagName)));
            await page.screenshot({ path: `shots/${prefix}-${name}-${look}-${width}.png` });
          }
        }
        await media("dark", false);
        check(`${prefix} ${name}: nothing wider than its box`, [...new Set(wide)], []);
      } catch (error) { out.push(`FAIL ${prefix} ${name}: ${String(error).slice(0, 300)}`); }
    }
  };
  const first = said("Switch to map-tiles.");
  await pictures("switch-card", asks, [
    ["ask", [first, asked2()]],
    ["new", [first, asked2({ isNew: true, along: 1 })]],
    ["planners", [first, asked2({ from: null, along: 0, work: [{ kind: "planner", title: "Harbor map" }] })]],
    ["long", [first, asked2({ from: "f".repeat(200), to: "a-very-long-branch-name/".repeat(9), work: LONG })]],
    ["switching", [first, asked2()], async () => { await never(); await asks.getByRole("button", { name: "Switch", exact: true }).click(); }],
    ["refused", [first, asked2()], async () => { await page.evaluate(() => { window.lk.answers.answerGit = { ok: false, error: "Nothing was switched: the open work has changed. Look at it again." }; }); await asks.getByRole("button", { name: "Switch", exact: true }).click(); }],
    // Under it, the lines of picture 14.
    ["switched", [said("Push main, then switch to map-tiles. I want to look at the harbor map."), asked2(), ended2("switched"), ...["Pushed 2 commits from main to GitHub.", "Switched to map-tiles. Your 3 uncommitted changes came along."].map((text, i) => ({ type: "notice", id: `git-${i}`, level: "info", text: `${text} From your message: “Push main, then switch to map-tiles. I want to look at the harbor map.”` }))]],
    ["not-switched", [first, asked2(), ended2("notSwitched")]],
  ]);

  // The card of a clash that the conversation merged (MergeCard), by keyboard alone. The project's state says what is on it.
  const merged = centre.getByRole("region", { name: "Merge to commit" });
  const FIX = { id: "pull-00000000000a", conversation: HEADER, branch: "main", remote: "GitHub", state: "ready", card: "fix-1", files: ["src/alerts/copy.ts", "src/map/tiles.ts", "src/map/zoom.ts", "src/old.ts", "logo.png"], total: 5 };
  const HAND = "@@ -4,9 +4,5 @@\n import { tide } from \"./tide\";\n-<<<<<<< HEAD\n-export const high = \"Tide is high\";\n-=======\n-export const high = \"High tide\";\n->>>>>>> GitHub\n+export const high = \"High tide now\";\n export const low = \"Low tide\";";
  const READ = { ok: true, files: [{ path: "src/alerts/copy.ts", diff: HAND }, { path: "src/map/tiles.ts", side: "yours" }, { path: "src/map/zoom.ts", side: "theirs" }, { path: "src/old.ts", side: "deleted" }, { path: "logo.png", word: "binary" }, { path: "src/help.ts", diff: "@@ -1 +1 @@\n-Tide\n+High tide", also: true }], total: 6 };
  const setFix = async (fix, read = READ) => { await page.evaluate(([fix, read]) => { const { lk } = window; lk.state.fixes = fix ? [fix] : undefined; if (read) lk.answers.gitFix = read; lk.push(); }, [fix, read]); await wait(60); };
  const fixCard = (n) => ({ type: "pullFix", id: `fix-${n}`, fix: FIX.id });
  const PULL = said("Pull main and merge the two versions of src/alerts/copy.ts and 4 more files. Show me the result before you commit.");
  const merges = async (fix = FIX, read = READ, ...more) => { await converse(); await setFix(fix, read); await emit(PULL, fixCard(1), ...more, idle); await wait(); };
  const press2 = (name) => merged.getByRole("button", { name, exact: true });
  const refuses = (error) => page.evaluate((error) => { window.lk.answers.answerGit = { ok: false, error }; }, error);
  await page.setViewportSize({ width: 1280, height: 800 });
  await converse(); await setFix(FIX);
  const [was3, had3] = [await at2(), await needs()];
  await emit(PULL, fixCard(1), idle); await wait();
  check("a merge's card: no focus taken, said once, and counted", [await at2() === was3, await centre.locator("[role=status]").evaluateAll((all) => all.filter((el) => el.textContent === "A merge is waiting for you").length), had3, await counts2()], [true, 1, 1, true]);
  check("  its files, each with what became of it", await merged.getByRole("listitem").evaluateAll((all) => all.map((el) => el.innerText.replace(/\s*\n+\s*/g, " "))), ["Edit src/alerts/copy.ts +1 −5", "src/map/tiles.ts Kept yours", "src/map/zoom.ts Took GitHub's", "src/old.ts Deleted", "logo.png Binary", "Edit src/help.ts +1 −1 Also changed"]);
  await merged.locator(".preview-line[aria-expanded]").first().focus();
  await key("Enter");
  check("  Enter opens a file and it keeps the focus", [await merged.locator("[aria-expanded=true]").count(), await merged.locator(".preview-body").count() > 0, await at2()], [1, true, "preview-line"]);
  await key("Space"); check("  Space closes it", await merged.locator("[aria-expanded=true]").count(), 0);
  // Each error, and the click again.
  const REASONS = ["main has moved since. Throw this away and pull again.", "Switch back to main first.", "Commit src/alerts/copy.ts and 2 more files first. This merge has its own versions of them.", "Move or rename .env first. This merge has its own version of it."];
  await press2("Commit").focus();
  const told = [];
  for (const reason of REASONS) { await refuses(reason); await key("Enter"); told.push([await merged.getByRole("alert").textContent() === reason, await endOf(merged), await off(merged), await at2()]); }
  check("  each refusal says why, and Commit works again with the focus kept", told, REASONS.map(() => [true, "", [null, null], "button button-primary"]));
  // The wait for the checkout, with its Cancel in the pane.
  await page.evaluate(() => { const { lk } = window; lk.answers.answerGit = () => new Promise((resolve) => { lk.commitDone = resolve; }); });
  await key("Enter"); await key("Enter");
  check("  Commit: said, busy, both off, the old reason gone", [await endOf(merged), await merged.getAttribute("aria-busy"), await off(merged), await merged.getByRole("alert").count()], ["Committing…", "true", ["true", "true"], 0]);
  await page.evaluate(() => { const { lk } = window; lk.state.checkout = { holder: { thread: "t", name: "Launch 2.4" }, waiting: [], merges: [] }; lk.state.git.working = { doing: "pull", count: 3, waits: true }; lk.push(); }); await wait();
  check("  it waits for the checkout, on the card and in the pane", [await endOf(merged), await page.locator(".git-pane").innerText().then((text) => /Pulling 3 commits\s+when Launch 2\.4 stops editing\./.test(text))], ["Commits when Launch 2.4 stops editing.", true]);
  await page.screenshot({ path: "shots/merge-card-wait-pane.png" });
  await page.locator(".git-pane").getByRole("button", { name: "Cancel" }).focus(); await calls(); await key("Enter");
  check("  Cancel in the pane asks for its end", await calls("cancelGitWait"), [["cancelGitWait", "pull"]]);
  await page.evaluate(() => { const { lk } = window; delete lk.state.checkout; delete lk.state.git.working; lk.push(); lk.commitDone({ ok: false, error: "Canceled. Nothing was changed." }); }); await wait();
  check("  canceled: it says so and takes a click again", [await merged.getByRole("alert").textContent(), await off(merged)], ["Canceled. Nothing was changed.", [null, null]]);
  await page.evaluate(() => { delete window.lk.answers.answerGit; });
  await press2("Commit").focus(); await key("Enter");
  check("  committed: the names stay, no buttons, the focus on the head, nothing counted, the card's id alone each time", [await endOf(merged), await merged.getByRole("button").count(), await merged.getByRole("listitem").allTextContents(), await at2(), await counts2(), [...new Set((await answers()).map(String))]], ["Committed", 0, FIX.files, "approval-head", false, ["fix-1,true"]]);
  await merges(); await press2("Throw away").focus(); await key("Enter");
  check("  thrown away: the same", [await endOf(merged), await merged.getByRole("button").count(), await at2(), await answers()], ["Thrown away", 0, "approval-head", [["fix-1", false]]]);
  // Files that can't be read, and Try again.
  await merges(FIX, { ok: false, error: "No git." });
  check("  not read: says so, and both buttons work", [await merged.getByRole("alert").textContent(), await merged.getByRole("button").allTextContents(), await off(merged)], ["Couldn't read the files.", ["Try again", "Commit", "Throw away"], [null, null]]);
  await setFix(FIX); await press2("Try again").focus(); await key("Enter"); await wait();
  check("  Try again reads them, and the focus stays on the files", [await merged.getByRole("listitem").count(), await at2()], [6, "merge-files"]);
  // A correction, live, and then in a page that was loaded again: the state answers for the card.
  await setFix({ ...FIX, card: "fix-2" }); await emit(fixCard(2), idle); await wait();
  check("  a newer version: only its card has buttons", [await merged.locator(".approval-end").allTextContents(), await merged.evaluateAll((all) => all.map((el) => el.querySelectorAll(".approval-actions button").length))], [["A newer version is below.", ""], [0, 2]]);
  await page.goto("about:blank"); await page.goto(`${index}?app&pane`);
  await page.evaluate(([h, events]) => { window.lk.logs[h].push(...events); }, [HEADER, [PULL, fixCard(1), fixCard(2)]]);
  await setFix({ ...FIX, card: "fix-2" });
  await page.getByRole("button", { name: /Fix the header/ }).first().click(); await wait(200);
  check("  after a reload, in the saved chat: the same, and counted", [await merged.locator(".approval-end").allTextContents(), await merged.last().getByRole("listitem").count(), await counts2()], [["A newer version is below.", ""], 6, true]);
  await merged.last().getByRole("button", { name: "Commit", exact: true }).focus(); await key("Enter");
  check("  and its click works", [await merged.locator(".approval-end").allTextContents(), await answers(), await at2()], [["A newer version is below.", "Committed"], [["fix-2", true]], "approval-head"]);
  await setFix(undefined);
  check("  no longer kept: a line", [await merged.count(), await centre.getByText("This merge is no longer kept.").count()], [0, 2]);

  // Its pictures.
  const PATHS = Array.from({ length: 200 }, (_, i) => `${"a-folder-with-a-long-name/".repeat(i % 7)}file-${i}.ts`);
  const fixed = (more = {}, read = READ) => async () => { await setFix({ ...FIX, ...more }, read); await wait(); };
  await pictures("merge-card", merged.last(), [
    ["ask", [PULL, fixCard(1)], fixed()],
    ["open", [PULL, fixCard(1)], async () => { await fixed()(); await merged.locator(".preview-line[aria-expanded]").first().click(); }],
    ["reading", [PULL, fixCard(1)], async () => { await page.evaluate(() => { window.lk.answers.gitFix = () => new Promise(() => {}); }); await fixed({}, null)(); }],
    ["unread", [PULL, fixCard(1)], fixed({}, { ok: false, error: "" })],
    ["refused", [PULL, fixCard(1)], async () => { await refuses(REASONS[2]); await fixed()(); await press2("Commit").click(); }],
    ["waits", [PULL, fixCard(1)], async () => { await never(); await fixed()(); await press2("Commit").click(); await page.evaluate(() => { const { lk } = window; lk.state.checkout = { holder: { thread: "t", name: "Launch 2.4" }, waiting: [], merges: [] }; lk.state.git.working = { doing: "pull", count: 3, waits: true }; lk.push(); }); }],
    ["newer", [PULL, fixCard(1), fixCard(2)], fixed({ card: "fix-2" })],
    ["committed", [PULL, fixCard(1)], fixed({ state: "committed" })],
    ["many", [PULL, fixCard(1)], fixed({ files: PATHS, total: 248 }, { ok: true, files: PATHS.map((path, i) => i % 3 ? { path, side: ["yours", "theirs"][i % 2] } : { path, diff: HAND }), total: 248 })],
    ["long-path", [PULL, fixCard(1)], async () => { await fixed({}, { ok: true, files: [{ path: PATHS[195], diff: HAND }, { path: PATHS[194], side: "yours" }], total: 2 })(); await merged.locator(".preview-line[aria-expanded]").first().click(); }],
  ]);

  // Both cards at their worst, in each look, at the smallest and the largest window.
  const words = (n, text) => text.repeat(Math.ceil(n / text.length)).slice(0, n);
  const LONGEST = words(200, "a-very-long-branch-name/"), OTHER = words(200, "harbor-office-tides-"), DEEP = `${words(297, "stations-with-a-long-name/")}.ts`;
  const TWELVE = Array.from({ length: 12 }, (_, i) => ({ kind: ["build", "ordered", "planner"][i % 3], title: `${i + 1} ${i === 1 ? "<b>Tide</b> " : ""}${words(80, i % 2 ? "Astationwithonewordthatneverends" : "Stations and their tides, day by day, ")}`.slice(0, 80), ...(i % 3 ? {} : { state: "ready to review", done: i, total: 12, ordered: true }) }));
  const MESSAGE = words(2000, "Pull main, merge the two versions of every station's words, then push it all and show me the harbor map. ");
  // As gitActions.ts draws it: the user's words on one line of at most 200 characters.
  const quotes = (id, text) => ({ type: "notice", id, level: "info", text: `${text} From your message: “${MESSAGE.slice(0, 199)}…”` });
  const BIG = `@@ -1,3000 +1,3000 @@\n${Array.from({ length: 3000 }, (_, i) => `${i % 2 ? "+" : "-"}const station${i} = "${words(60, "a line ")}";`).join("\n")}`;
  const MOST = { ok: true, total: 248, files: [
    { path: DEEP, diff: HAND }, { path: "src/huge.ts", diff: BIG }, { path: "data/tides.json", word: "long" }, { path: "logo.png", word: "binary" }, { path: "empty.txt", word: "empty" },
    { path: `yours/${DEEP}`.slice(0, 300), side: "yours" }, { path: "theirs.ts", side: "theirs" }, { path: "gone.ts", side: "deleted" }, { path: "<img src=x>.md", diff: HAND, also: true }, { path: `also/${DEEP}`.slice(0, 300), diff: HAND, also: true },
    ...Array.from({ length: 190 }, (_, i) => ({ path: `src/stations/${i}.ts`, side: ["yours", "theirs", "deleted"][i % 3] })),
  ] };
  const LONGFIX = { branch: LONGEST, remote: "a-remote-with-a-long-name-of-its-own", files: MOST.files.map((file) => file.path), total: 248 };
  const worstSwitch = asked2({ from: OTHER, to: LONGEST, work: TWELVE, along: 5000 });
  /** What must hold for a card: inside the transcript, nothing cut or outside it but a path's one line, its targets, its buttons whole and under the pointer, and the page still. */
  const holds2 = (card) => card.evaluate((el) => {
    const box = (e) => e.getBoundingClientRect(), own = box(el), port = box(el.closest(".chat-transcript")), shown = [...el.querySelectorAll("*")].filter((e) => e.checkVisibility() && !e.closest(".visually-hidden, svg, .preview-body"));
    const buttons = [...el.querySelectorAll(".approval-actions .button")];
    buttons.at(-1)?.scrollIntoView({ block: "end" });
    return {
      inside: own.left >= port.left && own.right <= port.right,
      wide: [...new Set(shown.filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).textOverflow !== "ellipsis").map((e) => e.className || e.tagName))],
      out: [...new Set(shown.filter((e) => box(e).left < own.left || box(e).right > own.right + .5).map((e) => e.className || e.tagName))],
      targets: [...el.querySelectorAll("button")].every((e) => box(e).height >= 24 && box(e).width >= 24),
      buttons: buttons.every((b) => { const r = box(b); return b.scrollWidth <= b.clientWidth && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest("button") === b; }),
      still: document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight && el.closest(".chat-transcript").scrollLeft === 0,
    };
  });
  const HOLDS2 = { inside: true, wide: [], out: [], targets: true, buttons: true, still: true };
  const sizes = [[900, 600], [1440, 900]];
  /** Draws one chat, then checks and photographs `cards` in every look. `at`: where each picture stands, by name. */
  const worst = async (name, draw, cards, at) => {
    await page.setViewportSize({ width: 1280, height: 800 }); await converse(); await draw(); await wait(120);
    for (const [look, scheme, solid] of looks.slice(0, 3)) {
      await media(scheme, solid);
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height }); await wait(80);
        const held = [];
        for (const card of await cards.all()) held.push(await holds2(card));
        check(`${name}, ${look}, ${width}×${height}`, held, held.map(() => HOLDS2));
        for (const [part, [spot, block]] of Object.entries(at)) {
          await spot().evaluate((el, block) => el.scrollIntoView({ block }), block); await wait(40);
          await page.screenshot({ path: `shots/worst-${name}-${part}-${look}-${width}.png` });
        }
      }
    }
    await media("dark", false);
  };
  const ends2 = (card) => ({ top: [() => card, "start"], end: [() => card, "end"] });
  await worst("switch", () => emit(said(MESSAGE), worstSwitch, idle), asks, ends2(asks));
  check("  each piece of open work, its markup as text, and the branches in full", [await asks.getByRole("listitem").count(), await asks.locator("b").count(), await asks.locator(".approval-title").textContent(), await asks.getByRole("button").allTextContents()], [12, 0, `Switch to ${LONGEST}?`, ["Switch", `Stay on ${OTHER}`]]);
  const line = centre.locator(".chat-notice").last();
  await worst("line", () => emit(said(MESSAGE), quotes("git-1", `Pushed 1284 commits from ${LONGEST} to a-remote-with-a-long-name-of-its-own.`), idle), line, { end: [() => line, "end"] });
  check("  the message is whole, and the line keeps inside", [await centre.getByText(MESSAGE.trim(), { exact: true }).count(), await line.evaluate((el) => el.scrollWidth <= el.clientWidth)], [1, true]);
  const fixes2 = async () => { await setFix({ ...FIX, ...LONGFIX }, MOST); await emit(PULL, fixCard(1), idle); await wait(200); };
  await worst("merge", fixes2, merged, ends2(merged));
  check("  200 files of 248, each with its word, and markup as text", [await merged.getByRole("listitem").count(), (await merged.getByRole("listitem").allInnerTexts()).slice(2, 8).map((text) => text.split("\n").at(-1)), await merged.getByRole("listitem").last().textContent(), await merged.locator("img, b").count()], [201, ["Too long to show", "Binary", "Empty", "Kept yours", "Took a-remote-with-a-long-name-of-its-own's", "Deleted"], "and 48 more files", 0]);
  await worst("merge-open", async () => { await fixes2(); for (const i of [3, 1, 0]) await merged.locator(".preview-line[aria-expanded]").nth(i).click(); }, merged, { path: [() => merged.getByRole("listitem").first(), "start"], huge: [() => merged.getByRole("listitem").nth(1), "start"], also: [() => merged.getByRole("listitem").nth(9), "start"] });
  const words3 = merged.getByRole("listitem").first().locator(".preview-text").first();
  check("  open, a path of 300 characters is read in full", await words3.evaluate((el) => [el.textContent.length, el.scrollWidth <= el.clientWidth]), [300, true]);
  // An ended switch, an older fix card and a new one, one after the other.
  const older = () => setFix({ ...FIX, card: "fix-2" });
  await worst("history", async () => { await older(); await emit(said("Switch to map-tiles."), asked2(), ended2("notSwitched"), PULL, fixCard(1), said("Keep the words from GitHub in src/alerts/copy.ts."), fixCard(2), idle); await wait(120); }, centre.locator(".approval-card"), { top: [() => asks, "start"], end: [() => merged.last(), "end"] });
  check("  only the last has buttons", [await centre.locator(".approval-card .approval-end").allTextContents(), await centre.locator(".approval-card").evaluateAll((all) => all.map((el) => el.querySelectorAll(".approval-actions button").length))], [["Not switched", "A newer version is below.", ""], [0, 0, 2]]);
  // Each reason, with the longest names it can hold, on both cards.
  const server = "Lokkit didn't answer. Check the project folder with git log, then try again.";
  const WHY = {
    switch: [`Nothing was switched: files on ${OTHER} are in the way of ${LONGEST}.`, "Nothing was switched: the open work has changed. Look at it again.", `Nothing was switched: ${LONGEST} is checked out in another folder.`, server],
    merge: [`${LONGEST} has moved since. Throw this away and pull again.`, `Switch back to ${LONGEST} first.`, `Commit ${DEEP} and 49 more files first. This merge has its own versions of them.`, `Move or rename ${DEEP} first. This merge has its own version of it.`, server],
  };
  for (const [name, card, press, draw] of [["switch", asks, () => asks.getByRole("button", { name: "Switch", exact: true }), () => emit(said("Switch."), worstSwitch, idle)], ["merge", merged, () => press2("Commit"), async () => { await setFix({ ...FIX, ...LONGFIX, files: [DEEP], total: 1 }, { ok: true, files: [{ path: DEEP, diff: HAND }], total: 1 }); await emit(PULL, fixCard(1), idle); }]]) {
    await page.setViewportSize({ width: 1280, height: 800 }); await converse(); await draw(); await wait();
    for (const [i, reason] of WHY[name].entries()) {
      await refuses(reason); await press().click(); await wait();
      for (const [look, scheme, solid] of looks.slice(0, 3)) {
        await media(scheme, solid);
        for (const [width, height] of sizes) {
          await page.setViewportSize({ width, height }); await wait(30);
          const got = [await card.getByRole("alert").textContent(), await holds2(card)], want = [reason, HOLDS2];
          if (JSON.stringify(got) !== JSON.stringify(want)) check(`${name}, reason ${i + 1}, ${look}, ${width}×${height}`, got, want);
          await card.evaluate((el) => el.scrollIntoView({ block: "end" }));
          if (i !== 3) await page.screenshot({ path: `shots/worst-${name}-reason-${i + 1}-${look}-${width}.png` });
        }
      }
      await media("dark", false);
    }
    check(`${name}: every reason is whole, with both buttons in reach, in every look`, [await off(card), await endOf(card)], [[null, null], ""]);
  }

  // The clock, last: it stays installed.
  await page.clock.install();
  await load("pane");
  await calls();
  await page.clock.fastForward(15_000); await wait();
  check("every 15 seconds the page asks for a read, and for no check", await calls("gitView", "gitFetch"), [["gitView"]]);
  await page.evaluate(() => window.lk.menu({ type: "toggle-threads" })); await wait();
  await page.clock.fastForward(15_000); await wait();
  check("with Conversations hidden there is no pane, and the reads go on", [await page.locator(".git-pane").count(), await calls("gitView", "gitFetch")], [0, [["gitView"]]]);
  await page.evaluate(() => { document.hasFocus = () => false; window.dispatchEvent(new Event("blur")); }); await calls();
  await page.clock.fastForward(60_000); await wait();
  check("without the focus nothing is asked", await calls("gitView", "gitFetch"), []);
  await page.clock.fastForward(9 * 60_000); await wait();
  await page.evaluate(() => { document.hasFocus = () => true; window.dispatchEvent(new Event("focus")); }); await wait();
  check("back after 10 minutes: a read and a check, at once", await calls("gitView", "gitFetch"), [["gitView"], ["gitFetch", false]]);
  return out.join("\n");
}
