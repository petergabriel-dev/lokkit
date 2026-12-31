// The agent picker (AgentPicker.md), in the whole window on fixtures: where its pane opens, choosing with the keyboard and
// the pointer, another agent for a started conversation, what is left, an outside click, and Escape in the main window
// during a turn and in the worker window. Run by run.sh; returns one PASS or FAIL line per check.
async page => {
  const HEADER = "123e4567-e89b-42d3-a456-426614174000";
  const out = [];
  const check = (name, got, want) => out.push(`${JSON.stringify(got) === JSON.stringify(want) ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(want) ? "" : ` want ${JSON.stringify(want)}`}`);
  const wait = (ms = 100) => page.waitForTimeout(ms);
  page.setDefaultTimeout(5000);
  const url = page.url();
  const load = async () => { await page.goto("about:blank"); await page.goto(url); await wait(200); };
  const long = Array.from({ length: 24 }, (_, i) => ({ id: `m${i}`, label: `Model ${i}`, efforts: i % 2 ? ["low", "high"] : [] }));
  const lists = { claude: [{ id: "opus", label: "Opus", efforts: ["low", "medium", "high", "max"] }, { id: "haiku", label: "Haiku", efforts: [] }], codex: long };
  const agents = [{ cli: "claude", label: "Claude Code", found: true }, { cli: "codex", label: "Codex", found: true }];
  const put = async (props, parent = "body", corner = "top: 120px; left: 300px") => {
    await page.evaluate((args) => window.lk.picker(...args), [parent, { agents, lists, value: { cli: "claude", model: "opus" }, ...props }, corner]); await wait(150);
  };
  const button = page.locator(".agent-picker").last();
  const pane = page.locator(".agent-pane:popover-open");
  const isOpen = () => pane.count();
  const picks = () => page.evaluate(() => window.lk.picks.splice(0));
  const chosen = () => pane.locator("input:checked").evaluateAll((all) => all.map((el) => el.parentElement.querySelector(".agent-option-name").textContent));
  const focused = () => page.evaluate(() => { const el = document.activeElement; return el.matches("input") ? `${el.closest("[role=radiogroup]").previousElementSibling.textContent}: ${el.parentElement.querySelector(".agent-option-name").textContent}` : el.closest(".agent-pane, .agent-picker") ? el.textContent : el.tagName; });
  const option = (name) => pane.getByRole("radio", { name });
  // A radio is clipped to its corner; its row is what a person clicks.
  const click = async (name) => { await pane.locator(".agent-option", { has: page.locator(".agent-option-name", { hasText: new RegExp(`^${name}$`) }) }).click(); await wait(50); };
  const stops = () => page.evaluate(() => window.lk.count("stop"));

  // Every place in the window: whole, beside the button, on the side with more room.
  for (const [w, h] of [[1280, 800], [900, 600]]) {
    await page.setViewportSize({ width: w, height: h });
    for (const [at, corner, side] of [["top left", "top: 8px; left: 8px", "below"], ["top right", "top: 8px; right: 8px", "below"], ["bottom left", "bottom: 8px; left: 8px", "above"], ["bottom right", "bottom: 8px; right: 8px", "above"]]) {
      await load();
      await put({ value: { cli: "codex", model: "m1" } }, "body", corner);
      await button.click(); await wait();
      const [b, p] = [await button.boundingBox(), await pane.boundingBox()];
      check(`${w}×${h}, ${at}: ${side} the button, whole, 420 px`, [p.y > b.y ? "below" : "above", Math.round(p.y > b.y ? p.y - b.y - b.height : b.y - p.y - p.height), p.x >= 0 && p.y >= 0 && p.x + p.width <= w && p.y + p.height <= h, p.width], [side, 4, true, 420]);
      check("  the long list scrolls inside, to its last model", await pane.evaluate((el) => { const col = el.querySelectorAll(".agent-column")[1], last = [...col.querySelectorAll(".agent-option")].at(-1); last.scrollIntoView({ block: "nearest" }); const [r, box] = [last.getBoundingClientRect(), el.getBoundingClientRect()]; return [col.scrollHeight > col.clientHeight, r.bottom <= box.bottom && r.top >= box.top, el.scrollWidth <= el.clientWidth]; }), [true, true, true]);
    }
    // Little room on both sides: the pane is short, and still reaches everything.
    await load(); await put({}, "body", `top: ${h / 2 - 14}px; left: 300px`); await button.click(); await wait();
    const p = await pane.boundingBox();
    check(`${w}×${h}, mid-window: whole`, [p.y >= 0, p.y + p.height <= h], [true, true]);
  }

  await page.setViewportSize({ width: 1280, height: 800 });
  await load(); await put({});
  check("the button's name", await button.getAttribute("aria-label"), "Agent, model and effort: Claude Code · Opus");
  await button.focus(); await page.keyboard.press("Enter"); await wait();
  check("opens with the focus on the chosen agent", [await isOpen(), await focused(), await button.getAttribute("aria-expanded")], [1, "Agent: Claude Code", "true"]);
  check("what's left is part of the names", [await option("Claude Code, 5 hours · 72% left", { exact: true }).count(), await option("Codex, Limit reached").count(), await option("Opus, Weekly · 18% left").count()], [1, 1, 1]);
  await page.keyboard.press("Tab");
  check("Tab goes to the models", await focused(), "Model: Opus");
  await page.keyboard.press("Tab"); await page.keyboard.press("ArrowRight"); await wait(50);
  check("then to the efforts; an arrow moves and chooses, and the pane stays", [await focused(), await picks(), await isOpen(), await button.textContent()], ["Effort: low", [["change", { cli: "claude", model: "opus", effort: "low" }]], 1, "Claude Code · Opus · low"]);
  await page.keyboard.press("Shift+Tab"); await page.keyboard.press("ArrowDown"); await wait(50);
  check("a model without that level loses the effort, and its row", [await focused(), await picks(), await pane.locator(".agent-efforts").count()], ["Model: Haiku", [["change", { cli: "claude", model: "haiku" }]], 0]);
  await page.keyboard.press("Shift+Tab"); await page.keyboard.press("ArrowDown"); await wait(50);
  check("an agent at its limit can be chosen, with the default model", [await focused(), await picks(), await chosen()], ["Agent: Codex", [["change", { cli: "codex" }]], ["Codex", "Default"]]);
  check("the used-up limit's line", /^5-hour limit reached\. Resets in 2h 14m\.$/.test(await pane.locator(".agent-hint").textContent()), true);
  await page.keyboard.press("Enter"); await wait(50);
  check("Return does nothing", [await isOpen(), await picks()], [1, []]);
  await page.keyboard.press("Escape"); await wait();
  check("Escape closes it, back to the button", [await isOpen(), await focused(), await button.getAttribute("aria-expanded")], [0, "Codex · Default", "false"]);
  await button.click(); await wait(); await page.mouse.click(1000, 700); await wait();
  check("a click outside closes it", await isOpen(), 0);
  await button.click(); await wait(); await button.click(); await wait();
  check("the button closes it too", await isOpen(), 0);
  await button.click(); await wait(); await page.evaluate(() => window.lk.pickerOff(true)); await wait();
  check("turned off while open: it closes", [await isOpen(), await button.isDisabled()], [0, true]);

  // Opening reads nothing.
  const reads = () => page.evaluate(() => window.lk.count("getUsage"));
  await page.evaluate(() => window.lk.pickerOff(false)); await wait();
  const before = await reads(); await button.click(); await wait(200);
  check("opening reads no limits", await reads() - before, 0);

  // Five agents, three of them not on this Mac.
  await load();
  await put({ agents: [...agents, ...["Third", "Fourth", "Fifth"].map((label) => ({ cli: label, label, found: false, note: "Not found" }))] });
  await button.click(); await wait();
  check("five agents: two and one button", [await pane.locator(".agent-column").first().getByRole("radio").count(), await pane.locator(".agent-more").textContent()], [2, "Show 3 more"]);
  await pane.locator(".agent-more").focus(); await page.keyboard.press("Enter"); await wait();
  check("Show 3 more: all five, and the focus stays in the list", [await pane.locator(".agent-column").first().getByRole("radio").count(), await focused(), await isOpen(), await option("Fifth, Not found").count()], [5, "Agent: Claude Code", 1, 1]);

  // A started conversation.
  await load(); await put({ started: true, lists: { ...lists, codex: [{ id: "gpt", label: "GPT", efforts: ["low"] }] } });
  await button.click(); await wait();
  check("a started conversation: no Default model", await pane.locator(".agent-column").nth(1).locator(".agent-option-name").allTextContents(), ["Opus", "Haiku"]);
  await click("Codex"); await click("GPT"); await click("low");
  check("another agent: nothing is sent, and the switch is there", [await picks(), await button.locator(".agent-picker-label").textContent(), await pane.locator(".agent-switch > div").textContent()], [[], "Claude Code · Opus", "This starts a fresh Codex session, with a handoff from this conversation."]);
  await page.keyboard.press("Escape"); await wait(); await button.click(); await wait();
  check("closing drops the pick", [await picks(), await chosen(), await pane.locator(".agent-switch").count()], [[], ["Claude Code", "Opus", "Default"], 0]);
  await click("Codex"); await click("Claude Code");
  check("back to its own agent: its own model, and nothing sent", [await picks(), await chosen()], [[], ["Claude Code", "Opus", "Default"]]);
  await click("Codex"); await click("GPT");
  await pane.getByRole("button", { name: "Switch to Codex" }).click(); await wait();
  check("only the button switches, and closes the pane", [await picks(), await isOpen()], [[["switch", { cli: "codex", model: "gpt" }]], 0]);

  // The window's own: a new conversation starts with exactly the choice.
  const field = page.locator('.centre main:not([hidden]) .chat-composer [role="textbox"], .start-conversation [role="textbox"]');
  const last = (name) => page.evaluate((name) => window.lk.calls.filter((c) => c.name === name).map((c) => c.args), name);
  await load();
  await page.getByRole("button", { name: "New conversation" }).click(); await wait();
  await button.click(); await wait(); await click("Opus"); await click("high"); await page.keyboard.press("Escape"); await wait();
  await field.click(); await page.keyboard.type("Fix it"); await page.keyboard.press("Tab"); await page.keyboard.press("Tab");
  check("Tab: the field, Attach, the picker, then Send", [await focused(), await (async () => { await page.keyboard.press("Tab"); return page.evaluate(() => document.activeElement.ariaLabel); })()], ["Claude Code · Opus · high", "Send"]);
  await page.keyboard.press("Enter"); await wait();
  check("the first message starts with that choice", (await last("startSession")).map((args) => args.slice(0, 3)), [["claude", "Fix it", { model: "opus", effort: "high" }]]);

  // A started one: a model is set at once; another agent only with its button, and the focus goes to the field.
  await load();
  await page.getByRole("button", { name: "Resume", exact: true }).first().click(); await wait(250);
  await page.evaluate((id) => { window.lk.answers.setModel = (_, model, effort) => ({ ok: true, session: { id, cli: "claude", mode: "home", model, effort } }); }, HEADER);
  await button.click(); await wait(); await click("Opus"); await wait(150);
  check("a model is set at once, and the pane stays", [await last("setModel"), await isOpen(), await button.locator(".agent-picker-label").textContent()], [[[HEADER, "opus", null]], 1, "Claude Code · Opus"]);
  await page.evaluate((id) => { window.lk.answers.switchSession = async (_, to) => { await new Promise((go) => { window.lk.go = go; }); return { ok: true, session: { id, cli: to.cli, mode: "home", model: to.model } }; }; }, HEADER);
  await click("Codex"); await click("GPT");
  check("another agent sends nothing yet", await last("switchSession"), []);
  await pane.getByRole("button", { name: "Switch to Codex" }).click(); await wait(150);
  check("Switch to Codex: the agent and its model, the button off with its reason", [await last("switchSession"), await button.isDisabled(), await button.getAttribute("title"), await isOpen()], [[[HEADER, { cli: "codex", model: "gpt" }]], true, "Wait for the session to start.", 0]);
  await page.evaluate(() => window.lk.go()); await wait(150);
  check("switched: the focus is in the field, which opened again", [await button.isDisabled(), await button.locator(".agent-picker-label").textContent(), await field.evaluate((el) => el === document.activeElement)], [false, "Codex · GPT", true]);
  // A long name at the smallest window: the label gives way, never Attach or Send.
  await page.evaluate(() => { window.lk.state.models.codex[0].label = "A model with a name that goes on and on, far past what a button beside Attach has the room for"; window.lk.push(); });
  await page.setViewportSize({ width: 900, height: 600 }); await wait();
  check("900×600: the label shortens, Attach and Send stay whole", await page.locator(".centre main:not([hidden]) .chat-composer").evaluate((el) => { const [label, attach, send, box] = [".agent-picker-label", '[aria-label="Attach files"]', '[aria-label="Send"]', ".agent-picker"].map((s) => el.querySelector(s)); return [label.scrollWidth > label.clientWidth, attach.offsetWidth, send.offsetWidth, attach.offsetTop === box.offsetTop, box.getBoundingClientRect().right <= send.getBoundingClientRect().left]; }), [true, 28, 28, true, true]);
  await page.setViewportSize({ width: 1280, height: 800 });

  // A plan suggestion: choosing sends nothing; Plan sends what the picker shows.
  await load();
  await page.getByRole("button", { name: "Resume", exact: true }).first().click(); await wait(250);
  await page.evaluate((id) => window.lk.emit(id, { type: "proposal", id: "p1", ui: 'root = ProposalCard("Ready to plan it.", [PlanHandoff("claude", "opus", "high")])', summary: "Suggestion: Plan with Claude Code" }), HEADER); await wait();
  const suggestion = page.locator(".chat-proposal"), planned = suggestion.locator(".agent-picker");
  const handoffs = () => last("planHandoff");
  check("a suggestion: Plan with, on its own choice", [await planned.textContent(), await planned.evaluate((el) => document.getElementById(el.getAttribute("aria-describedby")).textContent)], ["Claude Code · Opus · high", "Plan with"]);
  await planned.click(); await wait(); await click("low");
  check("another effort sends nothing", [await planned.textContent(), await handoffs()], ["Claude Code · Opus · low", []]);
  await page.keyboard.press("Escape"); await wait();
  const plan = async () => { await page.evaluate(() => { window.lk.answers.planHandoff = { ok: false, error: "Not now." }; }); await suggestion.getByRole("button", { name: "Plan", exact: true }).click(); await wait(150); };
  await plan();
  await planned.click(); await wait(); await click("Codex"); await page.keyboard.press("Escape"); await wait();
  check("nor does another agent, which has no switch line here", (await handoffs()).length, 1);
  await plan();
  check("Plan sends what it shows", await handoffs(), [[HEADER, "claude", "opus", "low"], [HEADER, "codex", null, null]]);
  check("refused: the reason under the card, which can still be pressed", [await suggestion.getByRole("alert").allTextContents(), await suggestion.getByRole("button", { name: "Plan", exact: true }).isEnabled()], [["Not now."], true]);
  await page.evaluate((id) => { window.lk.delay = 300; window.lk.answers.planHandoff = { ok: true, session: { id, cli: "codex", mode: "plan" } }; }, "123e4567-e89b-42d3-a456-426614174002");
  await suggestion.getByRole("button", { name: "Plan", exact: true }).dblclick(); await wait(700);
  check("it works: a double click plans once, and the card is a record", [(await handoffs()).slice(2), await suggestion.getByRole("button").count(), await suggestion.getByRole("alert").count()], [[[HEADER, "codex", null, null]], 0, 0]);
  await page.evaluate((id) => { window.lk.delay = 30; window.lk.emit(id, { type: "proposal", id: "p2", ui: 'root = ProposalCard("Or plan it now.", [PlanHandoff("claude", "opus", "high")])', summary: "Suggestion: Plan with Claude Code" }); }, HEADER); await wait();
  const next = suggestion.last(), sent = await page.evaluate(() => window.lk.calls.length), offered = await next.getByRole("button").count();
  await next.getByRole("button", { name: "Dismiss" }).click(); await wait(200);
  check("Dismiss sends nothing, and that card is a record too", [offered, await next.getByRole("button").count(), await page.evaluate((n) => window.lk.calls.slice(n).map((c) => c.name), sent)], [3, 0, []]);

  // In the composer during a turn: Escape and Return are the pane's.
  await load();
  await page.getByRole("button", { name: "Resume", exact: true }).first().click(); await wait(250);
  await put({}, ".centre main:not([hidden]) .chat-composer", "bottom: 60px; left: 400px");
  await page.evaluate((id) => window.lk.emit(id, { type: "status", status: "working" }), HEADER); await wait();
  await button.click(); await wait(); await page.keyboard.press("Enter"); await page.keyboard.press("Escape"); await wait();
  check("a turn: Return sends nothing, Escape closes the pane and stops nothing", [await isOpen(), await stops(), await page.evaluate(() => window.lk.count("send"))], [0, 0, 0]);

  // The worker window.
  await load();
  const worker = page.locator("dialog.worker-modal");
  await page.getByRole("group", { name: /^Planner: Plan the header/ }).getByRole("button", { name: "Open", exact: true }).click(); await wait(250);
  await put({}, "dialog.worker-modal");
  await button.click(); await wait();
  check("in the worker window", [await isOpen(), await focused()], [1, "Agent: Claude Code"]);
  await page.keyboard.press("Escape"); await wait();
  check("the first Escape closes only the pane", [await isOpen(), await focused(), await worker.evaluate((el) => el.open)], [0, "Claude Code · Opus", true]);
  await page.keyboard.press("Escape"); await wait(200);
  check("the second closes the window", await worker.evaluateAll((all) => all.some((el) => el.open)), false);
  return out.join("\n");
}
