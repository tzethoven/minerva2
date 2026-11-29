// docs/issues/0014: every v1 Theme, the Shell and a Module readable in each, the choice kept
// per device, and a Background drawn. Against the demo.
import { chromium } from "playwright-core";
const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP devbox 127.0.0.1"] });
const check = (ok, what) => (console.log(`${ok ? "ok    " : "FAILED"} ${what}`), ok || (process.exitCode = 1));
const errors = [];
const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
const page = await context.newPage();
page.on("pageerror", (e) => errors.push(e.message));
await page.goto("http://devbox:7375/next/?space=demo&module=workout");
await page.waitForSelector(".input");
await page.waitForTimeout(800);

// WCAG contrast of two CSS colours, as the page computes them.
const contrast = () =>
  page.evaluate(() => {
    const rgb = (c) => {
      const probe = document.createElement("i");
      probe.style.color = c;
      document.body.append(probe);
      const [r, g, b] = getComputedStyle(probe).color.match(/[\d.]+/g).map(Number);
      probe.remove();
      return [r, g, b];
    };
    const lum = ([r, g, b]) => {
      const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const ratio = (a, b) => {
      const [x, y] = [lum(rgb(a)), lum(rgb(b))].sort((p, q) => q - p);
      return (x + 0.05) / (y + 0.05);
    };
    const root = getComputedStyle(document.documentElement);
    const host = document.querySelector(".module-slot > *");
    const moduleText = host ? getComputedStyle(host).color : "";
    const moduleBg = getComputedStyle(document.querySelector(".right")).backgroundColor;
    const text = getComputedStyle(document.querySelector(".title")).color;
    const side = getComputedStyle(document.querySelector(".side")).backgroundColor;
    return {
      shell: ratio(text, root.getPropertyValue("--bg")),
      side: ratio(getComputedStyle(document.querySelector(".row-title")).color, side),
      module: host ? ratio(moduleText, moduleBg) : 0,
      moduleFg: moduleText === rgb(root.getPropertyValue("--fg")).join() || moduleText,
    };
  });

await page.click(".side-foot button:has-text('Appearance')");
const names = await page.locator(".theme").evaluateAll((els) => els.map((e) => e.dataset.theme));
check(names.length === 17 && names[0] === "auto", `Auto and v1's 16 Themes: ${names.join(", ")}`);
const poor = [];
for (const name of names) {
  await page.click(`.theme[data-theme='${name}']`);
  await page.waitForTimeout(150);
  const c = await contrast();
  // v1's own Themes set the floor: `retrowave` and `cute` are low-contrast by design in v1 too.
  if (c.shell < 3 || c.side < 3 || c.module < 3) poor.push(`${name} ${JSON.stringify(c)}`);
  if (["auto", "dark", "light", "terminal", "cute", "organs"].includes(name)) {
    await page.keyboard.press("Escape");
    await page.screenshot({ path: `/tmp/pw/theme-${name}.png` });
    await page.click(".side-foot button:has-text('Appearance')");
  }
}
check(poor.length === 0, `the Shell and the Module are readable in every Theme${poor.length ? ": " + poor.join("; ") : ""}`);

await page.click(".theme[data-theme='forest']");
check(await page.evaluate(() => document.body.classList.contains("bg-pattern-petals") && !!document.querySelector("#petals-canvas")), "a Theme brings its Background (forest: petals)");
await page.selectOption(".bg-pick select", "rain");
await page.click(".theme[data-theme='ocean']");
check(await page.evaluate(() => !!document.querySelector("#rain-canvas")), "a chosen Background outlives a Theme change");
await page.keyboard.press("Escape");

const other = await context.newPage();
await other.goto("http://devbox:7375/next/?space=demo");
await other.waitForSelector(".input");
check(await other.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--bg").trim() === "#0b1a2c"), "the choice is kept on this device");
const fresh = await (await browser.newContext()).newPage();
await fresh.goto("http://devbox:7375/next/?space=demo");
await fresh.waitForSelector(".input");
check(await fresh.evaluate(() => !document.documentElement.classList.contains("themed")), "and another device starts on Auto");
check(errors.length === 0, `no page errors${errors.length ? ": " + errors.join("; ") : ""}`);
await browser.close();
