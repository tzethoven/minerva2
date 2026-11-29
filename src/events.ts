/**
 * A Conversation's view, as the event stream v1's Shell draws (docs/issues/0002).
 *
 * v1 forwarded pi's coding-agent events. Pi Durable has none of those: it has a
 * watch of committed state — the entries, and `pi.live` with the answer being
 * generated and the tools running. So each new view is compared with the last one
 * and the difference is said in v1's words.
 *
 * The first view a socket gets is compared with *nothing*, and that is what
 * closes the gap v1's README admits to: a device that attaches mid-answer is told
 * `agent_start` and the half-written message straight away, because the partial
 * answer is committed state rather than a stream it missed.
 *
 * v1's renderer draws a block from the accumulated message, not from deltas
 * (v1 docs/adr/0017), so every `message_update` carries the whole partial and an
 * empty delta. A repeated frame repaints the same text.
 */

import type { ConversationView, EntryRecord } from "@earendil-works/pi-durable";

import { pendingQuestion, QUESTION_TOOL_NAME, questionDetails } from "./questions.ts";

type Block = { type: string; text?: string; thinking?: string; id?: string; name?: string; arguments?: unknown };
type Message = { role: string; content?: Block[] | string; stopReason?: string };
type Slot = { callId: string; name: string; status: string; output?: string };
type Live = {
  run?: { taskId: unknown };
  generation?: { attempt: number; message?: Message };
  tools?: Slot[];
  runFailure?: { taskId: unknown; reason: string; detail?: string };
};

export type ShellFrame =
  | { type: "event"; event: Record<string, unknown> }
  | { type: "error"; message: string }
  | { type: "question"; question: ReturnType<typeof pendingQuestion> };

export class EventTranslator {
  #running = false;
  #painted = new Map<number, string>();
  #attempt: number | undefined;
  #seen = new Set<number>();
  #toolsStarted = new Set<string>();
  #toolOutput = new Map<string, string>();
  #failure: unknown;
  #asked = new Set<string>();

  /**
   * @param known entries the client already has (its history snapshot), which
   * must not be announced again as if they had just arrived.
   */
  constructor(known: readonly EntryRecord[] = []) {
    for (const entry of known) this.#seen.add(entry.id);
  }

  next(view: ConversationView): ShellFrame[] {
    const frames: ShellFrame[] = [];
    const event = (e: Record<string, unknown>) => frames.push({ type: "event", event: e });
    const live = (view.docs["pi.live"] ?? {}) as Live;

    if (live.run && !this.#running) {
      this.#running = true;
      event({ type: "agent_start" });
    }

    // The answer being generated. A new attempt — a retry, or the run carrying on
    // after a restart — is a new message.
    const generation = live.generation;
    if (generation && generation.attempt !== this.#attempt) {
      this.#attempt = generation.attempt;
      this.#painted = new Map();
    }
    const paint = (message: Message) => {
      if (!Array.isArray(message.content)) return;
      message.content.forEach((block, contentIndex) => {
        const text = block.type === "thinking" ? block.thinking : block.type === "text" ? block.text : undefined;
        if (text === undefined || text === "" || this.#painted.get(contentIndex) === text) return;
        this.#painted.set(contentIndex, text);
        const type = block.type === "thinking" ? "thinking_delta" : "text_delta";
        event({ type: "message_update", message, assistantMessageEvent: { type, contentIndex, delta: "", partial: message } });
      });
    };
    if (generation?.message) paint(generation.message);

    // Tools as they start and as their output grows. Their arguments are in the
    // assistant entry that asked for them, committed before any of them runs.
    for (const slot of live.tools ?? []) {
      // A Question is a card, not a tool card (v1's renderer ignores its start
      // and update). It is announced when its call parks — which is also how a
      // device that attaches later, or after a restart, is shown it: the parked
      // call is committed state, so the first view has it.
      if (slot.name === QUESTION_TOOL_NAME) {
        if (slot.status === "sleeping" && !this.#asked.has(slot.callId)) {
          this.#asked.add(slot.callId);
          frames.push({ type: "question", question: pendingQuestion(slot.callId, argumentsOf(view.entries, slot.callId)) });
        }
        continue;
      }
      if ((slot.status === "running" || slot.status === "done") && !this.#toolsStarted.has(slot.callId)) {
        this.#toolsStarted.add(slot.callId);
        event({ type: "tool_execution_start", toolCallId: slot.callId, toolName: slot.name, args: argumentsOf(view.entries, slot.callId) });
      }
      if (slot.output !== undefined && this.#toolOutput.get(slot.callId) !== slot.output) {
        this.#toolOutput.set(slot.callId, slot.output);
        event({
          type: "tool_execution_update",
          toolCallId: slot.callId,
          toolName: slot.name,
          partialResult: { content: [{ type: "text", text: slot.output }] },
        });
      }
    }

    // Entries that are new since the last view: a finished message ends its
    // blocks, a tool result ends its card.
    for (const entry of view.entries) {
      if (this.#seen.has(entry.id)) continue;
      this.#seen.add(entry.id);
      for (const message of (entry.model ?? []) as unknown as (Message & Record<string, unknown>)[]) {
        if (entry.kind === "pi.assistant" && message.role === "assistant") {
          // Painted in full before it ends. v1's renderer draws only what an
          // update carried, and a partial is committed at most every 100 ms, so
          // without this an answer that arrived whole — or its last few words —
          // would never reach the screen (found by test/shell-against-v2.test.js).
          paint(message);
          event({ type: "message_end", message });
          this.#painted = new Map();
        }
        if (entry.kind === "pi.tool-result" && message.role === "toolResult") {
          const isQuestion = message.toolName === QUESTION_TOOL_NAME;
          const details = isQuestion
            ? questionDetails(message.toolCallId as string, argumentsOf(view.entries, message.toolCallId as string), message as { details?: unknown })
            : message.details;
          event({
            type: "tool_execution_end",
            toolCallId: message.toolCallId,
            toolName: message.toolName,
            result: { content: message.content, details },
            isError: Boolean(message.isError),
          });
        }
      }
    }

    // A run that ended without an answer says why, once. v1 surfaced a provider
    // failure from the message; a missing Model or a crash loop has no message.
    if (live.runFailure && live.runFailure.taskId !== this.#failure) {
      this.#failure = live.runFailure.taskId;
      if (this.#running || frames.length > 0) {
        frames.push({
          type: "error",
          message: `The Turn ended without an answer: ${live.runFailure.reason}${live.runFailure.detail ? ` (${live.runFailure.detail})` : ""}`,
        });
      }
    }

    if (!live.run && this.#running) {
      this.#running = false;
      this.#attempt = undefined;
      this.#painted = new Map();
      event({ type: "turn_end" });
      event({ type: "agent_settled" });
    }
    return frames;
  }
}

function argumentsOf(entries: readonly EntryRecord[], callId: string): unknown {
  for (let i = entries.length - 1; i >= 0; i--) {
    for (const message of (entries[i]!.model ?? []) as unknown as Message[]) {
      if (message.role !== "assistant" || !Array.isArray(message.content)) continue;
      const call = message.content.find((b) => b.type === "toolCall" && b.id === callId);
      if (call) return call.arguments;
    }
  }
  return undefined;
}

