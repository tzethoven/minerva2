/**
 * docs/issues/0015: a Module's Errands and fetch, over v1's routes.
 */

import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { spacesRoot } from "./support/run.ts";
import { server } from "./support/server.ts";

const SCHEMA = { type: "object", properties: { done: { type: "array", items: { type: "string" } }, total: { type: "integer" } }, required: ["done", "total"] };

/** A Space with the workout Module and its `today` document. */
function workoutSpace() {
  const root = spacesRoot("sport");
  const dir = join(root, "sport", "modules", "workout");
  mkdirSync(join(dir, "state"), { recursive: true });
  writeFileSync(join(dir, "module.js"), "export function mount(el) { el.textContent = 'Workout'; }\n");
  writeFileSync(join(dir, "MODULE.md"), "---\nname: Workout\ndescription: Tick off today's session.\n---\n\n`today` holds what is done.\n");
  writeFileSync(join(dir, "state", "today.json"), JSON.stringify({ done: [], total: 0 }));
  return { root, file: join(dir, "state", "today.json") };
}

const ask = (base: string, body: unknown) =>
  fetch(`${base}/api/spaces/sport/modules/workout/errand`, { method: "POST", body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: (await r.json()) as any }));

test("an Errand writes the next document through result, and is not a Conversation", async () => {
  const { root, file } = workoutSpace();
  const s = await server(
    [
      // A wrong shape first: refused with a sentence, and the Model corrects it in the same Errand.
      { tool: "result", args: { done: ["Squat"], total: 1, mood: "good" } },
      { tool: "result", args: { done: ["Squat"], total: 1 } },
    ],
    undefined,
    root,
  );
  const answer = await ask(s.base, { document: "today", action: "Tick off the squat", schema: SCHEMA });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.deepEqual(answer.body, { document: "today", value: { done: ["Squat"], total: 1 } });
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { done: ["Squat"], total: 1 });
  const status = (await s.get("/api/spaces/sport/modules/workout/errand")).body;
  assert.equal(status.inFlight, false);
  assert.equal(status.last.writes, 1);
  assert.equal((await s.get("/api/v2/spaces/sport/conversations")).body.conversations.length, 0, "an Errand is not listed");
  assert.equal((await s.get("/api/spaces/sport/conversations")).body.conversations.length, 0);
});

test("a Module's mistakes are refused before any request, in v1's sentences", async () => {
  const { root } = workoutSpace();
  const s = await server([], undefined, root);
  const oneOf = await ask(s.base, { document: "today", action: "x", schema: { type: "object", oneOf: [] } });
  assert.equal(oneOf.status, 403);
  assert.match(oneOf.body.error, /does not support `oneOf`/);
  assert.match((await ask(s.base, { document: "today", action: "", schema: SCHEMA })).body.error, /needs an action/);
  assert.match((await ask(s.base, { document: "today", action: "x", schema: { type: "array", items: { type: "string" } } })).body.error, /top level must be/);
  const missing = await fetch(`${s.base}/api/spaces/sport/modules/nope/errand`, { method: "POST", body: "{}" });
  assert.equal(missing.status, 403);
});

test("one Errand per Module at a time, and one cut off by a restart still lands, once", async () => {
  const { root, file } = workoutSpace();
  // Slow enough to be running when it is killed: the tool call's arguments stream at 2 tokens a second.
  const steps = [{ tool: "result", args: { done: ["Squat", "Lunge", "Deadlift", "Row", "Press"], total: 5 } }];
  const first = await server(steps, 2, root);
  const pending = ask(first.base, { document: "today", action: "Do the whole session", schema: SCHEMA }).catch(() => undefined);
  for (let i = 0; i < 50 && !(await first.get("/api/spaces/sport/modules/workout/errand")).body.inFlight; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal((await first.get("/api/spaces/sport/modules/workout/errand")).body.inFlight, true);
  const second = await ask(first.base, { document: "today", action: "Again", schema: SCHEMA });
  assert.equal(second.status, 403);
  assert.match(second.body.error, /already running an Errand/);
  await first.kill();
  await pending;
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { done: [], total: 0 }, "nothing written before the restart");

  const again = await server(steps, 50, root);
  let status: any;
  for (let i = 0; i < 100; i++) {
    status = (await again.get("/api/spaces/sport/modules/workout/errand")).body;
    if (!status.inFlight && status.last) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(status.inFlight, false, "the lock is released when it ends");
  assert.equal(status.last.written, true);
  assert.equal(status.last.writes, 1, "written once");
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).total, 5);
});

test("api.fetch reaches the public internet only, and says why not", async () => {
  const { root } = workoutSpace();
  const s = await server([], undefined, root);
  const refused = await fetch(`${s.base}/api/spaces/sport/modules/workout/fetch?url=${encodeURIComponent("http://127.0.0.1:1/")}`);
  assert.equal(refused.status, 403);
  assert.equal(refused.headers.get("x-minerva-refused"), "1");
  assert.match(((await refused.json()) as any).error, /127\.0\.0\.1/);
  const noUrl = await fetch(`${s.base}/api/spaces/sport/modules/workout/fetch`);
  assert.match(((await noUrl.json()) as any).error, /needs a URL/);
});
