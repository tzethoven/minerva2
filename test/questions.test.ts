/**
 * docs/issues/0004: a Question survives a restart.
 *
 * Driven as v1's Shell drives it — a `question` frame to draw a card from, an
 * `answer` frame back, `tool_execution_end` to resolve the card — against a real v2
 * process on the SQLite Store, which these tests kill with SIGKILL while a Question
 * is waiting. v1 closed such a Question as unanswered on the next open; here it is
 * still asked.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Step } from "./support/faux.ts";
import { server } from "./support/server.ts";

const ASK: Step = {
  tool: "ask_user_question",
  args: {
    question: "Which day is legs?",
    details: "The plan has two free days.",
    options: [{ label: "Monday (Recommended)" }, { label: "Thursday", value: "thu" }],
  },
};

/** The tool result the Model was given for the Question, read back from history. */
async function questionResult(s: Awaited<ReturnType<typeof server>>, sessionFile: string) {
  const history = await s.get(`/api/spaces/sport/history?conversation=${sessionFile}`);
  const result = history.body.entries.find((e: any) => e.message.role === "toolResult" && e.message.toolName === "ask_user_question");
  assert.ok(result, "no Question result in history");
  return { message: result.message, entries: history.body.entries };
}

test("a Question is asked, answered with an option, and the run carries on with the answer", async () => {
  const s = await server([ASK, { text: "Legs on Monday, then." }]);
  const phone = s.socket();
  const { sessionFile } = await phone.until((f) => f.type === "ready", "ready");
  phone.send({ type: "prompt", text: "Plan my week." });

  const { question } = await phone.until((f) => f.type === "question", "the Question");
  assert.equal(question.question, "Which day is legs?");
  assert.equal(question.details, "The plan has two free days.");
  assert.deepEqual(question.options.map((o: any) => [o.label, o.value]), [
    ["Monday (Recommended)", "Monday (Recommended)"],
    ["Thursday", "thu"],
  ]);

  phone.send({ type: "answer", toolCallId: question.toolCallId, answer: { kind: "option", index: 1 } });
  const end = await phone.event("tool_execution_end", "the card resolving");
  assert.equal(end.toolCallId, question.toolCallId);
  assert.equal(end.result.details.status, "answered");
  assert.equal(end.result.details.answer.label, "Monday (Recommended)");
  await phone.event("agent_settled");

  const { message, entries } = await questionResult(s, sessionFile);
  assert.match(message.content[0].text, /The owner chose: 1\. Monday/);
  assert.equal(message.details.status, "answered", "history redraws the answered card");
  assert.match(JSON.stringify(entries.at(-1).message.content), /Legs on Monday, then/);
  phone.close();
});

test("asked, killed, restarted, answered: the Turn carries on, and nothing was closed unanswered", async () => {
  const first = await server([ASK, { text: "unreachable" }]);
  const phone = first.socket();
  const { sessionFile } = await phone.until((f) => f.type === "ready", "ready");
  phone.send({ type: "prompt", text: "Plan my week." });
  await phone.until((f) => f.type === "question", "the Question");
  await first.kill();
  phone.close();

  // Only the answer that follows the Question is scripted: the Question is not asked
  // a second time, because it never stopped being asked.
  const second = await server([{ text: "Thursday it is." }], undefined, first.root);
  const laptop = second.socket(sessionFile);
  const ready = await laptop.until((f) => f.type === "ready", "ready after the restart");
  assert.equal(ready.isStreaming, true, "the run is still on — it is waiting on the owner");
  const { question } = await laptop.until((f) => f.type === "question", "the Question, after the restart");
  assert.equal(question.question, "Which day is legs?");

  laptop.send({ type: "answer", toolCallId: question.toolCallId, answer: { kind: "text", text: "Thursday" } });
  await laptop.event("agent_settled", "the Turn to settle");

  const { message, entries } = await questionResult(second, sessionFile);
  assert.equal(message.content[0].text, "The owner answered: Thursday");
  assert.equal(message.isError, false);
  const results = entries.filter((e: any) => e.message.role === "toolResult");
  assert.equal(results.length, 1, "one result for the Question: the answer, not a repair");
  assert.match(JSON.stringify(entries.at(-1).message.content), /Thursday it is/);
  laptop.close();
});

