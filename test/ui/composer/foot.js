// §28 L8, L9, L10, L12, L17, L32: what the Composer says, where Send sits, and focus, in the whole window on fixtures. Run by run.sh; returns one PASS or FAIL line per check.
async page => {
  const HEADER = "123e4567-e89b-42d3-a456-426614174000";
  const out = [];
  const check = (name, got, want) => out.push(`${JSON.stringify(got) === JSON.stringify(want) ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(want) ? "" : ` want ${JSON.stringify(want)}`}`);
  const wait = (ms = 100) => page.waitForTimeout(ms);
  const shown = page.locator(".centre main:not([hidden]) .chat-composer, .start-conversation .chat-composer");
  const field = shown.getByRole("textbox");
  const picker = shown.locator(".agent-picker");
  // Another agent for the new conversation, then back out of the pane.
  const agent = async (name) => { await picker.click(); await page.locator(".agent-pane:popover-open .agent-option").filter({ hasText: name }).click(); await page.keyboard.press("Escape"); await wait(50); };
  const line = async () => (await shown.locator(".chat-composer-line.error").allTextContents()).join("|");
  const caret = () => page.evaluate(() => { const s = getSelection(); return `${document.activeElement?.getAttribute("role")} ${s.anchorNode?.textContent} ${s.anchorOffset}`; });
  const drop = (types) => shown.evaluate((el, types) => {
    const data = new DataTransfer();
    for (const type of types) data.setData(type, "https://example.com/");
    const event = (type) => new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true });
    el.dispatchEvent(event("dragover"));
    el.dispatchEvent(event("drop"));
  }, types);
  const skills = { ok: true, skills: [{ id: `sk-${"a".repeat(24)}`, name: "check-it", description: "Checks.", source: "project", location: ".claude/skills/check-it" }] };
  await page.evaluate((skills) => { window.lk.skills = (list) => { window.lk.answers.listSkills = () => { window.lk.skills(list); return list; }; }; window.lk.skills(skills); }, skills);

  // L12, L10: the bare composer. A canceled skill question, then an edit; an agent switch.
  await page.getByRole("button", { name: "New conversation" }).click();
  await wait();
  await field.click();
  await page.keyboard.type("Fix it now");
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowLeft");
  const refuse = () => page.evaluate(() => { window.lk.answers.startSession = { ok: false, error: "Canceled. Nothing was sent.", canceled: true }; });
  await refuse();
  await page.keyboard.press("Enter"); await wait(150);
  check("Cancel: the reason, the draft, the caret where it was", [await line(), await caret()], ["Canceled. Nothing was sent.", "textbox Fix it now 6"]);
  await page.keyboard.type("!");
  await wait();
  check("typing goes there, and the refusal goes", [await line(), await field.textContent()], ["", "Fix it! now"]);
  await refuse();
  await shown.getByRole("button", { name: "Send" }).click(); await wait(150);
  check("sent with the button: focus in the field", [await line(), await caret()], ["Canceled. Nothing was sent.", "textbox Fix it! now 7"]);
  await agent("Codex"); await wait();
  check("another agent: the refusal goes", await line(), "");
  // L10, SK8: a skill the picked agent lacks says so, over an earlier refusal.
  await agent("Claude Code"); await wait();
  await field.click(); await page.keyboard.press("End"); await page.keyboard.type(" /check"); await wait(150); await page.keyboard.press("Enter"); await wait();
  await page.evaluate(() => { window.lk.answers.startParts = { ok: false, error: "Canceled. Nothing was sent.", canceled: true }; });
  await page.keyboard.press("Enter"); await wait(150);
  check("refused with a skill", [await line(), (await caret()).split(" ")[0]], ["Canceled. Nothing was sent.", "textbox"]);
  await page.evaluate(() => window.lk.skills({ ok: true, skills: [] }));
  await agent("Codex"); await wait(200);
  check("the reason Send is off", [await line(), await shown.getByRole("button", { name: "Send" }).isDisabled()], ["check-it isn't available to Codex. Remove it or pick it again to send.", true]);

  // L17: a link.
  await page.keyboard.press("Escape");
  await field.click(); await page.keyboard.press("Meta+a"); await page.keyboard.press("Backspace"); await page.keyboard.type("Draft"); await wait();
  await drop(["text/uri-list", "text/plain"]); await wait();
  const LINK = "Lokkit can't attach a link. Paste it into the message instead.";
  check("a link in the bare composer", [await line(), await field.textContent(), await shown.locator(".attachment-pill").count()], [LINK, "Draft", 0]);
  await page.keyboard.type("s"); await wait();
  check("an edit takes it away", await line(), "");

  // A conversation, with Claude Code's model and effort in the picker.
  await page.locator(".thread-item, .threads button").filter({ hasText: "Fix the header" }).first().click(); await wait();
  await page.getByRole("button", { name: "Resume", exact: true }).click(); await wait(250);
  await page.evaluate((h) => window.lk.emit(h, { type: "models", models: [{ id: "opus", label: "Opus with a longer name", efforts: ["low", "high"] }], model: "opus", effort: "high" }), HEADER); await wait();
  await drop(["text/uri-list"]); await wait();
  check("a link in a conversation", await line(), LINK);
  await field.click(); await page.keyboard.type("Hi"); await wait();
  await page.evaluate(() => { window.lk.answers.send = false; });
  await page.keyboard.press("Enter"); await wait(150);
  check("refused", await line(), "Lokkit couldn't send that message: the session isn't running.");
  await page.keyboard.type("!"); await wait();
  check("an edit takes it away there too", await line(), "");
  // L9: at every size, one picker, and Send at the lower right; Attach and Send stay whole.
  const foot = () => shown.evaluate((el) => {
    const box = el.getBoundingClientRect(), send = [...el.querySelectorAll("button")].find((b) => b.ariaLabel === "Send").getBoundingClientRect();
    const last = [...el.querySelectorAll(".chat-composer-picker .button")].map((s) => s.getBoundingClientRect());
    const pad = parseFloat(getComputedStyle(el).paddingRight) + 1;
    return [last.length, Math.round(box.right - pad - send.right), send.bottom >= Math.max(...last.map((r) => r.bottom)) - 1, last.every((r) => r.right <= send.left), el.scrollWidth <= el.clientWidth];
  });
  for (const [width, height] of [[900, 600], [1200, 800], [1280, 800]]) {
    await page.setViewportSize({ width, height }); await wait();
    check(`Send at the lower right, ${width}`, await foot(), [2, 0, true, true, true]);
  }
  await page.evaluate((h) => window.lk.emit(h, { type: "status", status: "working" }), HEADER); await wait();
  check("beside Stop", await foot(), [2, 0, true, true, true]);
  await page.evaluate((h) => window.lk.emit(h, { type: "status", status: "idle" }), HEADER); await wait();
  for (const width of [375, 768]) {
    await shown.evaluate((el, w) => { el.style.width = `${w}px`; el.style.boxSizing = "border-box"; }, width); await wait();
    check(`Send at the lower right, component ${width}`, await foot(), [2, 0, true, true, true]);
  }
  await shown.evaluate((el) => { el.style.width = ""; el.style.boxSizing = ""; });

  // L8: an object's pill, focused on its own.
  await page.evaluate(() => { window.lk.answers.snapshotObject = window.lk.answers.snapshot = (kind, id) => ({ ok: true, snapshot: { kind: "thread", id: "123e4567-e89b-42d3-a456-426614174001", at: "2026-12-22T12:00:00.000Z", name: "Fix the login", status: "ended", summary: "x" } }); });
  await field.click(); await page.keyboard.type(" @login"); await wait(200); await page.keyboard.press("Enter"); await wait(150);
  const pill = shown.locator(".inline-pill-open");
  check("a pill's button: its kind and name, once", [await pill.count(), await page.getByRole("button", { name: "conversation Fix the login", exact: true }).count()], [1, 1]);

  // L32: every control of the Review tab, reached from above and from below, at many heights: its whole ring shows.
  await page.evaluate((h) => {
    window.lk.state.builds = [{ id: "b-0123456789ab", plan: "p-0123456789ab", thread: "th", cli: "claude", status: "active", baseBranch: "main", branch: "lokkit/b", done: 1, total: 1, ticks: [], ready: true, live: false, conversation: h }];
    window.lk.state.plans = [{ id: "p-0123456789ab", thread: "th", title: "Ship it", status: "active", sha256: "x", bytes: 1, taskCount: 1, createdAt: "2026-12-22T09:00:00.000Z" }];
    window.lk.answers.reviewBuild = { ok: true, review: { head: "a".repeat(40), title: "Ship it", baseBranch: "main", branch: "lokkit/b", baseMoved: false, commits: Array.from({ length: 4 }, (_, i) => ({ sha: String(i).repeat(40), title: `Task ${i}`, kind: "task", truncated: false, files: [{ status: "M", path: "a.ts" }], diff: "+x\n".repeat(30) })), uncommitted: [], leftOut: [], docs: { errors: [], warnings: [] }, merge: { refused: "Merge refused.", files: Array.from({ length: 12 }, (_, i) => `file-${i}.ts`), uncommitted: true } } };
    window.lk.push();
  }, HEADER);
  await page.setViewportSize({ width: 900, height: 600 });
  await wait();
  await page.getByRole("group", { name: /^Build: Ship it/ }).getByRole("button", { name: "Open review" }).click();
  await wait(250);
  const names = new Set(), cut = [];
  for (let height = 430; height <= 800; height += 18) {
    await page.setViewportSize({ width: height > 700 ? 1280 : 900, height }); await wait(20);
    const got = await page.evaluate(() => {
      const modal = document.querySelector("dialog[open]"), seen = [];
      const boxes = [...modal.querySelectorAll("*")].filter((el) => /auto|scroll/.test(getComputedStyle(el).overflowY));
      for (const el of modal.querySelectorAll("button, textarea, [tabindex='0']")) for (const from of [0, 1e6]) {
        document.activeElement.blur();
        for (const box of boxes) box.scrollTop = from;
        el.focus();
        if (document.activeElement !== el) continue;
        const r = el.getBoundingClientRect();
        // 2 px of ring and 2 px of offset, less half a pixel for rounding; one taller than its pane can't show it all.
        const bad = boxes.filter((box) => box !== el && box.contains(el)).map((box) => box.getBoundingClientRect()).some((b) => r.height + 8 <= b.height && (r.top - 3.5 < b.top || r.bottom + 3.5 > b.bottom));
        seen.push([el.getAttribute("aria-label") ?? (el.textContent.trim() || el.tagName), bad]);
      }
      return seen;
    });
    for (const [name, bad] of got) { names.add(name); if (bad) cut.push(`${name} at ${height}`); }
  }
  // Both panes (the finished tasks and the picked task's changes) and the bar; Refresh changes is in "…" now.
  check("no focus ring cut off in Review", [cut, ["Finished tasks", "Changes: Task 0", "Request changes…"].filter((n) => !names.has(n))], [[], []]);

  // The centred column: messages at most 720 px, the message box 768, the scrollbar at the pane's edge; the worker window as wide as ever.
  await page.keyboard.press("Escape"); await wait();
  const main = page.locator(".centre main:not([hidden])");
  const column = () => main.evaluate((el) => {
    const box = (e) => e.getBoundingClientRect(), round = (n) => Math.round(n), panel = box(el);
    const pane = el.querySelector(".chat-transcript"), row = pane.querySelector(".chat-row"), r = box(row), pad = parseFloat(getComputedStyle(row).paddingLeft), c = box(el.querySelector(".chat-composer"));
    const off = (b) => Math.abs((b.left + b.right) / 2 - (panel.left + panel.right) / 2) <= 1;
    return { text: round((pane.clientWidth - 2 * parseFloat(getComputedStyle(pane).paddingLeft) - 2 * pad)), starts: round(r.left + pad - panel.left), composer: round(c.width), side: round(c.left - panel.left), centred: off(c), scrollbar: round(panel.right - box(pane).right) };
  });
  const list = async () => { await field.click(); await page.keyboard.press("Meta+a"); await page.keyboard.type("/"); await wait(200); const got = await main.evaluate((el) => { const [l, c] = [".mention-list", ".chat-composer"].map((s) => el.querySelector(s).getBoundingClientRect()); return Math.abs(l.left - c.left) <= 1.5 && Math.abs(l.right - c.right) <= 1.5; }); await page.keyboard.press("Escape"); await page.keyboard.press("Backspace"); return got; };
  await page.setViewportSize({ width: 1680, height: 1050 }); await wait();
  const wide = await main.evaluate((el) => Math.round(el.getBoundingClientRect().width));
  check("1680: 720 px of messages and a 768 px box, centred, the scrollbar at the edge", await column(), { text: 720, starts: Math.round((wide - 720) / 2), composer: 768, side: Math.round((wide - 768) / 2), centred: true, scrollbar: 0 });
  check("the / list lines up with the box", await list(), true);
  await page.setViewportSize({ width: 900, height: 600 }); await wait();
  const narrow = await main.evaluate((el) => Math.round(el.getBoundingClientRect().width));
  check("900: as wide as the pane, 12 px at the sides", await column(), { text: narrow - 24, starts: 12, composer: narrow - 24, side: 12, centred: true, scrollbar: 0 });
  await page.setViewportSize({ width: 1680, height: 1050 });
  await page.evaluate((h) => window.lk.exit(h, 0), HEADER); await wait();
  await page.locator(".threads .thread").filter({ hasText: "Fix the login" }).click(); await wait(200);
  const bar = await page.locator(".past-bar p").first().boundingBox(), centre = await page.locator(".centre").boundingBox();
  check("an ended conversation's bar starts where the box would", Math.round(bar.x - (centre.x + (centre.width - 768) / 2)), 4);
  await page.evaluate(() => { const { threads } = window.lk.state; threads.find((t) => t.mode === "plan").startedBy = threads.find((t) => t.title === "Fix the login").id; window.lk.push(); }); await wait();
  await page.getByRole("group", { name: /^Planner: Plan the header/ }).getByRole("button", { name: "Open", exact: true }).click(); await wait(200);
  await page.locator("dialog.worker-modal").getByRole("button", { name: "Details and actions" }).click();
  await page.locator("dialog.worker-modal .worker-more").getByRole("button", { name: "Resume planner" }).click(); await wait(250);
  // The worker window: messages and message box in one centred column, min(100%, --size-composer).
  check("the worker window's column: 768 px, centred", await page.locator("dialog.worker-modal").evaluate((el) => {
    const pane = el.querySelector(".chat-transcript").getBoundingClientRect(), c = el.querySelector(".chat-composer").getBoundingClientRect();
    return [Math.round(c.width), Math.abs((c.left + c.right) / 2 - (pane.left + pane.right) / 2) <= 1];
  }), [768, true]);
  // The longest names Lokkit allows, as one word each: the name, the picker's label and a tool's name shorten, and nothing leaves the pane.
  await page.setViewportSize({ width: 900, height: 600 });
  const url = page.url(); await page.goto("about:blank"); await page.goto(url); await wait(200);
  await page.evaluate((H) => {
    const { lk } = window, W = (n) => "W".repeat(n);
    Object.assign(lk.state.threads[0], { title: W(80), model: "long" });
    lk.state.models.claude = [{ id: "long", label: W(80), efforts: [] }];
    lk.state.plans = [{ id: "p-0123456789ab", thread: "th", title: W(120), status: "draft", sha256: "x", bytes: 1, taskCount: 1, createdAt: "2026-12-22T10:00:00.000Z", conversation: H, buildRequest: { cli: "claude", at: "2026-12-22T10:00:00.000Z", model: "long" } }];
    lk.logs[H] = [{ type: "user", id: "u1", text: "Go" }, { type: "tool", id: "t1", name: `mcp__${W(80)}__x`, summary: W(120), state: "failed" }];
    lk.push();
  }, HEADER);
  await page.locator(".threads .thread").nth(1).click(); await wait(); await page.locator(".threads .thread").first().click(); await wait(200);
  const longNames = () => page.evaluate(() => {
    const main = document.querySelector(".centre main:not([hidden])"), edge = main.getBoundingClientRect().right;
    const past = [...main.querySelectorAll(".panel-who, .panel-name, .panel-state, .plan-choice, .agent-picker, .chat-tool-name, .chat-tool-state")].filter((el) => el.checkVisibility() && el.getBoundingClientRect().right > edge).map((el) => el.className);
    const cut = (s) => { const el = main.querySelector(s); return el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === "ellipsis"; };
    const pane = main.querySelector(".chat-transcript");
    return [past, pane.scrollWidth <= pane.clientWidth, [".panel-name", ".plan-choice .agent-picker-label", ".chat-tool-name"].map(cut)];
  });
  const fits = [[], true, [true, true, true]];
  check("the longest names shorten, in an ended conversation", await longNames(), fits);
  await page.getByRole("button", { name: "Resume", exact: true }).first().click(); await wait(250);
  check("and in a live one", await longNames(), fits);
  return out.join("\n");
}
