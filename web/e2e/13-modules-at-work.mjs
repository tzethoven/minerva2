// docs/issues/0015: Minerva writes a Module in a Turn and it mounts when the Turn settles; a
// Module's Errand writes its state; api.fetch refuses a private address. Against the demo.
import { chromium } from "playwright-core";
const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP devbox 127.0.0.1"] });
const check = (ok, what) => (console.log(`${ok ? "ok    " : "FAILED"} ${what}`), ok || (process.exitCode = 1));
const errors = [];
const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
page.on("pageerror", (e) => errors.push(e.message));
await page.goto("http://devbox:7375/next/?space=demo");
await page.waitForSelector(".input");

const name = `m${Date.now() % 100000}`;
await page.fill(".input", `Please build a module called ${name}`);
await page.keyboard.press("Enter");
await page.waitForSelector(`.modules .tree-row:has-text('${name}')`, { timeout: 30000 });
check(true, "the Module Minerva wrote is in the sidebar once the Turn settles");
await page.click(`.modules .tree-row:has-text('${name}')`);
await page.waitForSelector(`.right .built:has-text('Hello from ${name}')`, { timeout: 10000 });
check(true, "and it mounts");

await page.click(".modules .tree-row:has-text('Coach')");
await page.waitForSelector(".right .suggest");
await page.click(".right .suggest");
await page.waitForSelector(".right .status:has-text('Written.')", { timeout: 30000 });
const next = await page.locator(".right .next").innerText();
check(/× \d/.test(next), `an Errand wrote the next session: ${next}`);
const state = await (await fetch("http://127.0.0.1:7375/api/spaces/demo/modules/coach/state/next")).json();
check(next.startsWith(state.value?.session ?? "?"), "and it is the Module's state on disk");
check((await page.locator(`.rows .row-title:has-text('Suggest the next session')`).count()) === 0, "the Errand is not a Conversation in the sidebar");

await page.click(".right .fetch");
await page.waitForSelector(".right .status:has-text('127.0.0.1')", { timeout: 10000 });
check(true, `api.fetch refuses a private address: ${await page.locator(".right .status").innerText()}`);
check(errors.length === 0, `no page errors${errors.length ? ": " + errors.join("; ") : ""}`);
await browser.close();
