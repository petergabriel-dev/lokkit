// The worker window on fixtures (`?app&window`, app.tsx): the bar in every state, the two panes of each split tab,
// nothing wider than its box, Escape, Refresh changes then Return, the rows of "…", a wrapped line's indent, Copy, and the
// time to pick a 10,000-line task. Run by run.sh; returns one PASS or FAIL line per check, a TIME line, and leaves the
// screenshots at 900×600 and 1440×900, light, dark and Reduce transparency, in out/ui-composer/shots/window-*.png.
async page => {
  const out = [];
  const check = (name, got, want) => out.push(`${JSON.stringify(got) === JSON.stringify(want) ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(want) ? "" : ` want ${JSON.stringify(want)}`}`);
  const wait = (ms = 150) => page.waitForTimeout(ms);
  const lk = (fn, arg) => page.evaluate(fn, arg);
  const count = (name) => lk((n) => window.lk.count(n), name);
  const modal = page.locator("dialog.worker-modal");
  const more = modal.locator(".worker-more");
  const MORE = "Details and actions";
  const focus = () => lk(() => { const at = document.activeElement; return at.getAttribute("role") === "textbox" ? "field" : at === document.body ? "body" : at.ariaLabel ?? at.textContent.trim(); });
  const isOpen = (loc) => loc.evaluate((el) => el.matches(":popover-open"));
  const acts = () => more.locator(".worker-act").allTextContents();
  const terms = () => more.locator("dt").allTextContents();
  const row = (kind, title) => page.locator(".centre main:not([hidden])").getByRole("group", { name: new RegExp(`^${kind}: ${title}`) });
  const cdp = await page.context().newCDPSession(page);
  const media = (scheme, rt) => cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-transparency", value: rt }] });
  const close = async () => { for (let i = 0; i < 3 && await modal.isVisible(); i++) { await page.keyboard.press("Escape"); await wait(80); } };
  const open = async (kind, title, tab) => {
    await close();
    await row(kind, title).getByRole("button", { name: "Open", exact: true }).click(); await wait();
    if (tab) { await modal.getByRole("tab", { name: tab, exact: true }).click(); await wait(250); }
  };

  // The bar fully inside the window, nothing wider than its box (a cut-off one-line name, by its ellipsis, is allowed), and
  // each pane of a split scrolling by itself: scrolling one moves neither the other nor the tab.
  const layout = (panes) => modal.evaluate((dialog, panes) => {
    const r = (el) => el.getBoundingClientRect(), d = r(dialog);
    const foot = dialog.querySelector(".worker-foot");
    const inside = (b) => b.top >= d.top - 0.5 && b.bottom <= d.bottom + 0.5 && b.left >= d.left - 0.5 && b.right <= d.right + 0.5 && b.bottom <= innerHeight + 0.5;
    const bar = foot ? [inside(r(foot)), [...foot.querySelectorAll("button, textarea, .agent-picker")].every((b) => b.checkVisibility() ? inside(r(b)) : true)] : null;
    const wide = [...dialog.querySelectorAll("*")].filter((el) => {
      if (!el.checkVisibility() || el.clientWidth === 0 || el.scrollWidth <= el.clientWidth + 1) return false;
      const s = getComputedStyle(el);
      return !(s.textOverflow === "ellipsis" && s.whiteSpace === "nowrap") && !el.closest(".visually-hidden");
    }).map((el) => el.className || el.tagName);
    let split = null;
    if (panes) {
      const [a, b] = panes.map((s) => dialog.querySelector(s)), scroll = dialog.querySelector(".worker-scroll");
      const free = [a, b].map((p) => /auto|scroll/.test(getComputedStyle(p).overflowY));
      const alone = [a, b].map((p, i) => {
        const other = [b, a][i], top = r(other).top, was = other.scrollTop;
        p.scrollTop = 1e6;
        const moved = p.scrollHeight > p.clientHeight ? p.scrollTop > 0 : true;
        const ok = moved && other.scrollTop === was && r(other).top === top && scroll.scrollTop === 0;
        p.scrollTop = 0;
        return ok;
      });
      split = [free, alone, scroll.scrollHeight <= scroll.clientHeight + 1];
    }
    return { bar, wide, split };
  }, panes);

  // A throw is one FAIL line after the checks that ran, never the only line.
  try {
  await wait(250);
  // The merged Build: its row was placed while it was active; merged now, as main does after a merge.
  await lk(() => { Object.assign(window.lk.state.builds.find((b) => b.id === "b-00000000000e"), { status: "merged", ready: false, mergedAt: "2026-12-22T09:50:00.000Z" }); window.lk.push(); }); await wait();
  const rows = await page.locator(".centre main:not([hidden]) .work-card").evaluateAll((rows) => rows.map((r) => r.getAttribute("aria-label").split(",")[0]));
  check("the fixture's rows", ["Build: Ship the review split", "Build: Tidy the footer", "Build: Rename the store", "Build: Move the settings", "Build: Add the search box", "Planner: Plan the header"].filter((r) => !rows.includes(r)), []);
  // The plan-change Build's session runs.
  await lk(() => window.lk.opened(window.lk.state.builds.find((b) => b.planChange).thread)); await wait(200);

  // Every state of the table, at both sizes: its bar, its panes, nothing too wide.
  const REVIEW = [".review-list", ".review-changes"], PLAN = [".worker-doc", ".worker-tasks"];
  const states = [
    ["ready", "Build", "Ship the review split", "Review", REVIEW, true],
    ["refused for uncommitted files", "Build", "Tidy the footer", "Review", REVIEW, true],
    ["refused", "Build", "Rename the store", "Review", REVIEW, true],
    ["a waiting merge", "Build", "Move the settings", "Review", REVIEW, true],
    ["a plan change", "Build", "Add the search box", "Plan & tasks", PLAN, true],
    ["the planner's draft", "Planner", "Plan the header", "Plan", PLAN, true],
  ];
  for (const [width, height] of [[900, 600], [1440, 900]]) {
    await page.setViewportSize({ width, height }); await wait();
    for (const [name, kind, title, tab, panes, bar] of states) {
      await open(kind, title, tab);
      const got = await layout(panes);
      check(`${width}×${height}, ${name}: the bar inside, both panes scroll alone, nothing too wide`, [got.bar, got.split, got.wide], [bar ? [true, true] : null, [[true, true], [true, true], true], []]);
    }
  }
  await close();

  // What each state shows: the bar's words and buttons.
  const barOf = () => modal.locator(".worker-foot").evaluate((f) => [f.querySelector(".worker-bar-text, .checkout-wait-title, .worker-bar-cap")?.textContent ?? "", [...f.querySelectorAll("button")].filter((b) => b.checkVisibility()).map((b) => b.textContent)]);
  await open("Build", "Ship the review split", "Review");
  check("ready: the sentence, Request changes… and Merge…", await barOf(), ["4 commits, ready to go into main", ["Request changes…", "Merge…"]]);
  await open("Build", "Tidy the footer", "Review");
  check("refused for uncommitted files", [await barOf(), await modal.locator(".review-changes .review-refused-title").first().textContent()], [["Merge refused. Commit the changes above first.", ["Request changes…", "Merge…"]], "Merge refused. Nothing was changed."]);
  await open("Build", "Rename the store", "Review");
  check("refused otherwise: the reason at the top of the changes", [await barOf(), await modal.locator(".review-changes .review-refused-title").textContent()], [["Can't merge yet. See why above.", ["Request changes…", "Merge…"]], "The Build's worktree has changes that aren't committed. Ask the agent to finish them (Request changes), or discard the Build."]);
  await open("Build", "Move the settings", "Review");
  check("a waiting merge: the wait above the buttons", await barOf(), ["Merge waits for the checkout", ["Cancel merge", "Request changes…", "Merge…"]]);
  await open("Build", "Add the search box", "Plan & tasks");
  check("a plan change: the sentence, Dismiss and Approve revision…", await barOf(), ["Adds 2 tasks. Removes 2 tasks. The 1 finished task stays as it is.", ["Dismiss", "Approve revision…"]]);
  check("its tasks: the revised list, New, then Removed", await modal.locator(".worker-task-list").evaluateAll((lists) => lists.map((l) => [...l.children].map((li) => li.textContent))),
    [["doneRead a commit's diff into files", "2Build the search indexNew", "3Touch several files", "4Query the indexNew"], ["–Add the 10,000-line fixture", "–Tidy up"]]);
  await open("Planner", "Plan the header", "Plan");
  check("the planner's draft with a Build request: Build with, the picker, Approve Build…", await modal.locator(".worker-foot").evaluate((f) => [f.querySelector(".worker-bar-line").textContent.startsWith("Build with"), [...f.querySelectorAll("button")].map((b) => b.textContent)]), [true, ["Claude Code · Default", "Approve Build…"]]);

  // "…": each row of its action table, and the details.
  await open("Build", "Add the search box", "Chat");
  check("… on a running Build", [await acts(), await terms()], [["Pause Build", "Discard Build…"], ["From", "Agent", "Branch", "Access"]]);
  await open("Build", "Ship the review split", "Chat");
  check("… on a paused Build, Resume in the header", [await acts(), await modal.locator(".worker-head .worker-resume").textContent()], [["Discard Build…"], "Resume"]);
  await modal.getByRole("tab", { name: "Review" }).click(); await wait(250);
  check("… on Review: Refresh changes first", await acts(), ["Refresh changes", "Discard Build…"]);
  await open("Planner", "Plan the header", "Chat");
  check("… on a closed planner with a saved chat", [await acts(), await terms()], [["Resume planner"], ["From", "Agent", "Access"]]);
  await modal.getByRole("tab", { name: "Plan" }).click(); await wait(250);
  check("… on its Plan tab with a draft: Clear draft too", await acts(), ["Resume planner", "Clear draft"]);
  await more.locator(".worker-act", { hasText: "Resume planner" }).evaluate((b) => b.click()); await wait(300);
  await modal.getByRole("tab", { name: "Chat" }).click(); await wait(150);
  check("… on a running planner", await acts(), ["End planner"]);
  await close();
  const merged = row("Build", "Fix the login form");
  if (await merged.count()) {
    await open("Build", "Fix the login form", "Review");
    check("… on a merged Build: the details only; no bar, and the server's words in the empty state's place", [await acts(), (await terms()).includes("Branch"), await modal.locator(".worker-foot").count(), await modal.locator(".review-empty").textContent()], [[], true, 0, "Build b-00000000000e is merged, so there's nothing to review."]);
  } else out.push("FAIL a merged Build's row: none in the conversation");

  // Escape closes "…" first, then the window.
  await open("Build", "Ship the review split", "Review");
  await modal.getByRole("button", { name: MORE }).click(); await wait(80);
  const first = [await isOpen(more), await modal.isVisible()];
  await page.keyboard.press("Escape"); await wait(80);
  const second = [await isOpen(more), await modal.isVisible(), await focus()];
  const presses = [];
  for (let i = 0; i < 3 && await modal.isVisible(); i++) { const tip = await page.locator(".tooltip:popover-open").count(); await page.keyboard.press("Escape"); await wait(80); presses.push(tip ? "tooltip" : "window"); }
  check("Escape: … first, then the window", [first, second, presses.at(-1), await modal.isVisible()], [[true, true], [false, true, MORE], "window", false]);

  // Refresh changes by keyboard, then Return again: one review asked for, focus on "…", no merge request.
  await open("Build", "Ship the review split", "Review");
  const reviews = await count("reviewBuild");
  await modal.getByRole("button", { name: MORE }).focus(); await page.keyboard.press("Enter"); await wait(80);
  await more.getByRole("button", { name: "Refresh changes" }).focus();
  await page.keyboard.press("Enter"); await wait(250);
  const after = [await count("reviewBuild") - reviews, await focus()];
  await page.keyboard.press("Enter"); await wait(250);
  check("Refresh changes, then Return: no merge", [after, await count("mergeBuild"), await count("reviewBuild") - reviews], [[1, MORE], 0, 1]);
  await close();

  // A wrapped, indented line: it carries on (indent + 2)ch in; Copy says Copied once, and copies the file's new code.
  await page.setViewportSize({ width: 900, height: 600 }); await wait();
  await open("Build", "Ship the review split", "Review");
  const file = modal.locator(".diff-file").filter({ has: page.locator(".diff-path", { hasText: "src/a.ts" }) });
  check("a wrapped, indented line: (8 + 2)ch", await file.locator('code[data-in="8"]').evaluate((code) => {
    const probe = document.createElement("span");
    probe.style.cssText = "display: inline-block; width: 10ch";
    code.append(probe);
    const ten = probe.getBoundingClientRect().width;
    probe.remove();
    const s = getComputedStyle(code), lines = Math.round(code.getBoundingClientRect().height / parseFloat(s.lineHeight));
    return [lines > 1, Math.abs(parseFloat(s.paddingLeft) - ten) < 0.5, Math.abs(parseFloat(s.textIndent) + ten) < 0.5];
  }), [true, true, true]);
  await lk(() => { window.copied = []; window.addEventListener("copy", (e) => window.copied.push(e.clipboardData.getData("text/plain"))); });
  await file.getByRole("button", { name: /^Copy/ }).click(); await wait(100);
  const want = await file.evaluate((f) => [...f.querySelectorAll('.diff-line:is([data-m="ctx"], [data-m="add"]) code')].map((c) => c.textContent).join("\n"));
  check("Copy: one Copied, the file's new code", [await modal.getByRole("status").filter({ hasText: /^Copied$/ }).count(), await lk(() => window.copied), (await lk(() => window.copied[0])).includes("        return")], [1, [want], true]);

  // Picking the 10,000-line task: the time from the click until its changes are in the page and laid out (polled each
  // task, then a forced layout, so it doesn't wait on a frame a hidden window may never draw), and to the next frame
  // when one comes within a second.
  const time = await modal.locator(".review-pick").filter({ hasText: "Add the 10,000-line fixture" }).evaluate(async (button) => {
    const path = () => document.querySelector(".review-changes .diff-path")?.textContent;
    const start = performance.now();
    button.click();
    while (path() !== "test/big.txt" && performance.now() - start < 3000) await new Promise((r) => setTimeout(r, 0));
    document.querySelector(".review-changes .diff-file").getBoundingClientRect();
    const drawn = Math.round(performance.now() - start);
    const frame = await new Promise((done) => {
      const late = setTimeout(() => done(null), 1000);
      requestAnimationFrame(() => { clearTimeout(late); done(Math.round(performance.now() - start)); });
    });
    return [drawn, frame, path()];
  });
  out.push(`TIME picking the 10,000-line task: ${time[0]} ms to render and lay out, ${time[1] === null ? "no frame within 1 s" : `${time[1]} ms to the next frame`} (target under 100 ms)`);
  check("the 10,000-line task, picked under 100 ms", [time[2], time[0] < 100], ["test/big.txt", true]);
  await close();

  // Screenshots: both sizes, light and dark, glass and solid, of each state.
  const shots = [
    ["review", "Build", "Ship the review split", "Review"], ["offers", "Build", "Tidy the footer", "Review"], ["refused", "Build", "Rename the store", "Review"],
    ["waiting", "Build", "Move the settings", "Review"], ["change", "Build", "Add the search box", "Plan & tasks"], ["plan", "Planner", "Plan the header", "Plan"],
    ["chat", "Planner", "Plan the header", "Chat"], ["notes", "Planner", "Plan the header", "Notes"],
  ];
  // A slow machine can make one step miss its time: that is a FAIL line, and the checks above still report.
  let taken = 0;
  try {
  for (const [width, height] of [[900, 600], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    for (const scheme of ["light", "dark"]) for (const rt of ["no-preference", "reduce"]) {
      await media(scheme, rt);
      for (const [name, kind, title, tab] of shots) {
        await open(kind, title, tab);
        await page.mouse.move(1, 1); await wait(100);
        await page.screenshot({ path: `shots/window-${width}x${height}-${scheme}-${rt === "reduce" ? "solid" : "glass"}-${name}.png` });
        taken++;
      }
      await open("Build", "Ship the review split", "Review");
      await modal.getByRole("button", { name: MORE }).click(); await wait(150);
      await page.screenshot({ path: `shots/window-${width}x${height}-${scheme}-${rt === "reduce" ? "solid" : "glass"}-more.png` });
      taken++;
    }
  }
  out.push(`PASS screenshots taken: ${taken}`);
  } catch (e) {
    out.push(`FAIL screenshots: ${String(e.message).split("\n")[0]}, after ${taken}`);
  }
  await media("light", "no-preference");

  // A merge the server refused: the commit that was reviewed, asked for once; the review is read again once, and the reason stays over it.
  await open("Build", "Ship the review split", "Review");
  const readBefore = await count("reviewBuild");
  await lk(() => { window.lk.answers.mergeBuild = { ok: false, error: "Merge refused. The branch moved after this review.", files: ["src/a.ts"] }; });
  await modal.getByRole("button", { name: "Merge…" }).click(); await wait(300);
  check("a refused merge: the reviewed commit, the review read again once, and the reason still shown", [await lk(() => window.lk.calls.filter((c) => c.name === "mergeBuild").map((c) => c.args)), await count("reviewBuild") - readBefore, await modal.locator(".review-error").allTextContents(), await modal.locator(".review-list").count()], [[["b-00000000000a", "a".repeat(40)]], 1, ["Merge refused. The branch moved after this review.\nsrc/a.ts"], 1]);
  await close();

  // A card in a Build's chat is only a record: nothing to press, and a click on it sends nothing.
  const asked = (name) => lk((n) => window.lk.calls.filter((c) => c.name === n).map((c) => c.args), name);
  await open("Build", "Add the search box", "Chat");
  await lk(() => window.lk.emit(window.lk.state.builds.find((b) => b.planChange).thread, { type: "proposal", id: "card", ui: 'root = ProposalCard("Another agent fits this.", [SetModel("opus", "high"), SwitchAgent("codex", "gpt"), PlanHandoff("claude", "opus", "high")])', summary: "Suggestion: another agent" })); await wait();
  const record = modal.locator(".chat-proposal"), buttons = await record.getByRole("button").count();
  for (const part of [record.locator(".chat-proposal-reason"), ...await record.locator(".chat-proposal-actions > *").all()]) await part.click({ timeout: 2000 }).catch(() => {});
  await wait();
  check("a card in a Build's chat: no button, and a click on it sends nothing", [await record.count(), buttons, await count("setModel"), await count("switchSession"), await count("planHandoff")], [1, 0, 0, 0, 0]);
  await close();

  // A new plan change goes to its planner by itself, once, however often the state comes, and the conversation stays in view.
  const CHANGE = "b-00000000000f";
  const inView = () => page.locator('.threads .thread[aria-current="true"]').evaluateAll((all) => all.map((el) => el.id));
  const viewed = await inView();
  const propose = (change) => lk(([id, change]) => { window.lk.state.builds.find((b) => b.id === id).planChange = change; window.lk.push(); window.lk.push(); }, [CHANGE, change]);
  await lk((id) => { window.lk.answers.deliverPlanChange = { ok: true, session: { ok: true, session: { id: `th-p-${id.slice(2)}`, cli: "claude", mode: "plan", version: "1.0", expectedVersion: "1.0" } } }; }, CHANGE);
  await propose({ reason: "Task 3 needs a new file.", at: "2026-12-22T10:01:00.000Z", delivered: false }); await wait(250);
  await lk(() => window.lk.push()); await wait();
  check("a plan change goes to its planner by itself, once, and the conversation stays selected", [await asked("deliverPlanChange"), await inView(), await modal.isVisible()], [[[CHANGE]], viewed, false]);
  // One that failed waits for the user's click.
  await propose({ reason: "Task 3 needs a new file.", at: "2026-12-22T10:02:00.000Z", delivered: false, error: "Not signed in." }); await wait(250);
  const alone = await count("deliverPlanChange") - 1;
  await open("Build", "Add the search box", "Chat");
  await modal.getByRole("button", { name: "Send to planner again" }).click(); await wait(250);
  check("a plan change that failed isn't sent again by itself; Send to planner again sends it once", [alone, (await asked("deliverPlanChange")).slice(1)], [0, [[CHANGE]]]);
  // Dismiss, as main does it: the change goes, and the Build's session runs again. The first press takes the line away, so both come before the page draws again.
  await lk((id) => { window.lk.answers.dismissPlanChange = () => { const build = window.lk.state.builds.find((b) => b.id === id); delete build.planChange; window.lk.push(); return { ok: true, session: { ok: true, session: { id: build.thread, cli: "claude", mode: "build", version: "1.0", expectedVersion: "1.0" } } }; }; }, CHANGE);
  await modal.getByRole("button", { name: "Dismiss proposal" }).evaluate((el) => { el.click(); el.click(); }); await wait(250);
  check("Dismiss proposal, pressed twice: one request, and its line is gone", [await asked("dismissPlanChange"), await modal.getByRole("button", { name: "Dismiss proposal" }).count()], [[[CHANGE]], 0]);
  await close();
  } catch (e) {
    out.push(`FAIL ${String(e.message).split("\n")[0]}`);
  }
  return out.join("\n");
}
