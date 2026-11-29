/**
 * The UI spike's server half (`src/v2-api.ts`): the view as it is, families of
 * forks, the file browser's routes behind the fence, and Attachments.
 */

import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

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
