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
  check("it opens with the focus in the field, and asks for a check nobody pressed for", [await list.count(), await focused(), await page.locator(".git-branch").getAttribute("aria-expanded"), await calls("gitBranches", "gitFetch")], [1, "Find a branch", "true", [["gitBranches", ""], ["gitFetch", false]]]);
  check("the groups, the last one folded", await groups(), [RECENT, REMOTE, FOLDED]);
  check("a dialog named Branches, the current branch marked", [await page.getByRole("dialog", { name: "Branches" }).count(), await page.locator(".branch-row[aria-current=true]").textContent()], [1, "mainToday"]);
  await type("ti");
  check("a search opens the fold", await groups(), [["Recent", "map-tiles", "station-search"], ["On GitHub only", "tide-chart-ios"], ["Already in main1", "tide-icons"]]);
  await type("zz");
  check("nothing matches", [await groups(), await page.locator(".branch-note").textContent()], [[], "No branch matches “tizz”."]);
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
  check("a check that worked: just now, and the list is read again", [await foot(), await calls("gitBranches"), await page.locator(".git-work").textContent()], [["Checked GitHub just now", "Check now"], [["gitBranches", ""]], "3 uncommitted3 to pull"]);
  await key("Escape");
  check("Escape closes only the list, and the focus is on the branch", [await list.count(), await focused(), await page.locator(".git-branch").getAttribute("aria-expanded"), await calls("stop")], [0, "Branch: main", "false", []]);
  await key("Tab");
  check("Tab goes on to Conversations", await focused(), "New conversation");
  await page.evaluate(() => window.lk.menu({ type: "focus-threads" })); await wait();
  check("F6 goes to the conversations", await page.evaluate(() => document.activeElement.classList.contains("thread")), true);

  // By pointer.
  await page.locator(".git-branch").click(); await wait(150);
  await page.getByRole("button", { name: "Check now" }).dblclick(); await wait(150);
  check("a double click on Check now doesn't cancel it", await foot(), ["Checking GitHub…", "Cancel"]);
  await page.locator(".branch-row").nth(1).click(); await wait();
  check("a click on a row does nothing", [await list.count(), await calls("switchBranch")], [1, []]);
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
  check("Try again reads it, and the focus goes to the field", [await groups(), await focused()], [[RECENT, REMOTE, FOLDED], "Find a branch"]);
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
      for (const name of await page.evaluate(() => Object.keys(window.lk.gitCases))) {
        await page.evaluate((name) => { window.lk.state.git = structuredClone(window.lk.gitCases[name]); window.lk.push(); }, name); await wait(40);
        const { cut: short, out: past } = await fits(".git-pane");
        if (short.length) cut[name] = short;
        outside.push(...past);
        await page.screenshot({ path: `shots/git-pane-${at}-${name}.png`, clip: { x: 0, y: 0, width: 264, height: 96 } });
      }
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
      check("  an empty search", [await page.locator(".branch-group").count(), await page.locator(".branch-note").evaluate((el) => el.scrollWidth <= el.clientWidth)], [0, true]);
      await page.screenshot({ path: `shots/git-none-${at}.png`, clip: { x: 0, y: 0, width: 360, height: 320 } });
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
  const room = await page.evaluate(() => {
    const box = (el) => el.getBoundingClientRect();
    const [column, git, conversations, add, usage] = [".left", ".git-pane", ".threads", ".threads-new", ".usage"].map((s) => box(document.querySelector(s)));
    const rows = [...document.querySelectorAll(".threads .thread")].filter((el) => {
      const r = box(el);
      return r.top >= add.bottom && r.bottom <= conversations.bottom && document.elementFromPoint(r.left + 20, r.top + 4)?.closest(".thread") === el && document.elementFromPoint(r.left + 20, r.bottom - 4)?.closest(".thread") === el;
    }).length;
    const own = document.querySelector(".usage-list");
    return { rows: rows >= 3, order: git.bottom < conversations.top && add.top >= conversations.top && conversations.bottom < usage.top, usage: usage.height <= column.height * 0.4, inside: own.scrollHeight > own.clientHeight, page: document.documentElement.scrollHeight <= innerHeight };
  });
  check("900×600 with both Usage rows open: New conversation and three conversations stay in sight, and Usage scrolls inside", room, { rows: true, order: true, usage: true, inside: true, page: true });
  await page.screenshot({ path: "shots/git-room.png" });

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
