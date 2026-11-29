/**
 * v1's real Shell (`test/support/shell.js`) booted against a real v2 server.
 *
 * The page thinks it is on `localhost`; its `fetch` and its `WebSocket` are re-aimed
 * at the v2 process. One boot per test file, because `app.js` imports once per
 * process — which is why this is a helper and not a describe.
 */

import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { after } from "node:test";
import { WebSocket as NodeWebSocket } from "ws";

import { spacesRoot } from "./run.ts";
import { bootShell, settle } from "./shell.js";

// Captured before the shell installs its own: the page's `fetch` *is* this one, re-aimed.
const realFetch = globalThis.fetch;

/** Start v2 on `steps`, boot the Shell against it, and wait until it can send. */
export async function bootAgainstV2(steps) {
  const root = spacesRoot("sport");
  const child = spawn(
    process.execPath,
    ["--experimental-strip-types", "--no-warnings", new URL("./server-child.ts", import.meta.url).pathname],
    { env: { PATH: process.env.PATH, SPACES_ROOT: root, STEPS: JSON.stringify(steps) }, stdio: ["ignore", "pipe", "inherit"] },
  );
  after(() => {
    child.kill("SIGKILL");
    rmSync(root, { recursive: true, force: true });
  });
  const port = await new Promise((resolve) =>
    child.stdout.setEncoding("utf8").once("data", (line) => resolve(JSON.parse(line).port)),
  );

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

  const shell = await bootShell({
    fetch: (url, init) => realFetch(new URL(String(url), `http://127.0.0.1:${port}`), init),
    WebSocket: ToServer,
  });
  const document = shell.dom.window.document;
  await until(() => document.getElementById("space-name").textContent === "sport", "the Space to open");
  // `ready` re-enables the composer: a Send before it is refused by the Shell
  // ("not connected"), which is v1's behaviour and not what is under test.
  await until(() => sockets.some((s) => s.readyState === s.OPEN && s.ready), "the socket to be ready");

  return {
    ...shell,
    document,
    /** Type into the composer and press Send, as the owner does. */
    say(text) {
      const composer = document.getElementById("composer-text");
      composer.value = text;
      composer.dispatchEvent(new shell.dom.window.Event("input"));
      shell.click(document.getElementById("send"));
    },
    transcript: () => document.getElementById("chat-history"),
  };
}

export async function until(check, what, timeoutMs = 15_000) {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await settle(50);
  }
}
