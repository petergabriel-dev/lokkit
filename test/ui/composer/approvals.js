// The cards that wait for one click (ApprovalCards.md): what a click sends, where the focus goes, what is announced, and a
// screenshot of each state at 900, 1280 and 1680 px and at the worker window's width, light, dark and Reduce transparency,
// in out/ui-composer/shots/approval-*.png. Run by run.sh; returns one PASS or FAIL line per check. Every email is made up.
async page => {
  const out = [];
  const check = (name, got, want) => out.push(`${JSON.stringify(got) === JSON.stringify(want) ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(want) ? "" : ` want ${JSON.stringify(want)}`}`);
  const wait = (ms = 120) => page.waitForTimeout(ms);
  page.setDefaultTimeout(5000);
  const HEADER = "123e4567-e89b-42d3-a456-426614174000";
  const pane = page.locator(".centre main:not([hidden])");
  const card = pane.getByRole("region", { name: "Email to send" });
  const emit = (...events) => page.evaluate(([h, events]) => { for (const e of events) window.lk.emit(h, e); }, [HEADER, events]);
  const index = page.url().split("?")[0];
  const cdp = await page.context().newCDPSession(page);
  const media = (scheme, solid) => cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-transparency", value: solid ? "reduce" : "no-preference" }] });
  const start = async () => {
    await page.goto("about:blank"); await page.goto(`${index}?app`);
    await page.getByRole("button", { name: /Fix the header/ }).first().click(); await wait();
    await page.evaluate((h) => window.lk.opened(h), HEADER); await wait();
  };
  const waiting = { type: "status", status: "waiting" };
  const mail = (id, extra = {}) => ({ type: "email", id, kind: "reply", fields: [{ label: "To", value: "ana.reis@example.com" }, { label: "Subject", value: "Re: Alert came at 5, not 6" }], body: "Hi Ana,\n\nThank you for writing in. You're right: on the night the clocks changed, alerts went out an hour early. It's fixed in version 2.4, which is out this week.\n\nSam", ...extra });
  const said = { type: "user", id: "u9", text: "Yes, tell Ana it's fixed in 2.4 and thank her." };
  const focus = () => page.evaluate(() => { const at = document.activeElement; return at === document.body ? "body" : at.className || at.tagName; });
  const calls = () => page.evaluate(() => window.lk.calls.filter((c) => c.name === "answerEmail").map((c) => c.args.slice(1)));

  // One click, once, with the card's id only; the focus stays on the card.
  await page.setViewportSize({ width: 1280, height: 800 });
  await start();
  const before = await focus();
  await emit(said, mail("e1"), waiting); await wait();
  check("its arrival takes no focus", await focus(), before);
  check("it's said, in Lokkit's words", await pane.locator("[role=status]").evaluateAll((all) => all.filter((el) => el.textContent === "An email is waiting for you").length), 1);
  check("the tab counts it", await page.evaluate(() => window.lk.calls.filter((c) => c.name === "reportTab").at(-1)?.args[0].needs ?? window.lk.calls.filter((c) => c.name === "reportTab").at(-1)?.args[0]), 1);
  check("the conversation's row says it needs you", /needs you/i.test(await page.getByRole("button", { name: /Fix the header/ }).first().textContent()), true);
  await page.evaluate(() => { window.lk.delay = 250; });
  await card.getByRole("button", { name: "Send", exact: true }).focus();
  await page.keyboard.press("Enter"); await page.keyboard.press("Enter"); await wait(60);
  check("while it's asked: busy, the focus kept", [await card.getAttribute("aria-busy"), await card.getByRole("button", { name: "Don't send" }).getAttribute("aria-disabled"), await focus()], ["true", "true", "button button-primary"]);
  await wait(400);
  check("the click carries the card and yes, once", await calls(), [["e1", true]]);
  check("Sending…: no buttons, the focus on the head, never the page", [await card.locator(".approval-head").textContent(), await card.getByRole("button").count(), await focus()], ["EmailReply to ana.reis@example.comSending…", 0, "approval-head"]);
  await emit({ type: "emailed", id: "e1", state: "sent" }); await wait();
  check("Sent, said in its status", await card.getByRole("status").textContent(), "Sent");

  // Two at once; Don't send; an answer that couldn't be delivered gives the buttons back.
  await start();
  await emit(mail("e1"), mail("e2", { kind: "send" }), waiting); await wait();
  await page.evaluate(() => { window.lk.answers.answerEmail = false; });
  await card.nth(1).getByRole("button", { name: "Don't send" }).click(); await wait();
  check("refused: the reason, and the buttons back", [await card.nth(1).getByRole("alert").textContent(), await card.nth(1).getByRole("button", { name: "Send", exact: true }).getAttribute("aria-disabled")], ["Lokkit couldn't send your answer: the agent isn't waiting for it.", null]);
  await card.nth(1).getByRole("button", { name: "Don't send" }).click(); await wait();
  check("Don't send, on its own card", [await calls(), await card.locator(".approval-end").allTextContents(), await card.nth(0).getByRole("button").count()], [[["e2", false], ["e2", false]], ["", "Not sent"], 2]);
  await emit({ type: "user", id: "u10", text: "Make it shorter" }); await wait();
  check("a message behind it says so", await pane.locator(".chat-waits").textContent(), "This message waits for your answer to the email above.");

  // The pictures: every state, each size and theme. Nothing is wider than its box, and nothing is cut.
  const long = Array.from({ length: 640 }, (_, i) => `Line ${i + 1}: the tide at the harbour station was read again, and the alert went out on time.`).join("\n").slice(0, 49_000);
  const end = (state, reason) => ({ type: "emailed", id: "e1", state, ...(reason ? { reason } : {}) });
  const states = [
    ["email", [mail("e1"), waiting]],
    ["email-sending", [mail("e1"), end("sending")]],
    ["email-sent", [mail("e1"), end("sending"), end("sent")]],
    ["email-not-sent", [mail("e1"), end("sending"), end("notSent", "Gmail refused it: the address ana.reis@example.com has no mailbox.")]],
    ["email-unknown", [mail("e1"), end("sending"), end("unknown")]],
    ["email-refused", [mail("e1"), waiting], async () => { await page.evaluate(() => { window.lk.answers.answerEmail = false; }); await card.getByRole("button", { name: "Send", exact: true }).click(); }],
    ["email-no-recipient", [mail("e1", { fields: [{ label: "messageId", value: "18f2c0a7" }, { label: "replyAll", value: "true" }], body: "Yes, that works." }), waiting]],
    ["email-forward", [mail("e1", { kind: "forward", fields: [{ label: "To", value: "\"Reis, Ana\" <ana.reis@example.com>" }, { label: "Cc", value: "bo@example.com" }, { label: "Bcc", value: "cy@example.com" }, { label: "Attachments", value: "tides.pdf, harbour.csv" }, { label: "messageId", value: "18f2c0a7" }, { label: "includeSignature", value: "false" }], body: "For you, as asked.", html: "<p>For you, <a href=\"https://example.com/x\">as asked</a>.</p>\n<img src=\"https://example.com/pixel.gif\" width=1 height=1>" }), waiting]],
    ["email-stress", [mail("e1", { fields: [{ label: "To", value: Array.from({ length: 40 }, (_, i) => `person.number.${i + 1}@a-long-company-name.example.com`).join(", ") }, { label: "Subject", value: "w".repeat(400) }, { label: "aFieldWhoseNameIsAsLongAsAFieldNameCouldEverReasonablyBeAndThenSomeMoreOfIt", value: "{\"nested\":[1,2,3]}" }, { label: "\"a[U+202E]b\"", value: "[U+200B]hidden" }], body: `שלום אנה, תודה על הפנייה. התיקון בגרסה 2.4.\nمرحبا، شكرا على الرسالة.\n${"x".repeat(400)}\nHello again.`, html: `<div style="${"y".repeat(300)}">` }), waiting]],
    ["email-longest", [mail("e1", { body: long }), waiting]],
  ];
  const sizes = [[900, 600], [1280, 800], [1680, 1050]];
  for (const [name, events, act] of states) {
    const wide = [];
    try {
      await page.setViewportSize({ width: 1280, height: 800 });
      await start(); await emit(said, ...events); await wait();
      if (act) { await act(); await wait(); }
      for (const [theme, scheme, solid] of [["dark", "dark", false], ["light", "light", false], ["solid", "dark", true]]) {
        await media(scheme, solid);
        for (const [width, height] of sizes) {
          await page.setViewportSize({ width, height }); await wait(80);
          await card.evaluate((el) => el.scrollIntoView({ block: el.offsetHeight > el.closest(".chat-transcript").clientHeight ? "start" : "nearest" })); await wait(40);
          wide.push(...await card.evaluate((el) => [el, ...el.querySelectorAll("*")].filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 1).map((n) => n.className || n.tagName)));
          await page.screenshot({ path: `shots/approval-${name}-${theme}-${width}.png` });
        }
      }
      await media("dark", false);
      // The worker window's Chat tab is about this wide.
      await page.setViewportSize({ width: 1280, height: 800 });
      await card.evaluate((el) => { el.style.width = "420px"; }); await wait(60);
      wide.push(...await card.evaluate((el) => [el, ...el.querySelectorAll("*")].filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 1).map((n) => `420: ${n.className || n.tagName}`)));
      await card.screenshot({ path: `shots/approval-${name}-worker.png` });
      check(`${name}: nothing wider than its box`, [...new Set(wide)], []);
    } catch (error) { out.push(`FAIL ${name}: ${String(error).slice(0, 300)}`); }
  }
  check("50,000 characters: the last line is there", (await card.locator(".email-body").textContent()).length, 49_000);
  await card.getByRole("button", { name: "Send", exact: true }).focus(); await wait();
  check("and its buttons come into view by keyboard", await card.getByRole("button", { name: "Send", exact: true }).evaluate((el) => { const r = el.getBoundingClientRect(), p = el.closest(".chat-transcript").getBoundingClientRect(); return r.top >= p.top && r.bottom <= p.bottom + 1; }), true);

  // Replayed: a record.
  await page.goto("about:blank"); await page.goto(`${index}?app`);
  await page.evaluate(([h, events]) => { window.lk.logs[h].push(...events); }, [HEADER, [mail("e1"), mail("e2"), { type: "emailed", id: "e2", state: "sending" }]]);
  await page.getByRole("button", { name: /Fix the header/ }).first().click(); await wait(200);
  check("replayed: how each ended, and no buttons", [await card.locator(".approval-end").allTextContents(), await card.getByRole("button").count()], [["Not sent", "Lokkit can't tell if it was sent. Check Gmail."], 0]);
  await page.screenshot({ path: "shots/approval-email-replayed-dark-1280.png" });
  return out.join("\n");
}
