// docs/issues/0013: the Context figure, Minerva compacting by itself, the owner's Compact, and
// the divider with its summary. Against the demo (a 24k window, compacting from 14k).
import { chromium } from "playwright-core";
const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP devbox 127.0.0.1"] });
const check = (ok, what) => (console.log(`${ok ? "ok    " : "FAILED"} ${what}`), ok || (process.exitCode = 1));
const errors = [];
const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
page.on("pageerror", (e) => errors.push(e.message));
page.on("dialog", (d) => d.accept());
const idle = async () => { await page.waitForTimeout(400); await page.waitForSelector(".composer .act.primary:has-text('Send')", { timeout: 60000 }); };
const say = async (text) => { await page.fill(".input", text); await page.keyboard.press("Enter"); await idle(); };
const long = (i) => `Notes ${i}: ${"the squat went well, depth was good and the bar moved fast ".repeat(260)}`;
const percent = async () => Number((await page.locator(".chip").innerText()).match(/(\d+)%/)?.[1] ?? NaN);

await page.goto("http://devbox:7375/next/?space=demo");
await page.waitForSelector(".input");
check((await page.locator(".chip").count()) === 0, "no figure before the first answer");
await say("Hello there");
await page.waitForSelector(".chip:has-text('Context')");
const first = await percent();
check(first >= 0 && first < 20, `a figure after the first answer: ${first}%`);

// Long messages until Minerva compacts by itself.
let compacted = false;
const seen = [];
for (let i = 0; i < 8 && !compacted; i++) {
  await say(long(i));
  await page.waitForTimeout(1500);
  compacted = (await page.locator(".msg.system details.compaction").count()) > 0;
  seen.push((await page.locator(".chip").count()) ? await page.locator(".chip").innerText() : "(none)");
}
check(compacted, `Minerva compacted by itself, the figure went ${seen.join(" → ")}`);
// The next request, with the long message added, is what crosses the threshold (14k of 24k),
// so the last figure shown before it is lower than the threshold.
check(seen.filter((s) => /Context/.test(s)).map((s) => Number(s.match(/\d+/)[0])).every((n, i, a) => i === 0 || n > a[i - 1]), "and the figure climbed until then");
await page.click("details.compaction summary");
await page.waitForSelector(".compaction-summary:has-text('A demo summary')");
check(true, "the divider opens to the summary");
await say("And after?");
check((await page.locator(".msg.assistant").last().innerText()).includes("And after?"), "the Conversation keeps answering after it");
await page.screenshot({ path: "/tmp/pw/compacted.png" });

// The owner's Compact, on a fresh Conversation that hasn't reached the threshold.
await page.goto("http://devbox:7375/next/?space=demo");
await page.waitForSelector(".input");
await say(long("a"));
await say(long("b"));
await page.waitForSelector(".chip:has-text('Context')");
await page.click(".chip");
await page.waitForSelector(".msg.system details.compaction", { timeout: 30000 });
check(true, "Compact in the header compacts, after a confirm");
await page.waitForFunction(() => !document.querySelector(".chip"), null, { timeout: 5000 }).catch(() => {});
check((await page.locator(".chip").count()) === 0, "and the figure goes until the next answer");

const phone = await browser.newPage({ viewport: { width: 390, height: 844 } });
await phone.goto(page.url());
await phone.waitForSelector(".input");
await phone.evaluate(() => document.querySelector(".input"));
const header = await phone.locator(".top").boundingBox();
check(header.height < 70, `the phone's header stays on one line (${header.height}px)`);
await phone.screenshot({ path: "/tmp/pw/compact-phone.png" });
check(errors.length === 0, `no page errors${errors.length ? ": " + errors.join("; ") : ""}`);
await browser.close();
