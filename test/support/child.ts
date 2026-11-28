/**
 * A test composition root for Minerva, run as a child process the tests kill.
 *
 * Production wiring with two things swapped: the Model is scripted
 * (`test/support/faux.ts`), and `write` is slowed down *after* it writes, so a
 * test can kill the process between a file landing and its tool result being
 * committed. Nothing in `src/` knows it is under test.
 *
 * Reads its whole brief from the environment:
 *   SPACES_ROOT, SPACE, MESSAGE, REQUEST_ID
 *   STEPS            JSON Step[] for this process's Model
 *   TPS              tokens per second the Model streams at (optional)
 *   WRITE_DELAY_MS   how long `write` holds its call open after writing (optional)
 *   WRITE_LOG        a file each `write` execution appends a line to (optional)
 *
 * Prints one JSON object per line on stdout:
 *   {"event":"streaming"}       some of the answer text is committed
 *   {"event":"tool", "name"}    a tool call is running
 *   {"event":"settled", ...}    the Turn settled, with the transcript
 */

import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { defineExtension, wrapTool } from "@earendil-works/pi-durable";
import { createWriteTool } from "@earendil-works/pi-durable/tools";
import { appendFileSync } from "node:fs";

import { fencedEnvironmentFor } from "../../src/fence.ts";
import { Minerva } from "../../src/minerva.ts";
import { localSpaceFiles } from "../../src/space-files.ts";
import { spaceIn } from "../../src/spaces.ts";
import { sqliteStoreFor } from "../../src/store.ts";
import { scriptedModels, type Step } from "./faux.ts";

const env = process.env;
const emit = (value: object) => process.stdout.write(JSON.stringify(value) + "\n");

const { models, model } = scriptedModels(JSON.parse(env.STEPS ?? "[]") as Step[], Number(env.TPS) || undefined);
const space = spaceIn(env.SPACES_ROOT!, env.SPACE!);

const delay = Number(env.WRITE_DELAY_MS) || 0;
const SlowWrite = defineExtension({
  name: "test.slow-write",
  wraps: [
    wrapTool(createWriteTool(), (write) => ({
      ...write,
      execute: async (args, api, ctx) => {
        const result = await write.execute(args, api, ctx);
        if (env.WRITE_LOG) appendFileSync(env.WRITE_LOG, "write\n");
        await new Promise((r) => setTimeout(r, delay));
        return result;
      },
    })),
  ],
});

const minerva = new Minerva({
  models,
  model,
  storeFor: sqliteStoreFor,
  environmentFor: fencedEnvironmentFor(env.SPACES_ROOT!),
  filesFor: localSpaceFiles,
  extensions: [SlowWrite],
  onReport: (_space, report) => emit({ event: "report", kind: report.kind }),
});

const conversation = await minerva.conversation(space, context);
const watch = await conversation.watch(context);
let streaming = false;
const tools = new Set<string>();
watch.start(async (call) => {
  if (call.kind !== "value") return;
  const live = call.value.docs["pi.live"] as
    | { generation?: { message?: { content?: { type: string; text?: string }[] } }; tools?: { callId: string; name: string; status: string }[] }
    | undefined;
  // Committed text, not merely a started message: what a kill would leave behind.
  const streamed = live?.generation?.message?.content?.some((c) => c.type === "text" && c.text);
  if (!streaming && streamed) {
    streaming = true;
    emit({ event: "streaming" });
  }
  for (const slot of live?.tools ?? []) {
    if (slot.status === "running" && !tools.has(slot.callId)) {
      tools.add(slot.callId);
      emit({ event: "tool", name: slot.name });
    }
  }
});

const sent = await minerva.send(space, env.MESSAGE!, env.REQUEST_ID!, context);
const page = await conversation.entries({ order: "ascending" }, 500, undefined, context);
emit({
  event: "settled",
  submissionId: sent.submissionId,
  status: sent.settled.status,
  answer: sent.answer,
  maxRssKb: process.resourceUsage().maxRSS,
  entries: page.items.map((e) => ({
    kind: e.kind,
    model: e.model?.map((m) => ({
      role: m.role,
      stopReason: m.role === "assistant" ? m.stopReason : undefined,
      isError: m.role === "toolResult" ? m.isError : undefined,
      text: (Array.isArray(m.content) ? m.content : [{ type: "text", text: m.content }])
        .flatMap((c: { type: string; text?: string }) => (c.type === "text" && c.text ? [c.text] : []))
        .join(""),
    })),
  })),
});
await watch.stop();
await minerva.close(context);
