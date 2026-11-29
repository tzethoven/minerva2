/**
 * docs/issues/0013: Compaction and the Context figure.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import type { TranscriptContext } from "@earendil-works/pi-ai";

import { contextFigure } from "../src/compaction.ts";
import { fencedEnvironmentFor } from "../src/fence.ts";
import { Minerva } from "../src/minerva.ts";
import { localSpaceFiles } from "../src/space-files.ts";
import { spaceIn } from "../src/spaces.ts";
import { memoryStoreFor } from "../src/store.ts";
import { scriptedModels } from "./support/faux.ts";
import { spacesRoot } from "./support/run.ts";
import { server, type Frame } from "./support/server.ts";

/**
 * A request's size counted independently of the figure: every message as the provider is sent
 * it (the system prompt, the tools it declares, the transcript), a token per four characters,
 * as the faux provider charges. The figure comes from the usage the provider reported instead.
 */
function sentTokens(request: TranscriptContext): number {
  const text = (content: unknown) =>
    typeof content === "string"
      ? content
      : (content as { type: string; text?: string; thinking?: string; name?: string; arguments?: unknown }[])
          .map((b) => (b.type === "text" ? b.text : b.type === "thinking" ? b.thinking : b.type === "toolCall" ? `${b.name}:${JSON.stringify(b.arguments)}` : ""))
          .join("\n");
  const parts = request.messages.map((m: any) => {
    if (m.role === "system") {
      const prompt = [text(m.content ?? ""), ...Object.values(m.sections ?? {}).filter((v) => v !== null)].filter((p) => (p as string).length > 0).join("\n\n");
      return [prompt, ...(m.toolsAdded ?? []).map((t: unknown) => `tool+:${JSON.stringify(t)}`)].filter((p) => p.length > 0).join("\n");
    }
    if (m.role === "toolResult") return [m.toolName, text(m.content)].join("\n");
    return text(m.content);
  });
  const chars = request.messages.reduce((n, m, i) => n + m.role.length + 1 + parts[i]!.length, 0) + (parts.length - 1) * 2;
  return Math.ceil(chars / 4);
}

test("a long Conversation compacts by itself and keeps answering, and the figure is what the provider was sent", async () => {
  const root = spacesRoot("sport");
  let last: TranscriptContext | undefined;
  const answer = "Noted. ".repeat(20);
  const scripted = scriptedModels(Array.from({ length: 14 }, () => ({ text: answer })), undefined, "t", {
    contextWindow: 6000,
    onRequest: (request) => (last = request),
  });
  const minerva = new Minerva({
    models: scripted.models,
    model: scripted.model,
    storeFor: memoryStoreFor(),
    environmentFor: fencedEnvironmentFor(root),
    filesFor: localSpaceFiles,
    settings: { compaction: { reserveTokens: 1000, keepRecentTokens: 600, backgroundTokens: 1500 } },
  });
  try {
    const space = spaceIn(root, "sport");
    const conversation = await minerva.create(space, context);
    const figures: number[] = [];
    for (let i = 0; i < 14; i++) {
      const settled = await (await conversation.submit({ type: "input", content: `Day ${i}: ${"squats and lunges ".repeat(90)}`, requestId: `m${i}` }, context)).wait(context);
      assert.equal(settled.status, "done", `message ${i} answered`);
      const figure = contextFigure(await conversation.context(context), minerva.contextWindow(), minerva.compactionPolicy());
      figures.push(figure?.tokens ?? 0);
      if (figure) {
        const sent = sentTokens(last!) + Math.ceil(answer.length / 4);
        assert.ok(Math.abs(figure.tokens - sent) / sent < 0.05, `figure ${figure.tokens} vs sent ${sent}`);
      }
    }
    await conversation.waitForIdle(context);
    const entries = await minerva.entries(conversation, context);
    const compactions = entries.filter((e) => e.kind === "pi.compaction");
    assert.ok(compactions.length >= 1, "compacted without being asked");
    assert.ok(Math.max(...figures) < 6000 - 1000, `never reached the blocking threshold: ${figures}`);
    assert.ok(figures.at(-1)! < Math.max(...figures), "the figure fell after a Compaction");
    assert.equal(entries.filter((e) => e.kind === "pi.assistant").length, 14, "every message was answered");
  } finally {
    await minerva.close(context);
  }
});

test("no answer yet is no figure, not zero", async () => {
  const view = { head: undefined, entries: [], contributions: [], messages: [] } as never;
  assert.equal(contextFigure(view, 128000), undefined);
});

test("the owner's Compact summarises over the socket, and a short Conversation says there's nothing to compact", async () => {
  const steps = Array.from({ length: 4 }, (_, i) => ({ text: `Answer ${i}. ${"More detail. ".repeat(2500)}` }));
  const s = await server(steps);
  const phone = s.socket2();
  await phone.until((f) => f.type === "ready", "ready");
  const figure = await phone.until((f) => f.type === "context", "the first figure");
  assert.equal(figure.figure, null, "no answer yet");

  phone.send({ type: "input", text: "Short", requestId: "a" });
  await phone.until((f: Frame) => f.type === "context" && f.figure, "a figure after the answer");
  phone.send({ type: "compact", requestId: "c1" });
  const nothing = await phone.until((f) => f.type === "notice" || f.type === "error", "the answer to compact");
  assert.equal(nothing.type, "notice");
  assert.match(nothing.message, /not enough of this Conversation to compact/);

  for (const [i, text] of ["Longer one", "And another", "And more"].entries()) {
    phone.send({ type: "input", text, requestId: `b${i}` });
    await phone.until((f: Frame) => f.type === "view" && !f.live.run && f.entries.filter((e: any) => e.kind === "pi.assistant").length === i + 2, "the answer");
  }
  phone.send({ type: "compact", requestId: "c2" });
  await phone.until((f) => f.type === "accepted" && f.requestId === "c2", "compact accepted");
  const compacted = await phone.until((f: Frame) => f.type === "view" && f.entries.some((e: any) => e.kind === "pi.compaction"), "the summary");
  const summary = compacted.entries.find((e: any) => e.kind === "pi.compaction");
  assert.match(JSON.stringify(summary.model), /A scripted summary/);
  const after = await phone.until((f: Frame) => f.type === "context", "the figure after");
  assert.equal(after.figure, null, "no figure until the next answer");
  phone.close();
});
