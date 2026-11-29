/**
 * docs/issues/0012: Memory at v1's routes, by v1's rule, which is what a Module's `api.memory`
 * and the new Shell's sidebar both read.
 */

import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { spacesRoot } from "./support/run.ts";
import { server, type Frame } from "./support/server.ts";

test("Memory is every file outside a dot-directory and modules/, with the Brief and Attachments flagged", async () => {
  const root = spacesRoot("sport");
  const dir = join(root, "sport");
  mkdirSync(join(dir, "plans"));
  mkdirSync(join(dir, "modules/workout"), { recursive: true });
  mkdirSync(join(dir, "attachments"));
  mkdirSync(join(dir, ".pi"));
  writeFileSync(join(dir, "plans/week.md"), "# Week\n");
  writeFileSync(join(dir, "notes.md"), "Notes\n");
  writeFileSync(join(dir, "modules/workout/module.js"), "export function mount() {}\n");
  writeFileSync(join(dir, "attachments/photo.txt"), "sent\n");
  writeFileSync(join(dir, ".pi/settings.json"), "{}\n");
  writeFileSync(join(dir, ".env"), "SECRET=1\n");
  writeFileSync(join(root, "outside.md"), "Not in the Space\n");
  symlinkSync(join(root, "outside.md"), join(dir, "escape.md"));

  const s = await server([{ text: "Done." }], undefined, root);
  const listed = (await s.get("/api/spaces/sport/memory")).body.memory as any[];
  assert.deepEqual(
    listed.map((f) => [f.path, f.brief ?? false, f.attachment ?? false]),
    [["AGENTS.md", true, false], ["notes.md", false, false], ["attachments/photo.txt", false, true], ["plans/week.md", false, false]],
    "the Store (.minerva2), .pi, .env, modules/ and a symlink out are not Memory",
  );

  const read = (path: string) => s.get(`/api/spaces/sport/memory/file?path=${encodeURIComponent(path)}`);
  assert.deepEqual((await read("plans/week.md")).body, { text: "# Week\n" });
  const refusedModule = await read("modules/workout/module.js");
  assert.equal(refusedModule.status, 403);
  assert.match(refusedModule.body.error, /a Module opens from the sidebar/);
  assert.equal((await read(".env")).status, 403);
  assert.equal((await read("escape.md")).status, 403);
  assert.equal((await read("../outside.md")).status, 403);
});

test("a file Minerva writes in a Turn is Memory as soon as it is written", async () => {
  const s = await server([{ tool: "write", args: { path: "plans/new.md", content: "Fresh\n" } }, { text: "Written." }]);
  const phone = s.socket2();
  await phone.until((f) => f.type === "ready", "ready");
  phone.send({ type: "input", text: "Write it down", requestId: "a" });
  await phone.until((f: Frame) => f.type === "view" && !f.live.run && f.entries.some((e: any) => e.kind === "pi.assistant"), "the answer");
  const listed = (await s.get("/api/spaces/sport/memory")).body.memory as any[];
  assert.ok(listed.some((f) => f.path === "plans/new.md"));
  assert.deepEqual((await s.get("/api/spaces/sport/memory/file?path=plans/new.md")).body, { text: "Fresh\n" });
  phone.close();
});
