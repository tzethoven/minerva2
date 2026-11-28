/**
 * Runs `test/support/child.ts` and lets a test wait for its events, or kill it.
 */

import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Step } from "./faux.ts";

const CHILD = new URL("./child.ts", import.meta.url).pathname;

export interface Brief {
  spacesRoot: string;
  space: string;
  message: string;
  requestId: string;
  steps: Step[];
  tps?: number;
  writeDelayMs?: number;
  writeLog?: string;
}

export interface ChildEvent {
  event: string;
  [key: string]: unknown;
}

export interface Running {
  child: ChildProcess;
  /** The first event named `name`, or a rejection naming what the child said instead. */
  next(name: string, timeoutMs?: number): Promise<ChildEvent>;
  /** `kill -9`, and wait for it to be gone. */
  kill(): Promise<void>;
  exited: Promise<number | null>;
}

export function run(brief: Brief): Running {
  const child = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", CHILD], {
    env: {
      PATH: process.env.PATH,
      SPACES_ROOT: brief.spacesRoot,
      SPACE: brief.space,
      MESSAGE: brief.message,
      REQUEST_ID: brief.requestId,
      STEPS: JSON.stringify(brief.steps),
      TPS: brief.tps ? String(brief.tps) : "",
      WRITE_DELAY_MS: brief.writeDelayMs ? String(brief.writeDelayMs) : "",
      WRITE_LOG: brief.writeLog ?? "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const events: ChildEvent[] = [];
  const waiters: (() => void)[] = [];
  let stderr = "";
  let buffer = "";
  child.stdout!.setEncoding("utf8").on("data", (chunk: string) => {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      if (line.trim()) events.push(JSON.parse(line));
    }
    waiters.splice(0).forEach((w) => w());
  });
  child.stderr!.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
  const exited = new Promise<number | null>((resolve) =>
    child.on("exit", (code) => {
      resolve(code);
      waiters.splice(0).forEach((w) => w());
    }),
  );

  const next = (name: string, timeoutMs = 30_000) =>
    new Promise<ChildEvent>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no "${name}" in ${timeoutMs} ms; saw ${JSON.stringify(events)}\n${stderr}`)), timeoutMs);
      const check = () => {
        const found = events.find((e) => e.event === name);
        if (found) {
          clearTimeout(timer);
          resolve(found);
        } else if (child.exitCode !== null || child.signalCode !== null) {
          clearTimeout(timer);
          reject(new Error(`child exited before "${name}"; saw ${JSON.stringify(events)}\n${stderr}`));
        } else {
          waiters.push(check);
        }
      };
      check();
    });

  return {
    child,
    next,
    exited,
    async kill() {
      child.kill("SIGKILL");
      await exited;
    },
  };
}

/** A fresh Spaces root with the named Spaces in it, each with a Space Brief. */
export function spacesRoot(...spaces: string[]): string {
  const root = mkdtempSync(join(tmpdir(), "minerva2-"));
  for (const space of spaces) {
    mkdirSync(join(root, space));
    writeFileSync(join(root, space, "AGENTS.md"), `The ${space} Space. Answer briefly.\n`);
  }
  return root;
}
