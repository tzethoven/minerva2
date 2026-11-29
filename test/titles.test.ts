/**
 * docs/issues/0010: Titles, rename and archive, over `/api/v2/` and `/ws2`.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { normaliseTitle, ownerTitle } from "../src/titles.ts";
import { spacesRoot } from "./support/run.ts";
import { server, type Frame } from "./support/server.ts";

const settled = (f: Frame) => f.type === "view" && !f.live.run && f.entries.some((e: any) => e.kind === "pi.assistant");
const patch = (base: string, id: number, body: unknown) =>
  fetch(`${base}/api/v2/spaces/sport/conversations/${id}`, { method: "PATCH", body: JSON.stringify(body) });

test("a Model's Title is tidied, and an owner's is kept as typed", () => {
  assert.equal(normaliseTitle(' "Sorting the tax letters." '), "Sorting the tax letters");
  assert.equal(ownerTitle("  Wednesday?\n"), "Wednesday?");
  assert.equal(ownerTitle("x".repeat(200)).length, 80);
});

test("a new Conversation is named after its first message, once, and every Branch shares the name", async () => {
  const s = await server([{ text: "Legs Monday." }, { text: "Arms Tuesday." }, { text: "Legs Thursday." }], undefined, spacesRoot("sport"), { TITLES: "1" });
  const phone = s.socket2();
  const { conversation } = await phone.until((f) => f.type === "ready", "ready");
  phone.send({ type: "input", text: "Plan my week", requestId: "a" });
  const first = await phone.until(settled, "the answer");
  let rows = (await s.get("/api/v2/spaces/sport/conversations")).body.conversations;
  for (let i = 0; i < 20 && !rows[0]?.title; i++) {
    await new Promise((r) => setTimeout(r, 100));
    rows = (await s.get("/api/v2/spaces/sport/conversations")).body.conversations;
  }
  assert.equal(rows[0].title, "A scripted title");

  // The owner renames it; a later message does not rename it back.
  assert.equal((await patch(s.base, conversation, { title: "  Wednesday?  " })).status, 200);
  phone.send({ type: "input", text: "And arms?", requestId: "b" });
  await phone.until((f) => settled(f) && f.entries.filter((e: any) => e.kind === "pi.assistant").length === 2, "the second answer");
  await new Promise((r) => setTimeout(r, 300));
  assert.equal((await s.get("/api/v2/spaces/sport/conversations")).body.conversations[0].title, "Wednesday?");

  // A Branch is listed under the family's Title, and renaming the Branch renames the family.
  const user = first.entries.find((e: any) => e.kind === "pi.user");
  phone.send({ type: "edit", before: user.id, text: "Plan my month", requestId: "c" });
  const { conversation: branch } = await phone.until((f) => f.type === "forked", "the Branch");
  await s.socket2(branch).until(settled, "the Branch's answer");
  assert.equal((await patch(s.base, branch, { title: "The month" })).status, 200);
  rows = (await s.get("/api/v2/spaces/sport/conversations")).body.conversations;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, "The month");
  assert.equal((await patch(s.base, branch, { title: "   " })).status, 400, "a Title cannot be emptied");
  phone.close();
});

test("an archived Conversation leaves the list, is listed as archived, and comes back", async () => {
  const s = await server([{ text: "Done." }, { text: "Also done." }]);
  const ids: number[] = [];
  for (const text of ["Keep me", "Archive me"]) {
    const phone = s.socket2();
    ids.push((await phone.until((f) => f.type === "ready", "ready")).conversation);
    phone.send({ type: "input", text, requestId: text });
    await phone.until(settled, "the answer");
    phone.close();
  }
  assert.equal((await patch(s.base, ids[1]!, { archived: true })).status, 200);
  const listed = (await s.get("/api/v2/spaces/sport/conversations")).body.conversations;
  assert.deepEqual(listed.map((r: any) => r.firstMessage), ["Keep me"]);
  const archived = (await s.get("/api/v2/spaces/sport/conversations?archived=1")).body.conversations;
  assert.deepEqual(archived.map((r: any) => r.firstMessage), ["Archive me"]);
  // Still openable while archived.
  assert.equal((await s.get(`/api/v2/spaces/sport/conversations/${ids[1]}/family`)).status, 200);
  assert.equal((await patch(s.base, ids[1]!, { archived: false })).status, 200);
  assert.equal((await s.get("/api/v2/spaces/sport/conversations")).body.conversations.length, 2);
  assert.equal((await patch(s.base, 9999, { archived: true })).status, 404);
});
