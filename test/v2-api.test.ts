/**
 * The UI spike's server half (`src/v2-api.ts`): the view as it is, families of
 * forks, the file browser's routes behind the fence, and Attachments.
 */

import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai";

import { fencedEnvironmentFor } from "../src/fence.ts";
import { importSpace } from "../src/importer.ts";
import { Minerva } from "../src/minerva.ts";
import { localSpaceFiles } from "../src/space-files.ts";
import { spaceIn } from "../src/spaces.ts";
import { sqliteStoreFor } from "../src/store.ts";
import { spacesRoot } from "./support/run.ts";
import { server, type Frame } from "./support/server.ts";

const settled = (f: Frame) => f.type === "view" && !f.live.run && f.entries.some((e: any) => e.kind === "pi.assistant");

test("/ws2 sends Pi Durable's view itself, and an edit is a fork the family lists as a branch", async () => {
  const s = await server([{ text: "Legs on Monday." }, { text: "Legs on Thursday, then." }]);
  const phone = s.socket2();
  const { conversation } = await phone.until((f) => f.type === "ready", "ready");
  phone.send({ type: "input", text: "When is legs?" });
  const view = await phone.until(settled, "the answer");
  const user = view.entries.find((e: any) => e.kind === "pi.user");
  assert.equal(user.model[0].content, "When is legs?");

  // There is an entry before the first message (the system prompt's), so it can be forked through.
  phone.send({ type: "edit", before: user.id, text: "When is legs, if not Monday?" });
  const { conversation: fork } = await phone.until((f) => f.type === "forked", "the fork");
  assert.notEqual(fork, conversation);

  const branch = s.socket2(fork);
  await branch.until((f) => f.type === "view" && !f.live.run && f.entries.some((e: any) => e.kind === "pi.assistant" && e.conversationId === fork), "the fork's answer");

  const { body } = await s.get(`/api/v2/spaces/sport/conversations/${conversation}/family`);
  assert.equal(body.members.length, 2);
  const [a, b] = body.members;
  // Inherited entries keep their ids: that is what lets the browser draw one tree.
  const shared = a.entries.filter((e: any) => b.entries.some((f: any) => f.id === e.id));
  assert.ok(shared.length >= 1 && !shared.some((e: any) => e.kind === "pi.user"), "the edited message is not shared");
  assert.equal(b.parent.conversationId, conversation);

  const list = await s.get(`/api/v2/spaces/sport/conversations`);
  assert.equal(list.body.conversations.length, 1, "one row per family");
  assert.equal(list.body.conversations[0].branches, 2);
  assert.equal(list.body.conversations[0].open, fork, "opens where the owner left off");
  phone.close();
  branch.close();
});

test("the file routes list, read and edit the Space, and refuse .env and the Store", async () => {
  const s = await server([]);
  mkdirSync(join(s.root, "sport", "plans"), { recursive: true });
  writeFileSync(join(s.root, "sport", "plans", "week.md"), "# Week\n");
  writeFileSync(join(s.root, "sport", ".env"), "SECRET=1\n");

  const { body } = await s.get("/api/v2/spaces/sport/tree");
  const names = JSON.stringify(body.tree);
  assert.match(names, /plans\/week\.md/);
  assert.doesNotMatch(names, /\.env|\.minerva2/);

  const read = await fetch(`${s.base}/api/v2/spaces/sport/file?path=plans/week.md`);
  assert.equal(await read.text(), "# Week\n");
  const put = await fetch(`${s.base}/api/v2/spaces/sport/file?path=plans/week.md`, { method: "PUT", body: "# Week\n\nLegs.\n" });
  assert.equal(put.status, 200);
  assert.equal(readFileSync(join(s.root, "sport", "plans", "week.md"), "utf8"), "# Week\n\nLegs.\n");

  for (const path of [".env", ".minerva2/harness.sqlite", "../other/x"]) {
    const refused = await fetch(`${s.base}/api/v2/spaces/sport/file?path=${encodeURIComponent(path)}`);
    assert.equal(refused.status, 403, path);
  }
  const created = await fetch(`${s.base}/api/v2/spaces/sport/file?path=new.md`, { method: "PUT", body: "x" });
  assert.equal(created.status, 404, "the editor edits; it does not create");
});

test("a pasted picture is stored as an Attachment and sent to the Model as an image", async () => {
  const s = await server([{ text: "A red square." }]);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");
  const stored = await fetch(`${s.base}/api/v2/spaces/sport/attachments?name=${encodeURIComponent("Screen Shot.png")}`, { method: "POST", body: png });
  assert.equal(stored.status, 201);
  const { path } = (await stored.json()) as { path: string };
  assert.match(path, /^attachments\/\d{4}-\d\d-\d\d-Screen-Shot\.png$/);

  const phone = s.socket2();
  await phone.until((f) => f.type === "ready", "ready");
  phone.send({ type: "input", text: "What is this?", attachments: [path] });
  const view = await phone.until(settled, "the answer");
  const content = view.entries.find((e: any) => e.kind === "pi.user").model[0].content;
  assert.equal(content[1].type, "image");
  assert.equal(content[1].mimeType, "image/png");
  assert.match(content[0].text, new RegExp(path));
  phone.close();
});

