// docs/issues/0010: a new Conversation gets a Title, the owner renames it and archives it,
// another device sees both, and it comes back from the Archived list. Against the demo.
import { chromium } from "playwright-core";
const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP devbox 127.0.0.1"] });
const check = (ok, what) => (console.log(`${ok ? "ok    " : "FAILED"} ${what}`), ok || (process.exitCode = 1));
const errors = [];
const open = async (url, viewport) => {
  const page = await browser.newPage({ viewport });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(url);
  await page.waitForSelector(".input");
  return page;
};
// Unique per run: the demo keeps what earlier runs left.
const name = `Garden ${Date.now() % 100000}?`;
const laptop = await open("http://devbox:7375/next/?space=demo", { width: 1280, height: 860 });
await laptop.fill(".input", "Plan the garden for spring");
await laptop.keyboard.press("Enter");
await laptop.waitForSelector(".top .title:has-text('About Plan the garden')", { timeout: 15000 });
check(true, "the header shows Minerva's Title");
check(await laptop.locator(".row.on .row-title:has-text('About Plan the garden')").count() === 1, "and so does the sidebar row");
const phone = await open(laptop.url(), { width: 390, height: 844 });

await laptop.click(".top button:has-text('Rename')");
await laptop.fill(".rename input", name);
await laptop.click(".rename button:has-text('Save')");
await laptop.waitForSelector(`.top .title:has-text('${name}')`);
check(true, "the owner renames it, exactly as typed");
await phone.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
await phone.waitForSelector(`.top .title:has-text('${name}')`, { timeout: 25000 });
check(true, "the phone shows the new Title");

await laptop.click(".top button:has-text('Archive')");
await laptop.waitForFunction(() => !new URLSearchParams(location.search).get("c"));
// The list is read again after the archive lands; wait for it rather than racing it.
await laptop.waitForFunction((n) => ![...document.querySelectorAll(".rows .row-title")].some((e) => e.textContent === n), name, { timeout: 5000 }).catch(() => {});
check(await laptop.locator(`.rows .row-title:has-text('${name}')`).count() === 0, "archiving takes it out of the sidebar");
await phone.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
await phone.click(".mobile-only:has-text('☰')");
await phone.waitForFunction((n) => ![...document.querySelectorAll(".rows .row-title")].some((e) => e.textContent === n), name, { timeout: 25000 });
check(true, "and out of the phone's");

await laptop.click(".side-head.toggle:has-text('Archived')");
await laptop.click(`.row.archived:has-text('${name}')`);
await laptop.waitForSelector(".top .badge:has-text('Archived')");
await laptop.waitForSelector(".msg.user:has-text('Plan the garden for spring')", { timeout: 10000 }).catch(() => {});
check(await laptop.locator(".msg.user:has-text('Plan the garden for spring')").count() === 1, "an archived Conversation opens, marked Archived");
await laptop.click(".top button:has-text('Unarchive')");
await laptop.waitForSelector(`.rows .row-title:has-text('${name}')`);
check(true, "and Unarchive brings it back");
await laptop.screenshot({ path: "/tmp/pw/titles.png" });
check(errors.length === 0, `no page errors${errors.length ? ": " + errors.join("; ") : ""}`);
await browser.close();
