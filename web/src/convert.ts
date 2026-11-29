/**
 * Pi Durable's entries, as assistant-ui's messages. The only translation there is,
 * and it runs in the browser: the server sends entries and `pi.live` as they are.
 *
 * - A `pi.user` entry is one user message, id = the entry's id.
 * - A Turn's `pi.assistant` entries are one assistant message, id = the first one's;
 *   its `pi.tool-result` entries become the results of its tool calls.
 * - A family (a Conversation and its forks) is one tree: a fork inherits its
 *   parent's entries *with their ids*, so merging the members by id gives
 *   assistant-ui's branches for free.
 * - `pi.live.generation.message` is the answer being written; it is drawn as the
 *   end of the current Turn.
 */

import type { ThreadMessageLike } from "@assistant-ui/react";

export type Block =
  | { type: "text"; text: string }
  | { type: "thinking"; thinking: string }
  | { type: "image"; data: string; mimeType: string }
  | { type: "toolCall"; id: string; name: string; arguments: unknown };
export type Message = {
  role: "user" | "assistant" | "toolResult";
  content: string | Block[];
  toolCallId?: string;
  toolName?: string;
  details?: unknown;
  isError?: boolean;
  timestamp?: number;
  stopReason?: string;
  errorMessage?: string;
};
export type Entry = { id: number; conversationId: number; kind: string; model?: Message[]; data?: unknown };
export type Live = {
  run?: unknown;
  generation?: { attempt: number; message?: Message };
  tools?: { callId: string; name: string; status: string; output?: string; taskId?: number }[];
  runFailure?: { reason: string; detail?: string };
  /** Compactions running now (docs/issues/0013), and the newest that failed since one worked. */
  compactions?: { trigger: "manual" | "threshold" | "overflow"; blocking: boolean; retry?: { at: number; error: string } }[];
  compactionFailure?: { trigger: string; error: string };
};
/** The text blocks of a message's content, joined. */
function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.flatMap((b: { type?: string; text?: string }) => (b.type === "text" && b.text ? [b.text] : [])).join("\n");
}

export type Member = { id: number; parent?: { conversationId: number; at: number }; entries: Entry[]; running: boolean };

export type Node = { message: ThreadMessageLike & { id: string }; parentId: string | null };

const ATTACHED = "\n\n[Attached, saved in the Space]\n";

/** A user message's text without the Attachment list the server appended, and the list. */
export function splitAttached(text: string): { text: string; attachments: string[] } {
  const at = text.indexOf(ATTACHED);
  if (at < 0) return { text, attachments: [] };
  const attachments = text
    .slice(at + ATTACHED.length)
    .split("\n")
    .map((line) => line.match(/^- (\S+)/)?.[1])
    .filter((p): p is string => Boolean(p));
  return { text: text.slice(0, at), attachments };
}

type Part = Exclude<ThreadMessageLike["content"], string>[number];

function userMessage(entry: Entry, message: Message): Node["message"] {
  const blocks = typeof message.content === "string" ? [{ type: "text", text: message.content } as Block] : message.content;
  const content: Part[] = [];
  let attachments: string[] = [];
  for (const block of blocks) {
    if (block.type === "text") {
      const split = splitAttached(block.text);
      attachments = split.attachments;
      content.push({ type: "text", text: split.text });
    } else if (block.type === "image") content.push({ type: "image", image: `data:${block.mimeType};base64,${block.data}` });
  }
  return {
    id: String(entry.id),
    role: "user",
    content,
    createdAt: message.timestamp ? new Date(message.timestamp) : undefined,
    attachments: attachments.map((path) => ({
      id: path,
      type: /\.(png|jpe?g|gif|webp)$/i.test(path) ? "image" : "document",
      name: path.split("/").pop() ?? path,
      status: { type: "complete" },
      content: [],
    })),
    metadata: { custom: { entries: [entry.id] } },
  };
}

function assistantParts(message: Message, results: Map<string, Message>): Part[] {
  const parts: Part[] = [];
  const blocks = typeof message.content === "string" ? [{ type: "text", text: message.content } as Block] : message.content;
  for (const block of blocks) {
    if (block.type === "text" && block.text) parts.push({ type: "text", text: block.text });
    else if (block.type === "thinking" && block.thinking) parts.push({ type: "reasoning", text: block.thinking });
    else if (block.type === "toolCall") {
      const result = results.get(block.id);
      const text = result && typeof result.content !== "string" ? result.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("") : result?.content;
      parts.push({
        type: "tool-call",
        toolCallId: block.id,
        toolName: block.name,
        args: (block.arguments ?? {}) as never,
        ...(result ? { result: { text, details: result.details }, isError: result.isError } : {}),
      });
    }
  }
  if (message.stopReason === "error" && message.errorMessage) parts.push({ type: "text", text: `⚠️ ${message.errorMessage}` });
  return parts;
}