test("an input is acknowledged, and sending it again after a reconnect makes no second message", async () => {
  const s = await server([{ text: "Once." }, { text: "Twice?" }]);
  const first = s.socket2();
  const { conversation } = await first.until((f) => f.type === "ready", "ready");
  first.send({ type: "input", text: "Only once", requestId: "r-1" });
  await first.until((f) => f.type === "accepted" && f.requestId === "r-1", "the acknowledgement");
  await first.until(settled, "the answer");
  first.close();

  // What a browser does on reconnect with an input it never saw acknowledged.
  const again = s.socket2(conversation);
  await again.until((f) => f.type === "ready", "ready");
  again.send({ type: "input", text: "Only once", requestId: "r-1" });
  await again.until((f) => f.type === "accepted" && f.requestId === "r-1", "the second acknowledgement");
  const { body } = await s.get(`/api/v2/spaces/sport/conversations/${conversation}/family`);
  const users = body.members[0].entries.filter((e: any) => e.kind === "pi.user");
  assert.equal(users.length, 1);
  assert.equal(body.members[0].entries.filter((e: any) => e.kind === "pi.assistant").length, 1);
  again.close();
});

test("the first message of an imported Conversation can be edited: the Branch is a new Conversation in its family", async () => {
  // A v1 session imported before the server opens the Store: its first entry is the message.
  const root = spacesRoot("sport");
  mkdirSync(join(root, "sport", ".sessions"));
  const t = (n: number) => new Date(Date.parse("2026-11-02T08:00:00Z") + n * 1000).toISOString();
  writeFileSync(
    join(root, "sport", ".sessions", "week.jsonl"),
    [
      { type: "session", version: 3, id: "v1-week", timestamp: t(0), cwd: "/spaces/sport" },
      { type: "message", id: "u1", parentId: null, timestamp: t(1), message: { role: "user", content: "Plan my week.", timestamp: 1 } },
      { type: "message", id: "a1", parentId: "u1", timestamp: t(2), message: { role: "assistant", content: [{ type: "text", text: "Legs Monday." }], stopReason: "stop", timestamp: 2 } },
      { type: "session_info", id: "i1", parentId: "a1", timestamp: t(3), name: "The week" },
    ].map((l) => JSON.stringify(l)).join("\n") + "\n",
  );
  const importer = new Minerva({ models: createModels(), model: { provider: "faux", modelId: "faux" }, storeFor: sqliteStoreFor, environmentFor: fencedEnvironmentFor(root), filesFor: localSpaceFiles });
  const space = spaceIn(root, "sport");
  const [outcome] = await importSpace(await importer.harness(space, context), space, { provider: "faux", modelId: "faux" }, context);
  await importer.close(context);
  const imported = (outcome as { conversation: number }).conversation;

  const s = await server([{ text: "Legs on Thursday." }], undefined, root);
  const phone = s.socket2(imported);
  const view = await phone.until((f) => f.type === "view", "the view");
  const first = view.entries.find((e: any) => e.kind === "pi.user");
  assert.equal(view.entries[0].id, first.id, "nothing before the first message to fork through");
  phone.send({ type: "edit", before: first.id, text: "Plan my week, legs on Thursday." });
  const { conversation: branch } = await phone.until((f) => f.type === "forked", "the Branch");

  const family = await s.get(`/api/v2/spaces/sport/conversations/${imported}/family`);
  assert.deepEqual(family.body.members.map((m: any) => m.id).sort(), [imported, branch].sort());
  await s.socket2(branch).until(settled, "the Branch's answer");
  const after = await s.get(`/api/v2/spaces/sport/conversations`);
  assert.equal(after.body.conversations.length, 1, "still one row");
  assert.equal(after.body.conversations[0].title, "The week", "under the imported Title");
  assert.equal(after.body.conversations[0].open, branch);
  phone.close();
});

test("an edit while Minerva is answering is refused with a sentence", async () => {
  const s = await server([{ text: "A long answer that takes a while to write out in full." }], 5);
  const phone = s.socket2();
  await phone.until((f) => f.type === "ready", "ready");
  phone.send({ type: "input", text: "Go", requestId: "go" });
  const running = await phone.until((f) => f.type === "view" && f.live.run && f.entries.some((e: any) => e.kind === "pi.user"), "the run");
  const first = running.entries.find((e: any) => e.kind === "pi.user");
  phone.send({ type: "edit", before: first.id, text: "Stop" });
  const refused = await phone.until((f) => f.type === "error", "the refusal");
  assert.match(refused.message, /Stop the answer first/);
  phone.close();
});
