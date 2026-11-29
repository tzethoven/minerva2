// Over http://devbox, not localhost: an insecure context, as the owner reaches the Devbox.
// Before the fix, crypto.randomUUID() threw here and Send did nothing at all.
import { chromium } from "playwright-core";
const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP devbox 127.0.0.1'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
page.on("console", (m) => console.log("console:", m.type(), m.text()));
page.on("pageerror", (e) => console.log("pageerror: " + e.message));
page.on("websocket", (ws) => { ws.on("framesent", (f) => console.log("sent", f.payload.slice(0, 200))); ws.on("framereceived", (f) => console.log("recv", String(f.payload).slice(0, 100))); });
await page.goto("http://devbox:7375/next/?space=demo");
await page.waitForSelector(".input");
const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.click(".attach")]);
await chooser.setFiles({ name: "Umicore.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
await page.waitForTimeout(1000);
await page.fill(".input", "Here is a file");
await page.keyboard.press("Enter");
await page.waitForTimeout(3000);
console.log("user msgs", await page.locator(".msg.user").count(), "error", await page.locator(".error").innerText().catch(() => "-"));
await browser.close();
