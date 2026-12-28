// The plan in its planner's chat, in the whole window on fixtures: a saved log, a first draft that loads while the view follows, a revision, the earlier version folded, keyboard use, what an approval sends, a draft replaced before the click, a Build's revision, and the card at four viewports. Run by run.sh; returns one PASS or FAIL line per check, and leaves the card's screenshots, light and dark, in out/ui-composer/shots.
async page => {
  const HEADER = "123e4567-e89b-42d3-a456-426614174000", PLANNER = "123e4567-e89b-42d3-a456-426614174002";
  const ONE = "p-00000000000a", TWO = "p-00000000000b", THREE = "p-00000000000c", BUILT = "p-00000000000d", BUILD = "b-0123456789ab";
  const out = [];
  const check = (name, got, want) => out.push(`${JSON.stringify(got) === JSON.stringify(want) ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(want) ? "" : ` want ${JSON.stringify(want)}`}`);
  const wait = (ms = 150) => page.waitForTimeout(ms);
  const lk = (fn, arg) => page.evaluate(fn, arg);
  const sent = (name) => lk((n) => window.lk.calls.filter((c) => c.name === n).map((c) => c.args), name);
  const modal = page.locator("dialog.worker-modal");
  const pane = modal.locator(".chat-transcript");
  const card = (id) => pane.locator(`.plan-card[data-plan="${id}"]`);
  const summary = (id) => card(id).locator("summary");
  const label = (id) => card(id).getAttribute("aria-label");
  const isOpen = (id) => card(id).locator("details").evaluate((el) => el.open);
  // The card's own buttons: a code block's toggle and Copy (chat previews, D14) aren't its actions.
  const actions = (id) => card(id).locator("button:not(.preview button)");
  const gap = () => pane.evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight));
  const row = page.locator(".centre main:not([hidden])").getByRole("group", { name: /^Planner: Plan the header/ });
  const needs = async () => [await row.getAttribute("aria-label"), await row.getAttribute("data-needs")];
  const emit = (event) => lk(([id, event]) => window.lk.emit(id, event), [PLANNER, event]);
  const turn = async (...events) => { for (const e of [{ type: "status", status: "working" }, ...events, { type: "status", status: "idle" }]) await emit(e); };
  const notice = (id, title) => ({ type: "notice", id: `plan-${id}`, level: "info", text: `Plan saved: ${title} (${id})`, plan: id });

  const shot = (name) => page.screenshot({ path: `shots/plan-${name}.png` });

  await wait(200);
  await lk(({ PLANNER, ONE, TWO, THREE, BUILT }) => {
    const { lk } = window;
    const body = (title, tasks) => `# ${title}\n\n## Summary\n\nThe **header** stays. <img src=x onerror="window.planRan=1"> [a link](https://example.com)\n\n\`\`\`sh\n${"a-very-long-command --with-a-flag ".repeat(12)}\n\`\`\`\n\n| ${"Column | ".repeat(14)}\n|${" --- |".repeat(14)}\n| ${"averylongcellvalue | ".repeat(14)}\n\n## Section 4 — Tasks\n\n${Array.from({ length: tasks }, (_, i) => `- [ ] Task ${i + 1}\n  - **Given** a header **When** it's drawn **Then** it fits`).join("\n")}\n\nThe last line.`;
    const plan = (id, minute, extra = {}) => ({ id, thread: PLANNER, title: "Fix the header's height", status: "draft", sha256: "x", bytes: 1, taskCount: 60, createdAt: `2026-12-22T10:0${minute}:00.000Z`, ...extra });
    lk.plan = plan;
    for (const id of [ONE, TWO, THREE, BUILT]) lk.texts[id] = body("Fix the header's height", 60);
    for (const id of [TWO, THREE]) lk.diffs[id] = [{ heading: "## Summary", change: "same" }, { heading: "## Section 4 — Tasks", change: "changed", lines: ["- - [ ] Old task", "+ - [ ] New task"] }];
    lk.save = (id, minute, extra) => {
      const before = lk.state.plans.find((p) => p.thread === PLANNER && p.status === "draft");
      if (before) Object.assign(before, { status: "cleared", replacedBy: id });
      lk.state.plans.push(plan(id, minute, { ...(before ? { basedOn: before.id } : {}), ...extra }));
      lk.push();
    };
    lk.save(ONE, 1);
  }, { PLANNER, ONE, TWO, THREE, BUILT });

  // A closed planner's saved log draws the same card, with its approval.
  await lk(([id, event]) => window.lk.logs[id].push(event), [PLANNER, notice(ONE, "Fix the header's height")]);
  await row.getByRole("button", { name: "Open" }).click(); await wait(250);
  check("a saved log: the draft, open, with its approval", [await label(ONE), await isOpen(ONE), await actions(ONE).allTextContents()], ["Plan: Fix the header's height, Draft", true, ["Claude Code · Default", "Approve Build…"]]);
  await lk((id) => { window.lk.logs[id].pop(); }, PLANNER);
  await modal.getByRole("button", { name: "Details and actions" }).click();
  await modal.locator(".worker-more").getByRole("button", { name: "Resume planner" }).click(); await wait(300);

  // Live: the notice, then its long text; a view that follows stays at the end, where the approval is.
  await lk(() => { window.lk.delay = 500; });
  await emit({ type: "status", status: "working" });
  await emit(notice(ONE, "Fix the header's height")); await wait(100);
  check("loading, at the bottom", [await card(ONE).getByText("Loading…").count(), await gap()], [1, 0]);
  await shot("loading");
  await wait(700);
  check("loaded, still at the bottom", [await card(ONE).getByText("Loading…").count(), await card(ONE).getByText("The last line.").count(), await gap()], [0, 1, 0]);
  await lk(() => { window.lk.delay = 30; });
  await emit({ type: "text", id: "t1", text: "Check task 2." }); await emit({ type: "status", status: "idle" }); await wait();
  check("the text, then the approval", await card(ONE).evaluate((el) => el.querySelector(".chat-prose").getBoundingClientRect().bottom <= el.querySelector(".button-primary").getBoundingClientRect().top), true);
  check("agent text only: no image, link or script ran", [await card(ONE).locator("img, a").count(), await lk(() => "planRan" in window)], [0, false]);
  check("its row: Plan ready, needs you", await needs(), ["Planner: Plan the header, Plan ready", "true"]);

  // A reply: the row no longer asks.
  await turn({ type: "user", id: "u2", text: "Change task 2" }, { type: "text", id: "t2", text: "On it." }); await wait();
  check("replied to: Plan ready, but not asking", await needs(), ["Planner: Plan the header, Plan ready", null]);

  // A revision: its changes, then the whole plan; the one before folds to a line and reads nothing more.
  await pane.evaluate((el) => { el.scrollTop = el.scrollHeight; }); await wait();
  await lk((id) => window.lk.save(id, 2), TWO);
  await turn(notice(TWO, "Fix the header's height"), { type: "text", id: "t3", text: "Task 2 changed." }); await wait(300);
  check("the earlier version folds, with no approval", [await label(ONE), await isOpen(ONE), await actions(ONE).count()], ["Plan: Fix the header's height, Replaced by a newer version", false, 0]);
  check("the revision: changes first, then the plan", [await label(TWO), await isOpen(TWO), await card(TWO).evaluate((el) => { const top = (s) => el.querySelector(s).getBoundingClientRect().top; return top(".plan-changes") < top(".chat-prose") && top(".chat-prose") < top(".button-primary"); })], ["Plan: Fix the header's height, Draft", true, true]);
  check("still at the bottom; a new version asks again", [await gap(), (await needs())[1]], [0, "true"]);

  // The keyboard: Tab order follows reading order; Enter and Space open and fold; the view stays where the user is.
  const reads = async () => (await sent("getPlan")).filter(([id]) => id === ONE).length;
  const before = await reads();
  await summary(ONE).focus(); await page.keyboard.press("Tab"); await page.keyboard.press("Shift+Tab"); await wait();
  check("a visible ring", await summary(ONE).evaluate((el) => { const s = getComputedStyle(el); return [s.outlineStyle, s.outlineWidth]; }), ["solid", "2px"]);
  await shot("folded-focus");
  const top = () => summary(ONE).evaluate((el) => Math.round(el.getBoundingClientRect().top));
  const at = await top();
  await page.keyboard.press("Enter"); await wait(250);
  check("Enter opens it and reads it then; the view stays", [await isOpen(ONE), await reads() - before, await card(ONE).getByText("The last line.").count(), await actions(ONE).count(), await top()], [true, 1, 1, 0, at]);
  await page.keyboard.press("Space"); await wait();
  check("Space folds it", [await isOpen(ONE), await top()], [false, at]);
  await summary(TWO).focus();
  const stops = [];
  for (let i = 0; i < 12 && stops.at(-1) !== "Approve Build…"; i++) { await page.keyboard.press("Tab"); stops.push(await lk(() => { const el = document.activeElement; return el.closest(".plan-card") ? (el.matches(".agent-picker") ? "picker" : el.tagName === "BUTTON" ? el.textContent : "scrolls") : "outside"; })); }
  check("Tab goes through the card to its approval", [stops.at(-1), stops.includes("outside"), stops.at(-2)], ["Approve Build…", false, "picker"]);

  // An approval sends this card's own plan; Cancel in Lokkit's confirmation says nothing.
  await lk(() => { window.lk.answers.approveBuild = () => new Promise((resolve) => setTimeout(() => resolve({ ok: false, error: "Canceled.", canceled: true }), 300)); });
  await page.keyboard.press("Enter"); await page.keyboard.press("Enter"); const starting = await actions(TWO).last().textContent(); await shot("starting"); await wait(450);
  check("while it starts", starting, "Starting…");
  check("one request, for this plan, with no agent: nothing was picked", await sent("approveBuild"), [[TWO, {}]]);
  check("canceled: as it was", [await actions(TWO).allTextContents(), await card(TWO).getByRole("alert").count()], [["Claude Code · Default", "Approve Build…"], 0]);

  // The picker: choosing sends nothing; Approve Build sends what it shows. A new agent resets the model and effort.
  const picker = card(TWO).locator(".agent-picker"), open = page.locator(".agent-pane:popover-open");
  const pick = async (name) => { await open.getByRole("radio", { name }).press("Space"); await wait(50); };
  const isModal = () => modal.evaluate((el) => el.open);
  await picker.click(); await wait(); await shot("picker");
  await pick(/^Opus/); await pick("high");
  check("a model and an effort: shown, and nothing sent", [await picker.textContent(), (await sent("approveBuild")).length], ["Claude Code · Opus · high", 1]);
  await page.keyboard.press("Escape"); await wait();
  check("Escape closes only the picker", [await open.count(), await isModal(), await picker.evaluate((el) => el === document.activeElement)], [0, true, true]);
  const cancel = () => lk(() => { window.lk.answers.approveBuild = { ok: false, error: "Canceled.", canceled: true }; });
  await cancel(); await card(TWO).getByRole("button", { name: "Approve Build…" }).click(); await wait();
  check("Approve Build sends them, and no agent", (await sent("approveBuild"))[1], [TWO, { model: "opus", effort: "high" }]);
  await picker.click(); await wait(); await pick(/^Codex/); await page.keyboard.press("Escape"); await wait();
  await cancel(); await card(TWO).getByRole("button", { name: "Approve Build…" }).click(); await wait();
  check("another agent: sent, on its default", [await picker.textContent(), (await sent("approveBuild"))[2]], ["Codex · Default", [TWO, { cli: "codex" }]]);

  // Replaced before the click was handled: the refusal shows on the card, folded by then.
  const REFUSED = `Plan ${TWO} is cleared; only a draft can be built.`;
  await lk(([id, error]) => { window.lk.answers.approveBuild = () => { window.lk.save(id, 3); return { ok: false, error }; }; }, [THREE, REFUSED]);
  await card(TWO).getByRole("button", { name: "Approve Build…" }).click(); await wait(250);
  check("a replaced draft's refusal, on its card", [await label(TWO), await isOpen(TWO), await card(TWO).getByRole("alert").allTextContents(), await card(TWO).getByRole("alert").isVisible()], ["Plan: Fix the header's height, Replaced by a newer version", false, [REFUSED], true]);
  await shot("refused");
  await turn(notice(THREE, "Fix the header's height")); await wait(300);
  check("the next version has none", [await label(THREE), await card(THREE).getByRole("alert").count()], ["Plan: Fix the header's height, Draft", 0]);

  // A Build's revision: Approve revision… for that Build and this plan.
  await lk(({ HEADER, BUILT, BUILD, THREE }) => {
    const { lk } = window;
    lk.state.plans.push(lk.plan(BUILT, 0, { thread: "th", status: "active" }));
    lk.state.builds = [{ id: BUILD, plan: BUILT, thread: "th", cli: "claude", status: "active", baseBranch: "main", branch: "lokkit/b", done: 1, total: 2, ticks: [], ready: false, live: false, conversation: HEADER, planChange: { reason: "r", at: "2026-12-22T10:04:00.000Z", delivered: true, revision: THREE } }];
    lk.answers.approveRevision = { ok: false, error: "Canceled.", canceled: true };
    lk.push();
  }, { HEADER, BUILT, BUILD, THREE });
  await wait();
  check("a Build's revision", [await label(THREE), await actions(THREE).allTextContents()], ["Plan: Fix the header's height, Revision for a Build · waiting for your approval", ["Approve revision…"]]);
  await actions(THREE).scrollIntoViewIfNeeded(); await shot("build-revision");
  await card(THREE).getByRole("button", { name: "Approve revision…" }).click(); await wait();
  check("sends that Build and this plan", await sent("approveRevision"), [[BUILD, THREE]]);
  await lk(() => { window.lk.state.builds = []; window.lk.push(); }); await wait(250);

  // Every viewport, light and dark: nothing is wider than the chat, and every control is at least 24 px high.
  for (const [width, height] of [[900, 600], [1200, 800], [1280, 800], [1680, 1050]]) {
    await page.setViewportSize({ width, height });
    for (const scheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: scheme });
      await wait(100);
      for (const [name, block] of [["start", "start"], ["end", "end"]]) {
        await card(THREE).evaluate((el, block) => el.scrollIntoView({ block }), block); await wait(100);
        await page.screenshot({ path: `shots/plan-${width}x${height}-${scheme}-${name}.png` });
      }
    }
    const fits = await card(THREE).evaluate((el) => {
      const pane = el.closest(".chat-transcript");
      const inside = [...el.querySelectorAll("button, select, summary, .chat-prose, .plan-changes")].every((c) => c.getBoundingClientRect().right <= el.getBoundingClientRect().right);
      return [pane.scrollWidth <= pane.clientWidth, inside, [...el.querySelectorAll("button, select, summary")].every((c) => c.getBoundingClientRect().height >= 24)];
    });
    check(`${width}×${height}: it fits, and so do its controls`, fits, [true, true, true]);
  }
  await modal.getByRole("button", { name: "Close" }).click(); await wait();
  await shot("row");
  return out.join("\n");
}
