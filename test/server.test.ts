/**
 * docs/issues/0002: v1's Shell talks to v2.
 *
 * The server runs as a real process (`test/support/server-child.ts`) on a scripted
 * Model and the SQLite Store, and is driven over real HTTP and real WebSockets in
 * v1's wire shapes — the ones `static/js/api.js` and `static/js/stream.js` send and
 * read. v1's own frontend tests run beside this, unchanged, against `static/`.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { server } from "./support/server.ts";

const LONG = Array.from({ length: 300 }, (_, i) => `word${i}`).join(" ");

test("the Shell's boot calls answer in v1's shapes", async () => {
  const s = await server([]);
  const spaces = await s.get("/api/spaces");
  assert.deepEqual(spaces.body.spaces, [{ name: "sport", hasBrief: true }]);
  const capabilities = await s.get("/api/capabilities");
  assert.deepEqual(capabilities.body.skills, []);
  assert.deepEqual((await s.get("/api/spaces/sport/conversations")).body, { conversations: [] });
  assert.deepEqual((await s.get("/api/spaces/sport/memory")).body.memory.map((f: { path: string }) => f.path), ["AGENTS.md"]);
  assert.deepEqual((await s.get("/api/spaces/sport/modules")).body, { modules: [] });
  assert.equal((await s.get("/api/spaces/nowhere/conversations")).status, 404);
});

test("a new Conversation: ready, a streamed answer, settle, then history and a sidebar row", async () => {
  const s = await server([{ text: "Squats, three by five." }]);
  const shell = s.socket();
  const ready = await shell.until((f) => f.type === "ready", "ready");
  assert.equal(ready.space, "sport");
  assert.equal(ready.isStreaming, false);
  assert.match(ready.sessionFile, /^\d+$/);
  assert.deepEqual(shell.frames[0], { type: "history", entries: [] }, "history first, as v1 sends it");

  shell.send({ type: "prompt", text: "What do I do on Monday?" });
  await shell.event("agent_settled");
  const types = shell.events().map((e) => e.type);
  assert.deepEqual(
    types.filter((t) => t !== "message_update"),
    ["agent_start", "message_end", "turn_end", "agent_settled"],
  );
  const end = shell.events().find((e) => e.type === "message_end");
  assert.equal(end.message.content[0].text, "Squats, three by five.");

  const history = await s.get(`/api/spaces/sport/history?conversation=${ready.sessionFile}`);
  const messages = history.body.entries.map((e: any) => [e.type, e.message.role]);
  assert.deepEqual(messages, [
    ["message", "user"],
    ["message", "assistant"],
  ]);
  assert.ok(history.body.entries.every((e: any) => typeof e.id === "string" && e.id));

  const rows = (await s.get("/api/spaces/sport/conversations")).body.conversations;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].path, ready.sessionFile);
  assert.equal(rows[0].firstMessage, "What do I do on Monday?");
  shell.close();
});

test("a device that attaches mid-answer is shown the half-written message at once", async () => {
  const s = await server([{ text: LONG }], 30);
  const phone = s.socket();
  const { sessionFile } = await phone.until((f) => f.type === "ready", "ready");
  phone.send({ type: "prompt", text: "Tell me everything." });
  await phone.event("message_update", "the answer streaming");

  const laptop = s.socket(sessionFile);
  const ready = await laptop.until((f) => f.type === "ready", "ready on the laptop");
  assert.equal(ready.isStreaming, true);
  const update = await laptop.event("message_update", "the partial answer on the laptop");
  // Straight after `ready`, before anything new streamed: it is the committed partial.
  const afterReady = laptop.frames.slice(laptop.frames.indexOf(ready) + 1);
  assert.equal(afterReady[0].event?.type, "agent_start");
  assert.match(update.assistantMessageEvent.partial.content[0].text, /^word0 word1/);

  await Promise.all([phone.event("agent_settled"), laptop.event("agent_settled")]);
  const final = laptop.events().find((e) => e.type === "message_end");
  assert.equal(final.message.content[0].text, LONG);
  phone.close();
  laptop.close();
});

test("a Steer from one device reaches the run both devices are watching", async () => {
  const s = await server([{ text: LONG }, { text: "Steered: legs instead." }], 40);
  const phone = s.socket();
  const { sessionFile } = await phone.until((f) => f.type === "ready", "ready");
  const laptop = s.socket(sessionFile);
  await laptop.until((f) => f.type === "ready", "ready on the laptop");

  phone.send({ type: "prompt", text: "Plan my week." });
  await laptop.event("message_update", "the answer streaming on the laptop");
  laptop.send({ type: "steer", text: "Actually, legs." });

  await Promise.all([phone.event("agent_settled"), laptop.event("agent_settled")]);
  for (const device of [phone, laptop]) {
    const answers = device.events().filter((e) => e.type === "message_end").map((e) => e.message.content[0].text);
    assert.deepEqual(answers, [LONG, "Steered: legs instead."], "one run, carried on after the Steer");
  }
  const history = await s.get(`/api/spaces/sport/history?conversation=${sessionFile}`);
  const said = history.body.entries.filter((e: any) => e.message.role === "user").map((e: any) => e.message.content);
  assert.equal(JSON.stringify(said).includes("Actually, legs."), true);
  phone.close();
  laptop.close();
});

test("what v2 does not do yet is refused with a sentence, not missing silently", async () => {
  const s = await server([]);
  const shell = s.socket();
  await shell.until((f) => f.type === "ready", "ready");
  shell.send({ type: "revert", targetId: "1", continuation: { kind: "message", text: "x" } });
  const refused = await shell.until((f) => f.type === "error", "a refusal");
  assert.match(refused.message, /"revert" is not in Minerva 2 yet/);
  const errand = await s.get("/api/spaces/sport/modules/workout/errand");
  assert.equal(errand.status, 501);
  assert.match(errand.body.error, /A Module's Errands and fetch is not in Minerva 2 yet/);
  shell.close();
});


test("a restart mid-answer — SIGTERM, as docker restart sends — loses nothing the owner sees", async () => {
  const first = await server([{ text: LONG }], 30);
  const phone = first.socket();
  const { sessionFile } = await phone.until((f) => f.type === "ready", "ready");
  phone.send({ type: "prompt", text: "Tell me everything." });
  await phone.event("message_update", "the answer streaming");
  const exit = await first.terminate();
  assert.equal(exit, 0, "shut down cleanly, without waiting for the open socket");

  // The same Spaces root, a new process, and a Model that answers again.
  const second = await server([{ text: "Picked up where I left off." }], undefined, first.root);
  const again = second.socket(sessionFile);
  await again.until((f) => f.type === "ready", "ready after the restart");
  await again.event("agent_settled", "the Turn to settle after the restart");

  const history = await second.get(`/api/spaces/sport/history?conversation=${sessionFile}`);
  const said = history.body.entries.map((e: any) => [e.message.role, e.message.stopReason ?? null]);
  assert.deepEqual(said.at(0), ["user", null]);
  assert.deepEqual(said.at(-1), ["assistant", "stop"]);
  assert.equal(history.body.entries.filter((e: any) => e.message.role === "user").length, 1, "the message was not sent twice");
  assert.match(JSON.stringify(history.body.entries.at(-1).message.content), /Picked up where I left off/);
  again.close();
});
