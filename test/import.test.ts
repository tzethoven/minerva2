/**
 * docs/issues/0005: import v1's Conversations.
 *
 * The v1 session below is written by hand in pi's documented session format
 * (pi-coding-agent `docs/session-format.md`), shaped like what v1 actually leaves
 * behind: a system message, a Question answered on its card, a Revert — so an
 * abandoned branch sits in the file beside the current one — a Title, a
 * Compaction, and a Turn after it. Imported into a real Harness on the in-memory
 * Store, then read back the two ways that matter: as the Shell draws it, and as
 * the Model will be given it.
 */

import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { fauxAssistantMessage, fauxText } from "@earendil-works/pi-ai";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

import { ConversationInfo } from "../src/docs.ts";
import { fencedEnvironmentFor } from "../src/fence.ts";
import { importSpace, readV1Session } from "../src/importer.ts";
import { Minerva } from "../src/minerva.ts";
import { localSpaceFiles } from "../src/space-files.ts";
import { spaceIn } from "../src/spaces.ts";
import { memoryStoreFor } from "../src/store.ts";
import { toV1Entries } from "../src/v1-shapes.ts";
import { scriptedModels } from "./support/faux.ts";
import { spacesRoot } from "./support/run.ts";

const root = spacesRoot("sport");
after(() => rmSync(root, { recursive: true, force: true }));
const sessions = join(root, "sport", ".sessions");
mkdirSync(sessions);

let clock = Date.parse("2026-11-02T08:00:00Z");
const at = () => ({ iso: new Date(clock).toISOString(), ms: (clock += 1000) });
const line = (value: object) => JSON.stringify(value);
function message(id: string, parentId: string | null, body: Record<string, unknown>) {
  const t = at();
  return line({ type: "message", id, parentId, timestamp: t.iso, message: { ...body, timestamp: t.ms } });
}
const assistant = (text: string) => ({
  role: "assistant",
  content: [{ type: "text", text }],
  api: "bedrock-converse-stream",
  provider: "amazon-bedrock",
  model: "eu.anthropic.claude-opus-5-5",
  usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  stopReason: "stop",
});

const WEEK = [
  line({ type: "session", version: 3, id: "0b1c-weekly", timestamp: at().iso, cwd: "/spaces/sport" }),
  message("s0", null, { role: "system", content: "", sections: { preamble: "v1's prompt" }, toolsAdded: [] }),
  message("u1", "s0", { role: "user", content: "Plan my week." }),
  message("a1", "u1", {
    ...assistant(""),
    content: [{ type: "toolCall", id: "call-q1", name: "ask_user_question", arguments: { question: "Which day is legs?", options: [{ label: "Monday" }] } }],
    stopReason: "toolUse",
  }),
  message("t1", "a1", {
    role: "toolResult",
    toolCallId: "call-q1",
    toolName: "ask_user_question",
    content: [{ type: "text", text: "The owner chose: 1. Monday" }],
    details: { status: "answered", question: "Which day is legs?", options: [{ label: "Monday", value: "Monday" }], answer: { type: "option", label: "Monday", value: "Monday", index: 1 } },
    isError: false,
  }),
  message("a2", "t1", assistant("Legs on Monday.")),
  // The branch a Revert abandoned: still in the file, no longer the Conversation.
  message("u2", "a2", { role: "user", content: "Make it Tuesday." }),
  message("a3", "u2", assistant("Legs on Tuesday.")),
  // The Revert: the same point, said differently.
  message("u3", "a2", { role: "user", content: "Make it Thursday." }),
  message("a4", "u3", assistant("Legs on Thursday.")),
  line({ type: "session_info", id: "n1", parentId: "a4", timestamp: at().iso, name: "Weekly plan" }),
  line({ type: "compaction", id: "c1", parentId: "n1", timestamp: at().iso, summary: "The owner planned legs, first Monday, then Thursday.", firstKeptEntryId: "u3", tokensBefore: 9000 }),
  message("u4", "c1", { role: "user", content: "And Friday?" }),
  message("a5", "u4", assistant("Friday is rest.")),
].join("\n") + "\n";

writeFileSync(join(sessions, "2026-11-02T08-00-00_0b1c-weekly.jsonl"), WEEK);
writeFileSync(join(sessions, "2026-11-03T08-00-00_empty.jsonl"), line({ type: "session", version: 3, id: "empty", timestamp: at().iso, cwd: "/spaces/sport" }) + "\n");
writeFileSync(join(sessions, "2026-11-04T08-00-00_broken.jsonl"), line({ type: "session", version: 3, id: "broken" }) + "\n{not json\n");

const sport = spaceIn(root, "sport");
const MODEL = { provider: "faux", modelId: "faux-1" };

function minervaWith(scripted = scriptedModels([]), storeFor = memoryStoreFor()) {
  return new Minerva({ models: scripted.models, model: scripted.model, storeFor, environmentFor: fencedEnvironmentFor(root), filesFor: localSpaceFiles });
}

test("v1's current branch reads as the Conversation, and its Title with it", () => {
  const session = readV1Session(WEEK);
  assert.ok(typeof session !== "string", String(session));
  assert.deepEqual(session.branch.map((e) => e.id), ["s0", "u1", "a1", "t1", "a2", "u3", "a4", "n1", "c1", "u4", "a5"]);
  assert.equal(session.title, "Weekly plan");
});

