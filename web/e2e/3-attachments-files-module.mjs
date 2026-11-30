import { chromium } from "playwright-core";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
const errors = [];
page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
page.on("console", (m) => m.type() === "error" && errors.push("console: " + m.text()));
const idle = async () => { await page.waitForTimeout(300); await page.waitForSelector(".composer .act.primary:has-text('Send')", { timeout: 30000 }); };
await page.goto("http://127.0.0.1:7375/next/?space=demo");
await page.waitForSelector(".input");
// Paste a picture: a real ClipboardEvent carrying a PNG file.
await page.focus(".input");
await page.evaluate(async () => {
  const c = document.createElement("canvas"); c.width = 120; c.height = 80;
  const g = c.getContext("2d"); g.fillStyle = "#c33"; g.fillRect(0, 0, 120, 80);
  const blob = await new Promise((r) => c.toBlob(r, "image/png"));
  const dt = new DataTransfer(); dt.items.add(new File([blob], "image.png", { type: "image/png" }));
  document.querySelector(".input").dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
});
await page.waitForSelector(".composer .chip", { timeout: 5000 }).catch(() => errors.push("no chip after paste"));
await page.fill(".input", "What is in this picture?");
await page.screenshot({ path: "/tmp/pw/8-pasted.png" });
await page.keyboard.press("Enter");
await idle();
await page.waitForTimeout(500);
await page.screenshot({ path: "/tmp/pw/9-sent-image.png" });
// Files: open plans/week.md, edit, save.
await page.click(".tree-row.dir:has-text('plans')");
await page.click(".tree-row.file:has-text('week.md')");
await page.waitForSelector(".file-view .md h1"); // Not the table: earlier runs rewrite the file.
await page.screenshot({ path: "/tmp/pw/10-file.png" });
await page.click(".file-view button:has-text('Edit')");
await page.fill(".editor", "# This week\n\nEdited in the new UI.\n");
await page.click(".file-view button:has-text('Save')");
await page.waitForSelector(".file-status:has-text('Saved')");
// Module.
await page.click(".modules .tree-row:has-text('Workout')");
await page.waitForTimeout(1500);
const ticks = page.locator(".module-slot").locator("input[type=checkbox]");
console.log("module checkboxes:", await ticks.count());
if (await ticks.count()) await ticks.first().check();
await page.waitForTimeout(500);
await page.screenshot({ path: "/tmp/pw/11-module.png" });
// Phone.
const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
await phone.goto(page.url().replace(/&module=[^&]*/, ""));
await phone.waitForTimeout(1500);
await phone.screenshot({ path: "/tmp/pw/12-phone.png" });
console.log(errors.join("\n") || "no errors");
await browser.close();
