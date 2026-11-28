/**
 * docs/issues/0001: a Conversation survives a kill mid-Turn.
 *
 * Every test here runs Minerva as a real process over the real SQLite Store and
 * kills it with SIGKILL — not a close, which Pi Durable treats differently — then
 * starts a second process over the same Space and asks what it made of it.
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

import { run, spacesRoot } from "./support/run.ts";

const roots: string[] = [];
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));
function fresh(...spaces: string[]) {
  const root = spacesRoot(...spaces);
  roots.push(root);
  return root;
}

type Settled = {
  submissionId: number;
  status: string;
  answer?: string;
  maxRssKb: number;
  entries: { kind: string; model?: { role: string; stopReason?: string; isError?: boolean; text: string }[] }[];
};
const assistants = (s: Settled) => s.entries.flatMap((e) => e.model ?? []).filter((m) => m.role === "assistant");

test("killed mid-stream, a restarted Minerva settles the Turn with one answer and keeps the cut-off attempt", async () => {
  const root = fresh("sport");
  const long = Array.from({ length: 400 }, (_, i) => `word${i}`).join(" ");
  const brief = { spacesRoot: root, space: "sport", message: "Tell me a long story.", requestId: "story-1" };

  const first = run({ ...brief, steps: [{ text: long }], tps: 20 });
  await first.next("streaming");
  // A watch sees a partial answer at once, but storage gets it within
  // `settings.progress.persistWithinMs` (1 s by default): a crash loses up to
  // that much of what streamed. Wait past it, so there is a partial to keep.
  await new Promise((r) => setTimeout(r, 1_500));
  await first.kill();

  const second = run({ ...brief, steps: [{ text: "The end." }] });
  const settled = (await second.next("settled")) as unknown as Settled;
  await second.exited;

  assert.equal(settled.status, "done");
  assert.equal(settled.answer, "The end.");
  const answers = assistants(settled);
  assert.equal(answers.length, 2, `the cut-off attempt and the answer: ${JSON.stringify(settled.entries)}`);
  assert.equal(answers[0]!.stopReason, "aborted");
  assert.ok(answers[0]!.text.startsWith("word0"), "the partial answer is kept as it streamed");
  assert.equal(answers[1]!.stopReason, "stop");
  const users = settled.entries.filter((e) => e.kind === "pi.user");
  assert.equal(users.length, 1, "the owner's message was not admitted twice");
});

test("killed during a write, the write is not rerun and the Model is told it was interrupted", async () => {
  const root = fresh("admin");
  const writeLog = join(root, "writes.log");
  const brief = { spacesRoot: root, space: "admin", message: "Write a note.", requestId: "note-1", writeLog };

  const first = run({
    ...brief,
    steps: [{ tool: "write", args: { path: "note.md", content: "hello" } }, { text: "unreachable" }],
    writeDelayMs: 60_000, // the file lands, then the call is held open until the kill
  });
  await first.next("tool");
  while (!existsSync(writeLog)) await new Promise((r) => setTimeout(r, 50));
  await first.kill();

  const second = run({ ...brief, steps: [{ text: "The write may not have finished." }] });
  const settled = (await second.next("settled")) as unknown as Settled;
  await second.exited;

  assert.equal(readFileSync(writeLog, "utf8"), "write\n", "write ran exactly once across both processes");
  assert.equal(readFileSync(join(root, "admin", "note.md"), "utf8"), "hello");
  const result = settled.entries.flatMap((e) => e.model ?? []).find((m) => m.role === "toolResult");
  assert.ok(result?.isError, "the interrupted call is an error result");
  assert.match(result!.text, /interrupted/);
  assert.equal(settled.answer, "The write may not have finished.");
});

test("the same requestId after a restart returns the original submission, not a second Turn", async () => {
  const root = fresh("sport");
  const brief = { spacesRoot: root, space: "sport", message: "Hello.", requestId: "hello-1" };

  const first = run({ ...brief, steps: [{ text: "First answer." }] });
  const a = (await first.next("settled")) as unknown as Settled;
  await first.exited;

  // A Model that would answer differently, if it were asked.
  const second = run({ ...brief, steps: [{ text: "Second answer." }] });
  const b = (await second.next("settled")) as unknown as Settled;
  await second.exited;

  assert.equal(b.submissionId, a.submissionId);
  assert.equal(b.answer, "First answer.");
  assert.equal(assistants(b).length, 1, "no second Turn was run");

  // Recorded for docs/issues/0001: what one Minerva process costs.
  console.log(`[minerva2] peak RSS of a child that ran one Turn: ${Math.round(a.maxRssKb / 1024)} MB`);
});
