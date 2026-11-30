// docs/issues/0012: Memory in the sidebar, a viewer that follows a Turn's write, and a Module
// that reads Memory. Against the demo.
import { chromium } from "playwright-core";
const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP devbox 127.0.0.1"] });
const check = (ok, what) => (console.log(`${ok ? "ok    " : "FAILED"} ${what}`), ok || (process.exitCode = 1));
const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.goto("http://devbox:7375/next/?space=demo");
await page.waitForSelector(".tree.memory");

const heads = await page.locator(".side-head").allInnerTexts();
const at = (t) => heads.findIndex((h) => h.toUpperCase().includes(t));
check(at("MODULES") >= 0 && at("MODULES") < at("FILES") && at("FILES") < at("MEMORY"), `Modules, then Files, then Memory: ${JSON.stringify(heads)}`);
check((await page.locator(".tree.memory .tree-row").first().innerText()).startsWith("Space Brief"), "the Space Brief is first, and named");
check((await page.locator(".tree.memory .tree-row:has-text('modules')").count()) === 0, "a Module's files are not Memory");
check((await page.locator(".tree.memory .tree-row:has-text('attachments')").count()) === 0, "Attachments are apart from Memory");
const folded = page.locator(".side-head.toggle:has-text('Files')");
if (await folded.count()) {
  await folded.click();
  check((await page.locator(".tree.attachments .tree-row").count()) > 0, "and listed under Files when unfolded");
}

// The viewer follows a write made mid-Turn.
await page.click(".tree.memory .tree-row.dir:has-text('plans')");
await page.click(".tree.memory .tree-row.file:has-text('week.md')");
await page.waitForSelector(".file-view .md h1");
const word = `tuesday${Date.now() % 100000}`;
await page.fill(".input", `Please remember ${word}`);
await page.keyboard.press("Enter");
await page.waitForSelector(`.file-view .md:has-text('${word}')`, { timeout: 15000 });
check((await page.locator(".composer button:has-text('Stop')").count()) === 1, "the open file updates while the Turn is still running");
await page.waitForSelector(".composer .act.primary:has-text('Send')", { timeout: 30000 });

// A Module reads Memory.
await page.click(".modules .tree-row:has-text('Plan')");
// The Module draws in a shadow root, which innerText doesn't reach; CSS locators do.
await page.waitForSelector(".right .refused", { timeout: 10000 }).catch(() => {});
const text = [
  await page.locator(".right .week").innerText().catch(() => ""),
  ...(await page.locator(".right .files li").allInnerTexts()),
  await page.locator(".right .refused").innerText().catch(() => ""),
].join("\n");
check(text.includes(word), "the Plan Module reads plans/week.md through api.memory.read");
check(text.includes("AGENTS.md (Space Brief)") && text.includes("notes.txt"), "and lists Memory through api.memory.list");
check(text.includes("modules is not Memory"), "and is refused a Module's source, with v1's sentence");
await page.screenshot({ path: "/tmp/pw/memory.png" });
check(errors.length === 0, `no page errors${errors.length ? ": " + errors.join("; ") : ""}`);
await browser.close();