test("two devices answer at once: exactly one answer is used, and both see it", async () => {
  const s = await server([ASK, { text: "Done." }]);
  const phone = s.socket();
  const { sessionFile } = await phone.until((f) => f.type === "ready", "ready");
  const laptop = s.socket(sessionFile);
  await laptop.until((f) => f.type === "ready", "ready on the laptop");
  phone.send({ type: "prompt", text: "Plan my week." });
  const [{ question }] = await Promise.all([
    phone.until((f) => f.type === "question", "the Question on the phone"),
    laptop.until((f) => f.type === "question", "the Question on the laptop"),
  ]);

  phone.send({ type: "answer", toolCallId: question.toolCallId, answer: { kind: "option", index: 1 } });
  laptop.send({ type: "answer", toolCallId: question.toolCallId, answer: { kind: "option", index: 2 } });

  const [onPhone, onLaptop] = await Promise.all([phone.event("tool_execution_end"), laptop.event("tool_execution_end")]);
  assert.deepEqual(onPhone.result.details.answer, onLaptop.result.details.answer, "both devices show the same answer");
  await Promise.all([phone.event("agent_settled"), laptop.event("agent_settled")]);
  const { entries } = await questionResult(s, sessionFile);
  assert.equal(entries.filter((e: any) => e.message.role === "toolResult").length, 1, "one answer, not two");
  assert.ok(!phone.frames.some((f) => f.type === "error") && !laptop.frames.some((f) => f.type === "error"), "the losing answer is not an error");
  phone.close();
  laptop.close();
});

test("Stop cancels a pending Question, and history draws it as cancelled", async () => {
  const s = await server([ASK, { text: "unreachable" }]);
  const phone = s.socket();
  const { sessionFile } = await phone.until((f) => f.type === "ready", "ready");
  phone.send({ type: "prompt", text: "Plan my week." });
  const { question } = await phone.until((f) => f.type === "question", "the Question");

  phone.send({ type: "abort" });
  const end = await phone.event("tool_execution_end", "the card resolving");
  assert.equal(end.toolCallId, question.toolCallId);
  assert.equal(end.result.details.status, "cancelled", "a card v1 can draw, not one with no details");
  assert.equal(end.result.details.question, "Which day is legs?");
  await phone.event("agent_settled");

  const { message } = await questionResult(s, sessionFile);
  assert.equal(message.details.status, "cancelled");
  assert.match(message.details.message, /stopped/);
  phone.close();
});

test("Stop cancels a Question that was asked before a restart", async () => {
  const first = await server([ASK]);
  const phone = first.socket();
  const { sessionFile } = await phone.until((f) => f.type === "ready", "ready");
  phone.send({ type: "prompt", text: "Plan my week." });
  await phone.until((f) => f.type === "question", "the Question");
  await first.kill();
  phone.close();

  const second = await server([{ text: "unreachable" }], undefined, first.root);
  const laptop = second.socket(sessionFile);
  await laptop.until((f) => f.type === "question", "the Question, after the restart");
  laptop.send({ type: "abort" });
  const end = await laptop.event("tool_execution_end", "the card resolving");
  assert.equal(end.result.details.status, "cancelled");
  await laptop.event("agent_settled");
  laptop.close();
});

test("a malformed answer is refused with a sentence, and the Question stays asked", async () => {
  const s = await server([ASK, { text: "Done." }]);
  const phone = s.socket();
  await phone.until((f) => f.type === "ready", "ready");
  phone.send({ type: "prompt", text: "Plan my week." });
  const { question } = await phone.until((f) => f.type === "question", "the Question");
  phone.send({ type: "answer", toolCallId: question.toolCallId, answer: { kind: "option" } });
  assert.equal((await phone.until((f) => f.type === "error", "a refusal")).message, "Malformed answer");
  phone.send({ type: "answer", toolCallId: question.toolCallId, answer: { kind: "dismiss" } });
  const end = await phone.event("tool_execution_end");
  assert.equal(end.result.details.status, "cancelled");
  assert.match(end.result.details.message, /dismissed/);
  phone.close();
});

test("typing instead of answering steers Minerva and leaves the Question standing", async () => {
  // v1's promise (README, Questions). In Pi Durable a Steer joins the run after the
  // current tool calls, and the Question *is* the current tool call, so the Steer
  // waits behind it and reaches the Model together with the answer.
  const s = await server([ASK, { text: "Legs first, on Monday." }]);
  const phone = s.socket();
  const { sessionFile } = await phone.until((f) => f.type === "ready", "ready");
  phone.send({ type: "prompt", text: "Plan my week." });
  const { question } = await phone.until((f) => f.type === "question", "the Question");

  phone.send({ type: "steer", text: "Actually, do legs first." });
  await new Promise((r) => setTimeout(r, 1_000));
  assert.ok(!phone.events().some((e) => e.type === "tool_execution_end"), "the Question is still asked");
  assert.ok(!phone.frames.some((f) => f.type === "error"), "the Steer was accepted");

  phone.send({ type: "answer", toolCallId: question.toolCallId, answer: { kind: "option", index: 1 } });
  await phone.event("agent_settled");
  const { entries } = await questionResult(s, sessionFile);
  const order = entries.map((e: any) => e.message.role);
  assert.deepEqual(order, ["user", "assistant", "toolResult", "user", "assistant"], "answer, then the Steer, then one reply to both");
  assert.match(JSON.stringify(entries[3].message.content), /legs first/);
  phone.close();
});
