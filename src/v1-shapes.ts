/**
 * What v1's Shell expects to be told, built from what Pi Durable has.
 *
 * v1's `static/` is copied unchanged (docs/issues/0002), so its wire shapes are a
 * contract here rather than a choice: a history entry is a pi session entry
 * (`{ type: "message", id, timestamp, message }`), a Conversation row is a pi
 * `SessionInfo`, and a Conversation's id travels in the field v1 calls
 * `sessionFile`. The translation lives in one file so that when the frontend
 * changes, this is what goes.
 */

import type { EntryRecord } from "@earendil-works/pi-durable";

import { QUESTION_TOOL_NAME, questionDetails } from "./questions.ts";

/** One entry of a v1 history snapshot. */
export type V1Entry =
  | { type: "message"; id: string; timestamp?: number; message: unknown }
  | { type: "compaction"; id: string };

/**
 * Pi Durable entries as v1 session entries.
 *
 * Only what v1 draws: the owner's messages, Minerva's, tool results, and a
 * compaction marker. System entries — the prompt's sections — are Model input,
 * not transcript, and nothing else is drawable by v1 (v1 docs/adr/0029).
 */
export function toV1Entries(entries: readonly EntryRecord[]): V1Entry[] {
  const out: V1Entry[] = [];
  // A Question's result is drawn from its `details`, and a stopped Question has
  // none (`questionDetails`), which needs the arguments it was asked with.
  const args = new Map<string, unknown>();
  for (const entry of entries) {
    const id = String(entry.id);
    if (entry.kind === "pi.compaction") {
      out.push({ type: "compaction", id });
      continue;
    }
    if (entry.kind !== "pi.user" && entry.kind !== "pi.assistant" && entry.kind !== "pi.tool-result") continue;
    for (const message of entry.model ?? []) {
      if (message.role === "system") continue;
      if (message.role === "assistant") {
        for (const block of message.content) if (block.type === "toolCall") args.set(block.id, block.arguments);
      }
      const drawn =
        message.role === "toolResult" && message.toolName === QUESTION_TOOL_NAME
          ? { ...message, details: questionDetails(message.toolCallId, args.get(message.toolCallId), message) }
          : message;
      out.push({ type: "message", id, timestamp: (message as { timestamp?: number }).timestamp, message: drawn });
    }
  }
  return out;
}

/** The fields of a pi `SessionInfo` that v1's sidebar reads. */
export interface V1ConversationRow {
  /** The Conversation's id. v1 calls it a session file; nothing in the Shell reads it as a path. */
  path: string;
  name?: string;
  firstMessage: string;
  created?: string;
  modified?: string;
  messageCount: number;
}

export function textOf(message: unknown): string {
  const content = (message as { content?: unknown }).content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.flatMap((c: { type?: string; text?: string }) => (c.type === "text" && c.text ? [c.text] : [])).join("");
}
