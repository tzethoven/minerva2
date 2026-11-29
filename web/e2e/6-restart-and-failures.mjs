// docs/issues/0008: the new Shell survives a restart and says when something fails.
// Runs its own demo server (port 7376, a fresh Space in /tmp), over http://devbox.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";

// Run from wherever playwright-core is installed: REPO says where Minerva 2 is.
const repo = process.env.REPO ?? new URL("../..", import.meta.url).pathname;
const root = mkdtempSync(join(tmpdir(), "m2-e2e-"));
const port = 7376;
let server;
const start = () =>
  new Promise((resolve) => {
    server = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", "web/demo-server.ts"], {
      cwd: repo,
      env: { ...process.env, DEMO_ROOT: root, PORT: String(port), TPS: "10" },
      stdio: ["ignore", "pipe", "inherit"],
    });
    server.stdout.on("data", (d) => String(d).includes("[demo]") && resolve());
  });
const stop = (signal) => new Promise((resolve) => (server.once("exit", resolve), server.kill(signal)));
const check = (ok, what) => {
  console.log(`${ok ? "ok    " : "FAILED"} ${what}`);
  if (!ok) process.exitCode = 1;
};

await start();
const browser = await chromium.launch({ args: ["--host-resolver-rules=MAP devbox 127.0.0.1"] });
const errors = [];
const open = async (url, viewport = { width: 1280, height: 860 }) => {
  const page = await browser.newPage({ viewport });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(url);
  await page.waitForSelector(".input");
  return page;
};
const idle = (page) => page.waitForSelector(".composer .act.primary:has-text('Send')", { timeout: 60000 });
const lastAnswer = (page) => page.locator(".msg.assistant").last().innerText();
const base = `http://devbox:${port}/next/?space=demo`;

try {
  // 1. A restart mid-answer: both devices reconnect by themselves and the answer finishes.
  const laptop = await open(base);
  await laptop.fill(".input", "Tell me a long story please");
  await laptop.keyboard.press("Enter");
  await laptop.waitForSelector(".msg.assistant", { timeout: 20000 });
  await laptop.waitForFunction(() => new URLSearchParams(location.search).get("c"));
  const phone = await open(laptop.url(), { width: 390, height: 844 });
  await stop("SIGKILL");
  await laptop.waitForSelector(".connection.offline", { timeout: 10000 });
  check(true, "the laptop says it can't reach Minerva");
  await start();
  await laptop.waitForSelector(".connection.offline", { state: "detached", timeout: 15000 });
  await idle(laptop);
  await idle(phone);
  const answer = await lastAnswer(laptop);
  check(/You said: Tell me a long story please[\s\S]*paste a picture/.test(answer), "the answer finishes after the restart");
  check((await lastAnswer(phone)) === answer, "the phone shows the same finished answer");
  check((await laptop.locator(".msg.assistant").count()) === 1, "one answer, not two");

  // 2. A message sent while the server is down is sent when it's back, and answered once.
  await stop("SIGTERM");
  await laptop.waitForSelector(".connection.offline", { timeout: 10000 });
  await laptop.fill(".input", "Sent while you were away");
  await laptop.keyboard.press("Enter");
  await laptop.waitForTimeout(500);
  await start();
  await laptop.waitForFunction(() => document.body.innerText.includes("You said: Sent while you were away"), null, { timeout: 30000 });
  await idle(laptop);
  await laptop.reload();
  await laptop.waitForSelector(".msg.user");
  const users = await laptop.locator(".msg.user").allInnerTexts();
  check(users.filter((t) => t.includes("Sent while you were away")).length === 1, "the queued message is sent once");
  check((await laptop.locator(".msg.assistant").count()) === 2, "and answered once");

  // 3. Failures say so.
  const [chooser] = await Promise.all([laptop.waitForEvent("filechooser"), laptop.click(".attach")]);
  await chooser.setFiles({ name: "huge.bin", mimeType: "application/octet-stream", buffer: Buffer.alloc(11 * 1024 * 1024) });
  await laptop.waitForSelector(".error:has-text('at most 10 MB')", { timeout: 5000 });
  check(true, "a too-big Attachment is refused with a sentence");
  await laptop.click(".error");

  // The server refusing an upload: its sentence reaches the owner.
  await laptop.route("**/attachments?**", (route) => route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "Refused: not today" }) }));
  const [again] = await Promise.all([laptop.waitForEvent("filechooser"), laptop.click(".attach")]);
  await again.setFiles({ name: "note.txt", mimeType: "text/plain", buffer: Buffer.from("hi") });
  await laptop.waitForSelector(".error:has-text('note.txt was not uploaded: Refused: not today')", { timeout: 5000 });
  check(true, "an upload the server refuses says why");
  await laptop.unroute("**/attachments?**");
  await laptop.click(".error");
  await laptop.evaluate(() => window.dispatchEvent(new PromiseRejectionEvent("unhandledrejection", { promise: Promise.resolve(), reason: new Error("a stray failure") })));
  await laptop.waitForSelector(".error:has-text('a stray failure')", { timeout: 5000 });
  check(true, "an error nothing handled still shows");
  check(errors.length === 0, `no page errors${errors.length ? `: ${errors.join("; ")}` : ""}`);
} finally {
  await browser.close();
  await stop("SIGTERM");
  rmSync(root, { recursive: true, force: true });
}
