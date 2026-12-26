// M11b T8 UI matrix: a draft the Composer holds: a pending send, only what the server took cleared, the @ list, drops. Run by run.sh; returns one PASS or FAIL line per check.
async page => {
  const out = [];
  const check = (name, got, want) => out.push(`${got === want ? "PASS" : "FAIL"} ${name}: ${JSON.stringify(got)}${got === want ? "" : ` want ${JSON.stringify(want)}`}`);
  const text = () => page.evaluate(() => document.querySelector('[role="textbox"]').textContent);
  const send = page.locator(".button-primary");
  check("empty: placeholder, Send off", await send.isDisabled(), true);
  await page.locator('[role="textbox"]').click();
  await page.keyboard.type("first part");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(30);
  check("pending: Sending…", await send.getAttribute("aria-label"), "Sending…");
  check("pending: aria-busy", await send.getAttribute("aria-busy"), "true");
  check("pending: field still editable", await page.evaluate(() => document.querySelector('[role="textbox"]').isContentEditable), true);
  await page.keyboard.type(" and more");
  await page.evaluate(() => window.ack(true));
  await page.waitForTimeout(50);
  check("ack: only the sent part cleared", await text(), " and more");
  check("ack: Send back", await send.getAttribute("aria-label"), "Send");
  // A refusal keeps everything.
  await page.keyboard.press("Enter");
  await page.evaluate(() => window.ack(false));
  await page.waitForTimeout(50);
  check("refused: draft kept", await text(), " and more");
  // Editing inside the sent part before the answer: nothing is guessed, everything stays.
  await page.keyboard.press("Enter");
  await page.keyboard.press("Home");
  await page.keyboard.type("X");
  await page.evaluate(() => window.ack(true));
  await page.waitForTimeout(50);
  check("changed meanwhile: kept whole", await text(), "X and more");
  // @ opens on a trigger after white space; Enter picks; a path with a space is quoted; one space follows.
  await page.keyboard.press("End");
  await page.keyboard.type(" @my");
  await page.waitForTimeout(100);
  check("@ list open", await page.evaluate(() => !!document.querySelector(".mention-list")), true);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(50);
  check("@ pick quoted", await text(), "X and more @\"src/my file.ts\" ");
  check("@ pick didn't send", await page.evaluate(() => window.sends.length), 3);
  // Escape closes the list and keeps the trigger text.
  await page.keyboard.type("@ab");
  await page.waitForTimeout(100);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(50);
  check("escape closes list", await page.evaluate(() => !!document.querySelector(".mention-list")), false);
  check("escape keeps text", (await text()).endsWith("@ab"), true);
  // No @ inside an email.
  await page.keyboard.type(" a@b");
  await page.waitForTimeout(100);
  check("no list in email", await page.evaluate(() => !!document.querySelector(".mention-list")), false);
  // A dropped text: plain text, never HTML; a dropped file: never its name as text.
  const before = await text();
  await page.evaluate(() => {
    const el = document.querySelector('[role="textbox"]');
    const dt = new DataTransfer(); dt.items.add(new File(["x"], "secret.txt", { type: "text/plain" })); dt.setData("text/plain", "/Users/me/secret.txt");
    const r = document.createRange(); r.selectNodeContents(el); r.collapse(false);
    el.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertFromDrop", dataTransfer: dt, bubbles: true, cancelable: true, targetRanges: [new StaticRange({ startContainer: r.startContainer, startOffset: r.startOffset, endContainer: r.endContainer, endOffset: r.endOffset })] }));
  });
  await page.waitForTimeout(30);
  check("file drop adds no text", await text(), before);
  return out.join("\n");
}
