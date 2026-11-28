/**
 * docs/issues/0002, the whole path: v1's real Shell, booted in jsdom, against the
 * real v2 server.
 *
 * Every other test drives one side. This one is v1's `index.html` and `app.js`
 * calling `/api/*` and opening `/ws` on a v2 process, a message typed into the
 * composer and sent with the Send button, and the answer read back out of the
 * transcript's DOM — the same route an owner's click takes, minus the layout jsdom
 * does not have. One boot per file, because `app.js` imports once per process.
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { after, test } from "node:test";
import { WebSocket as NodeWebSocket } from "ws";

import { bootShell, settle } from "./support/shell.js";
import { spacesRoot } from "./support/run.ts";

const root = spacesRoot("sport");
const child = spawn(
  process.execPath,
  ["--experimental-strip-types", "--no-warnings", new URL("./support/server-child.ts", import.meta.url).pathname],
  {
    env: {
      PATH: process.env.PATH,
      SPACES_ROOT: root,
      STEPS: JSON.stringify([{ text: "Monday is **legs**." }]),
    },
    stdio: ["ignore", "pipe", "inherit"],
  },
);
after(() => {
  child.kill("SIGKILL");
  rmSync(root, { recursive: true, force: true });
});

// Captured before the shell installs its own: the page's \`fetch\` *is* this one, re-aimed.
const realFetch = globalThis.fetch;
const port = await new Promise((resolve) =>
  child.stdout.setEncoding("utf8").once("data", (line) => resolve(JSON.parse(line).port)),
);

/** The browser's WebSocket, pointed at the v2 server: the page thinks it is `localhost`. */
const sockets = [];
class ToServer extends NodeWebSocket {
  constructor(url) {
    super(String(url).replace("://localhost", `://127.0.0.1:${port}`));
    sockets.push(this);
    this.addEventListener("message", (event) => {
      if (JSON.parse(String(event.data)).type === "ready") this.ready = true;
    });
  }
}

async function until(check, what, timeoutMs = 15_000) {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await settle(50);
  }
}

test("the owner sends a message from v1's composer and reads v2's answer in the transcript", async () => {
  const { dom, click } = await bootShell({
    fetch: (url, init) => realFetch(new URL(String(url), `http://127.0.0.1:${port}`), init),
    WebSocket: ToServer,
  });
  const document = dom.window.document;

  // `ready` re-enables the composer: a Send before it is refused by the Shell
  // ("not connected"), which is v1's behaviour and not what is under test.
  await until(() => document.getElementById("space-name").textContent === "sport", "the Space to open");
  await until(() => sockets.some((s) => s.readyState === s.OPEN && s.ready), "the socket to be ready");

  const composer = document.getElementById("composer-text");
  composer.value = "What is on Monday?";
  composer.dispatchEvent(new dom.window.Event("input"));
  click(document.getElementById("send"));

  const transcript = document.getElementById("chat-history");
  await until(() => transcript.textContent.includes("Monday is legs."), "the answer in the transcript");
  assert.match(transcript.innerHTML, /<strong>legs<\/strong>/, "rendered as Markdown");
  assert.ok(transcript.textContent.includes("What is on Monday?"), "the owner's message is drawn");

  // The settle repaint has fetched v2's history and the sidebar has a row for it.
  await until(() => document.getElementById("conversations").textContent.includes("What is on Monday?"), "a sidebar row");
});
