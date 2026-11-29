/**
 * A v2 server as a real process on a scripted Model, and v1's Shell's socket to it.
 *
 * Shared by the tests that drive the server over HTTP and WebSockets in v1's wire
 * shapes (`test/server.test.ts`, `test/questions.test.ts`).
 */

import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { after } from "node:test";
import { WebSocket } from "ws";

import type { Step } from "./faux.ts";
import { spacesRoot } from "./run.ts";

const CHILD = new URL("./server-child.ts", import.meta.url).pathname;
const roots: string[] = [];
const children: ReturnType<typeof spawn>[] = [];
after(() => {
  for (const child of children) child.kill("SIGKILL");
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

/** A v2 server on a fresh Spaces root, scripted with `steps`. */
export async function server(steps: Step[], tps?: number, root = spacesRoot("sport"), env: Record<string, string> = {}) {
  if (!roots.includes(root)) roots.push(root);
  const child = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", CHILD], {
    env: { PATH: process.env.PATH, SPACES_ROOT: root, STEPS: JSON.stringify(steps), TPS: tps ? String(tps) : "", ...env },
    stdio: ["ignore", "pipe", "inherit"],
  });
  children.push(child);
  const port = await new Promise<number>((resolve, reject) => {
    child.stdout!.setEncoding("utf8").once("data", (line: string) => resolve(JSON.parse(line).port));
    child.once("exit", () => reject(new Error("server exited before listening")));
  });
  const base = `http://127.0.0.1:${port}`;
  return {
    root,
    base,
    /** The spike's socket (`src/v2-api.ts`). */
    socket2: (conversation?: number) => shellSocket(`ws://127.0.0.1:${port}/ws2?${new URLSearchParams({ space: "sport", ...(conversation ? { conversation: String(conversation) } : {}) })}`),
    /** What `docker stop` and `docker restart` send: SIGTERM, then wait for the exit. */
    /** A crash: SIGKILL, and wait for the exit. */
    kill: () =>
      new Promise<void>((resolve) => {
        child.once("exit", () => resolve());
        child.kill("SIGKILL");
      }),
    terminate: () =>
      new Promise<number | null>((resolve) => {
        child.once("exit", (code) => resolve(code));
        child.kill("SIGTERM");
      }),
    get: async (path: string) => {
      const response = await fetch(base + path);
      return { status: response.status, body: (await response.json()) as Record<string, any> };
    },
    socket: (conversation?: string) => shellSocket(`ws://127.0.0.1:${port}/ws?${new URLSearchParams({ space: "sport", ...(conversation ? { conversation } : {}) })}`),
  };
}

export type Frame = { type: string; [key: string]: any };

/** A socket that keeps every frame, and lets a test wait for one. */
export function shellSocket(url: string) {
  const socket = new WebSocket(url);
  const frames: Frame[] = [];
  const waiters: (() => void)[] = [];
  socket.on("message", (raw) => {
    frames.push(JSON.parse(String(raw)));
    waiters.splice(0).forEach((w) => w());
  });
  const until = (match: (f: Frame) => boolean, what: string, timeoutMs = 20_000) =>
    new Promise<Frame>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no ${what}; saw ${frames.map((f) => f.event?.type ?? f.type).join(", ")}`)), timeoutMs);
      const check = () => {
        const found = frames.find(match);
        if (found) {
          clearTimeout(timer);
          resolve(found);
        } else waiters.push(check);
      };
      check();
    });
  return {
    frames,
    events: () => frames.filter((f) => f.type === "event").map((f) => f.event),
    send: (message: object) => socket.send(JSON.stringify(message)),
    until,
    /** The first event of `type`, as the Shell's `onEvent` would get it. */
    event: async (type: string, what = type) => (await until((f) => f.type === "event" && f.event.type === type, what)).event,
    count: (type: string) => frames.filter((f) => f.type === "event" && f.event.type === type).length,
    close: () => socket.close(),
  };
}