test("an imported Conversation is listed with its Title and drawn as v1 drew it, without the abandoned branch", async () => {
  const minerva = minervaWith();
  try {
    const outcomes = await importSpace(await minerva.harness(sport, context), sport, MODEL, context);
    const byFile = Object.fromEntries(outcomes.map((o) => [o.file.split("/").at(-1)!.split("_")[1], o]));
    assert.equal(byFile["0b1c-weekly.jsonl"]!.status, "imported");
    assert.equal(byFile["empty.jsonl"]!.status, "skipped");
    assert.equal(byFile["broken.jsonl"]!.status, "skipped");
    assert.match((byFile["broken.jsonl"] as { reason: string }).reason, /not JSON/);

    const [row] = await minerva.list(sport, context);
    assert.equal(row!.name, "Weekly plan");
    assert.equal(row!.firstMessage, "Plan my week.");

    const conversation = (await minerva.open(sport, Number(row!.path), context))!;
    const drawn = toV1Entries(await minerva.entries(conversation, context)).map((e) =>
      e.type === "compaction" ? "compaction" : `${(e.message as any).role}:${JSON.stringify((e.message as any).content).slice(0, 40)}`,
    );
    assert.equal(drawn.length, 9);
    assert.equal(drawn.filter((d) => d.startsWith("user")).length, 3);
    assert.ok(drawn.some((d) => d.includes("Make it Thursday")));
    assert.ok(!drawn.some((d) => d.includes("Tuesday")), "the abandoned branch did not cross");
    assert.equal(drawn[6], "compaction", "the Compaction sits where v1 had it");

    const question = toV1Entries(await minerva.entries(conversation, context)).find((e) => e.type === "message" && (e.message as any).role === "toolResult");
    assert.equal((question as any).message.details.status, "answered", "the answered Question redraws as its card");
  } finally {
    await minerva.close(context);
  }
});

test("the Model is given the Context v1 had: the summary, then what v1 kept", async () => {
  const scripted = scriptedModels([]);
  let sent: { role: string; text: string }[] = [];
  scripted.faux.setResponses([
    (ctx) => {
      sent = ctx.messages
        .filter((m) => (m.role as string) !== "system")
        .map((m) => ({ role: m.role, text: JSON.stringify(m.content) }));
      return fauxAssistantMessage(fauxText("Saturday is a long run."));
    },
  ]);
  const minerva = minervaWith(scripted);
  try {
    await importSpace(await minerva.harness(sport, context), sport, MODEL, context);
    const [row] = await minerva.list(sport, context);
    const conversation = (await minerva.open(sport, Number(row!.path), context))!;
    await conversation.configure({ model: scripted.model }, context);
    const submission = await conversation.submit({ type: "input", content: "And Saturday?", requestId: "after-import" }, context);
    const settled = await submission.wait(context);
    assert.equal(settled.status, "done", JSON.stringify(settled));

    assert.match(sent[0]!.text, /planned legs, first Monday, then Thursday/, "the summary comes first");
    assert.deepEqual(
      sent.slice(1).map((m) => m.role),
      ["user", "assistant", "user", "assistant", "user"],
      "then what v1 kept, from Make it Thursday, and the new message",
    );
    assert.match(sent[1]!.text, /Make it Thursday/);
    assert.ok(!sent.some((m) => m.text.includes("Plan my week")), "what the summary replaced is not sent");
  } finally {
    await minerva.close(context);
  }
});

test("v1's files are untouched, and a second run imports nothing", async () => {
  const before = readFileSync(join(sessions, "2026-11-02T08-00-00_0b1c-weekly.jsonl"));
  const store = memoryStoreFor();
  const first = minervaWith(scriptedModels([]), store);
  try {
    await importSpace(await first.harness(sport, context), sport, MODEL, context);
    const again = await importSpace(await first.harness(sport, context), sport, MODEL, context);
    assert.deepEqual(
      again.filter((o) => o.status !== "skipped").map((o) => o.status),
      ["already"],
    );
    assert.equal((await first.list(sport, context)).length, 1, "not imported twice");
  } finally {
    await first.close(context);
  }
  assert.deepEqual(readFileSync(join(sessions, "2026-11-02T08-00-00_0b1c-weekly.jsonl")), before);
});

test("an import cut off halfway is finished by the next run, without writing anything twice", async () => {
  const store = memoryStoreFor();
  const minerva = minervaWith(scriptedModels([]), store);
  try {
    const harness = await minerva.harness(sport, context);
    await importSpace(harness, sport, MODEL, context);
    const [row] = await minerva.list(sport, context);
    const conversation = (await minerva.open(sport, Number(row!.path), context))!;
    const count = (await minerva.entries(conversation, context)).length;

    // As if the process died before the last commit: the receipt is there, the
    // "imported" mark is not.
    await harness.commit(async (tx) => {
      (await tx.doc(ConversationInfo, conversation.id)).imported = false;
    }, context);
    const resumed = await importSpace(harness, sport, MODEL, context);
    assert.equal(resumed.find((o) => o.status !== "skipped")!.status, "imported");
    assert.equal((await minerva.entries(conversation, context)).length, count, "every entry found again by its request id");
    assert.equal((await minerva.list(sport, context)).length, 1);
  } finally {
    await minerva.close(context);
  }
});
