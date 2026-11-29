/**
 * docs/issues/0011: search across a Space's Conversations.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { server, type Frame } from "./support/server.ts";

const settled = (n: number) => (f: Frame) => f.type === "view" && !f.live.run && f.entries.filter((e: any) => e.kind === "pi.assistant").length === n;
const patch = (base: string, id: number, body: unknown) => fetch(`${base}/api/v2/spaces/sport/conversations/${id}`, { method: "PATCH", body: JSON.stringify(body) });

test("search finds messages and answers on every Branch, newest first, and leaves archived ones out", async () => {
  const s = await server([
    { text: "Squats on Monday, deadlifts Thursday." },
    { text: "Rest on Sunday." },
    { text: "Deadlifts move to Friday." },
    { text: "Deadlifts are archived away." },
  ]);
  const search = async (q: string) => (await s.get(`/api/v2/spaces/sport/search?q=${encodeURIComponent(q)}`)).body.hits as any[];

  const a = s.socket2();
  const { conversation: week } = await a.until((f) => f.type === "ready", "ready");
  a.send({ type: "input", text: "Plan legs", requestId: "1" });
  const first = await a.until(settled(1), "the answer");
  a.send({ type: "input", text: "And the weekend?", requestId: "2" });
  await a.until(settled(2), "the second answer");
  // A Branch: the first message edited.
  const user = first.entries.find((e: any) => e.kind === "pi.user");
  a.send({ type: "edit", before: user.id, text: "Plan legs, but not Thursday", requestId: "3" });
  const { conversation: branch } = await a.until((f) => f.type === "forked", "the Branch");
  await s.socket2(branch).until(settled(1), "the Branch's answer");

  const hits = await search("deadlifts");
  assert.deepEqual(hits.map((h) => h.conversation), [branch, week], "newest first, one on each Branch");
  assert.equal(hits[0].line, "Deadlifts move to Friday.");
  assert.equal(hits[0].role, "assistant");
  assert.ok(hits.every((h) => h.family === week), "both in one family");
  assert.ok(typeof hits[1].entry === "number");

  // Every word must match, in any order and case; an inherited entry is found once.
  assert.deepEqual((await search("MONDAY squats")).map((h) => h.conversation), [week]);
  assert.equal((await search("plan legs")).length, 2, "the original and the edited message, not the inherited copy");
  assert.equal((await search("")).length, 0);

  // A Title that matches finds its Conversation even when no message does.
  await patch(s.base, week, { title: "Leg day planning" });
  const byTitle = await search("planning");
  assert.equal(byTitle[0].role, "title");

  // Archived families are left out.
  const b = s.socket2();
  const { conversation: other } = await b.until((f) => f.type === "ready", "ready");
  b.send({ type: "input", text: "Old plan", requestId: "4" });
  await b.until(settled(1), "its answer");
  assert.equal((await search("archived away")).length, 1);
  await patch(s.base, other, { archived: true });
  assert.equal((await search("archived away")).length, 0);
  a.close();
  b.close();
});