/** One member's transcript as a chain of nodes, oldest first. */
export function chainOf(entries: Entry[], live?: Live): Node[] {
  const results = new Map<string, Message>();
  for (const entry of entries) {
    if (entry.kind !== "pi.tool-result") continue;
    for (const m of entry.model ?? []) if (m.toolCallId) results.set(m.toolCallId, m);
  }
  const nodes: Node[] = [];
  let turn: Node | undefined;
  const parent = () => nodes.at(-1)?.message.id ?? null;
  for (const entry of entries) {
    const message = entry.model?.[0];
    if (entry.kind === "pi.user" && message) {
      turn = undefined;
      nodes.push({ message: userMessage(entry, message), parentId: parent() });
    } else if (entry.kind === "pi.assistant" && message) {
      const parts = assistantParts(message, results);
      if (!turn) {
        turn = {
          message: { id: String(entry.id), role: "assistant", content: parts, status: { type: "complete", reason: "stop" }, metadata: { custom: { entries: [entry.id] } } },
          parentId: parent(),
        };
        nodes.push(turn);
      } else {
        const entries = [...((turn.message.metadata?.custom?.entries as number[]) ?? []), entry.id];
        turn.message = { ...turn.message, content: [...(turn.message.content as Part[]), ...parts], metadata: { custom: { entries } } };
      }
    } else if (entry.kind === "pi.compaction") {
      turn = undefined;
      // The divider, with the summary the Model now sees in place of what is above it.
      const raw = textOf(message?.content);
      const summary = raw.replace(/^[\s\S]*?<summary>\n?/, "").replace(/\n?<\/summary>\s*$/, "").trim();
      nodes.push({
        message: {
          id: String(entry.id),
          role: "system",
          content: [{ type: "text", text: "Earlier messages were summarised for the Model." }],
          metadata: { custom: { summary } },
        },
        parentId: parent(),
      });
    }
  }

  if (live?.run) {
    const partial = live.generation?.message ? assistantParts(live.generation.message, results) : [];
    const running = (live.tools ?? []).filter((t) => t.status !== "done");
    // Running tool calls the committed entries already hold show as running; nothing to add.
    void running;
    if (turn) {
      turn.message = { ...turn.message, content: [...(turn.message.content as Part[]), ...partial], status: { type: "running" } };
    } else if (partial.length) {
      nodes.push({ message: { id: "live", role: "assistant", content: partial, status: { type: "running" } }, parentId: parent() });
    }
  }
  if (live?.runFailure && !live.run) {
    nodes.push({
      message: { id: "failure", role: "assistant", content: [{ type: "text", text: `⚠️ The Turn failed: ${live.runFailure.detail ?? live.runFailure.reason}` }], status: { type: "incomplete", reason: "error" } },
      parentId: parent(),
    });
  }
  return nodes;
}

/** What makes two of the owner's messages the same message: their text, pictures and Attachments. */
const sameMessage = (a: Node["message"], b: Node["message"]) =>
  a.role === "user" && b.role === "user" && JSON.stringify([a.content, a.attachments]) === JSON.stringify([b.content, b.attachments]);

/**
 * A family as one tree: every member's chain, merged by id. `head` is the active member's
 * last message. Parents come before children, as assistant-ui requires, because each chain
 * is oldest first and an inherited prefix is the same nodes.
 *
 * **A message sent again is the same message.** Regenerate forks before the owner's message
 * and sends it again, as a new entry with a new id. Drawn as it is stored, that would be a
 * second copy of the message with the Branch on it. So a member's message that matches a
 * sibling already drawn takes that sibling's id, and its answer becomes the sibling's second
 * answer. `real` maps a drawn id back to the active member's own entry, which is what an edit
 * or a regenerate has to name.
 */
export function treeOf(members: Member[], active: number, live: Live | undefined) {
  const seen = new Map<string, Node>();
  const ordered: Node[] = [];
  const lastOf = new Map<number, string | null>();
  const real = new Map<string, string>();
  const sorted = [...members].sort((a, b) => (a.id === active ? 1 : b.id === active ? -1 : a.id - b.id));
  for (const member of sorted) {
    const alias = new Map<string, string>();
    const drawn = (id: string | null) => (id === null ? null : (alias.get(id) ?? id));
    const chain = chainOf(member.entries, member.id === active ? live : undefined);
    for (const original of chain) {
      const node = { message: original.message, parentId: drawn(original.parentId) };
      const existing = seen.get(node.message.id);
      if (existing) {
        if (member.id === active) existing.message = node.message;
        continue;
      }
      const twin = ordered.find((o) => o.parentId === node.parentId && o.message.id !== node.message.id && sameMessage(o.message, node.message));
      if (twin) {
        alias.set(node.message.id, twin.message.id);
        // So a search hit on the resent copy still finds the message it is drawn as.
        const mine = (node.message.metadata?.custom?.entries as number[]) ?? [];
        const theirs = (twin.message.metadata?.custom?.entries as number[]) ?? [];
        twin.message = { ...twin.message, metadata: { custom: { ...twin.message.metadata?.custom, entries: [...theirs, ...mine] } } };
        if (member.id === active) real.set(twin.message.id, node.message.id);
        continue;
      }
      seen.set(node.message.id, node);
      ordered.push(node);
    }
    lastOf.set(member.id, drawn(chain.at(-1)?.message.id ?? null));
  }
  return { nodes: ordered, head: lastOf.get(active) ?? null, lastOf, real: (id: string) => real.get(id) ?? id };
}

/** The member a visible branch belongs to: the one that ends with its last message. */
export function memberEndingWith(members: Member[], lastOf: Map<number, string | null>, id: string | undefined): number | undefined {
  for (const member of members) if (lastOf.get(member.id) === id) return member.id;
  return undefined;
}

/** The pending Question in `pi.live`, by tool call id. */
export function askedNow(live: Live | undefined): Set<string> {
  return new Set((live?.tools ?? []).filter((t) => t.name === "ask_user_question" && t.status !== "done").map((t) => t.callId));
}
