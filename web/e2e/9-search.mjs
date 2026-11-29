// docs/issues/0011: search the Space, open a hit on another Branch, land on its message.
import { chromium } from "playwright-core";
const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP devbox 127.0.0.1"] });
const check = (ok, what) => (console.log(`${ok ? "ok    " : "FAILED"} ${what}`), ok || (process.exitCode = 1));
const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const idle = async () => { await page.waitForTimeout(400); await page.waitForSelector(".composer .act.primary:has-text('Send')", { timeout: 30000 }); };
const word = `zebra${Date.now() % 100000}`;
await page.goto("http://devbox:7375/next/?space=demo");
await page.waitForSelector(".input");
await page.fill(".input", `Keep the ${word} fence`); await page.keyboard.press("Enter"); await idle();
for (let i = 0; i < 6; i++) { await page.fill(".input", `Filler message ${i}`); await page.keyboard.press("Enter"); await idle(); }
// Edit the first message so the original is on another Branch.
const first = page.locator(".msg.user").first();
await first.hover();
await first.locator("button:has-text('Edit')").click();
await page.fill(".edit-input", "Something else entirely");
await page.click("button:has-text('Send as a new branch')");
await page.waitForTimeout(800); await idle();
const branchUrl = page.url();
check((await page.locator(`.msg:has-text('${word}')`).count()) === 0, "the word is not on the Branch now open");

await page.fill(".search input", word);
await page.waitForSelector(".hit", { timeout: 5000 });
const hits = await page.locator(".hit").allInnerTexts();
check(hits.length === 2 && hits.some((h) => h.includes("You: Keep the")) && hits.some((h) => h.includes("Minerva:")), `two hits, the message and its echo: ${JSON.stringify(hits)}`);
await page.locator(".hit:has-text('You: Keep the')").click();
await page.waitForSelector(`.msg.user:has-text('${word}')`, { timeout: 5000 });
check(page.url() !== branchUrl, "the hit opens the other Branch");
await page.waitForSelector(".msg.found", { timeout: 5000 });
const box = await page.locator(`.msg.user:has-text('${word}')`).boundingBox();
check(box && box.y > 0 && box.y < 860, "and lands on the message");
await page.fill(".search input", "no-such-word-anywhere");
await page.waitForSelector(".none:has-text('Nothing found')");
check(true, "a search with no hits says so");
await page.fill(".search input", "");
check((await page.locator(".hit").count()) === 0 && (await page.locator(".rows:not(.hits) .row").count()) > 0, "clearing the search brings the list back");
check(errors.length === 0, `no page errors${errors.length ? ": " + errors.join("; ") : ""}`);
await browser.close();
