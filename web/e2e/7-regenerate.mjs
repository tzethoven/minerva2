import { chromium } from "playwright-core";
const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP devbox 127.0.0.1"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const idle = async () => { await page.waitForTimeout(400); await page.waitForSelector(".composer .act.primary:has-text('Send')", { timeout: 30000 }); };
await page.goto("http://devbox:7375/next/?space=demo");
await page.waitForSelector(".input");
await page.fill(".input", "Hello"); await page.keyboard.press("Enter"); await idle();
await page.fill(".input", "Show me a table"); await page.keyboard.press("Enter"); await idle();
for (let i = 0; i < 2; i++) {
  const last = page.locator(".msg.assistant").last();
  await last.hover();
  await last.locator("button:has-text('Regenerate')").click();
  await page.waitForTimeout(800); await idle(); await page.waitForTimeout(800);
}
const users = await page.locator(".msg.user").allInnerTexts();
console.log("user messages:", users.length, "| pickers:", (await page.locator(".branches").allInnerTexts()).map((t) => t.replace(/\n/g, "")));
// Back to the first answer, then regenerate from there too.
await page.locator(".msg.assistant").last().locator(".branches button").first().click();
await page.waitForTimeout(1500);
console.log("after ‹:", (await page.locator(".branches").allInnerTexts()).map((t) => t.replace(/\n/g, "")));
console.log("header:", await page.locator(".top .title").innerText(), "| on rows:", await page.locator(".row.on").count());
await page.screenshot({ path: "/tmp/pw/regen.png" });
console.log(errors.join("; ") || "no errors");
await browser.close();
