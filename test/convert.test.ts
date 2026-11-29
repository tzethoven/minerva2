/**
 * docs/issues/0009: a family of forks drawn as one tree (`web/src/convert.ts`).
 *
 * Members are written as Pi Durable stores them: a fork repeats its parent's entries through
 * the fork point *with the same ids*, and everything after has ids of its own.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { type Entry, type Member, treeOf } from "../web/src/convert.ts";

const user = (id: number, conversationId: number, text: string): Entry => ({ id, conversationId, kind: "pi.user", model: [{ role: "user", content: text }] });
const said = (id: number, conversationId: number, text: string): Entry => ({
  id,
  conversationId,
  kind: "pi.assistant",
  model: [{ role: "assistant", content: [{ type: "text", text }] }],
});
const start = (id: number, conversationId: number): Entry => ({ id, conversationId, kind: "minerva.start" });

/** Conversation 1: start, "Plan my week", answer, "And legs?", answer. */
const one: Member = { id: 1, running: false, entries: [start(1, 1), user(2, 1, "Plan my week"), said(3, 1, "Done."), user(4, 1, "And legs?"), said(5, 1, "Monday.")] };
/** Forked through entry 3, so it inherits 1-3, with its own entries after. */
const fork = (id: number, base: number, entries: Entry[]): Member => ({
  id,
  running: false,
  parent: { conversationId: 1, at: 3 },
  entries: [...one.entries.slice(0, 3), ...entries.map((e) => ({ ...e, id: e.id + base, conversationId: id }))],
});
const siblingsOf = (tree: ReturnType<typeof treeOf>, id: string) => {
  const parent = tree.nodes.find((n) => n.message.id === id)!.parentId;
  return tree.nodes.filter((n) => n.parentId === parent).map((n) => n.message.id);
};

test("an edit is a Branch on the owner's message", () => {
  const edited = fork(2, 100, [user(0, 0, "And arms?"), said(1, 0, "Thursday.")]);
  const tree = treeOf([one, edited], 2, undefined);
  assert.deepEqual(siblingsOf(tree, "4"), ["4", "100"]);
  assert.equal(tree.head, "101");
  assert.equal(tree.lastOf.get(1), "5");
});

test("a regenerate is a Branch on the answer, not a second copy of the message", () => {
  const regenerated = fork(2, 100, [user(0, 0, "And legs?"), said(1, 0, "Tuesday.")]);
  const again = fork(3, 200, [user(0, 0, "And legs?"), said(1, 0, "Friday.")]);
  const tree = treeOf([one, regenerated, again], 3, undefined);
  const users = tree.nodes.filter((n) => n.message.role === "user" && (n.message.content as any)[0].text === "And legs?");
  assert.equal(users.length, 1, "one 'And legs?'");
  assert.deepEqual(siblingsOf(tree, "5"), ["5", "101", "201"], "three answers to it");
  assert.equal(tree.head, "201");
  // The drawn message is conversation 1's entry 4; a regenerate from here must name the active
  // member's own entry.
  assert.equal(tree.real("4"), "200");
  assert.equal(tree.lastOf.get(2), "101");
});

test("an edit of a regenerated Branch", () => {
  const regenerated = fork(2, 100, [user(0, 0, "And legs?"), said(1, 0, "Tuesday.")]);
  // Conversation 4 forks conversation 2 through its answer, then edits the next message.
  const deeper: Member = {
    id: 4,
    running: false,
    parent: { conversationId: 2, at: 101 },
    entries: [...regenerated.entries, user(300, 4, "Why Tuesday?"), said(301, 4, "Rest days.")],
  };
  const tree = treeOf([one, regenerated, deeper], 4, undefined);
  const why = tree.nodes.find((n) => n.message.id === "300")!;
  assert.equal(why.parentId, "101", "under the regenerated answer");
  assert.equal(tree.head, "301");
  assert.equal(tree.lastOf.get(4), "301");
});

test("a Branch of a first message that could not fork sits beside it at the root", () => {
  const imported: Member = { id: 1, running: false, entries: [user(1, 1, "Hello"), said(2, 1, "Hi.")] };
  const branch: Member = { id: 2, running: false, entries: [start(10, 2), user(11, 2, "Hello there"), said(12, 2, "Hi there.")] };
  const tree = treeOf([imported, branch], 2, undefined);
  assert.deepEqual(siblingsOf(tree, "1"), ["1", "11"]);
});
