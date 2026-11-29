/**
 * Importing v1's Conversations (docs/issues/0005).
 *
 * A Switch moves Conversations and nothing else: a Space's files are already
 * shared (docs/adr/0002). v1 keeps a Conversation as a pi session — JSONL, one
 * entry per line, a tree linked by `parentId` — in `<space>/.sessions/`; this reads
 * those files and writes a v2 Conversation per session into the Space's Store.
 *
 * **It only reads v1's files.** Nothing beside them is written, and nothing in them
 * is changed, so switching back to v1 finds its sessions as they were.
 *
 * What crosses, per session:
 *
 *  - **the current branch** — from the root to the last entry written, which is
 *    where v1's leaf was when it last wrote. An abandoned branch (a Revert) is not
 *    part of the Conversation (v1 docs/adr/0011), so it is not imported;
 *  - **the owner's messages, Minerva's, and tool results**, as they were, including
 *    the answered Questions v1 drew cards from;
 *  - **the newest Compaction**, as a `pi.compaction` entry heading the first entry
 *    v1 kept — so the Model's Context after the import is the Context v1 had, not
 *    the whole transcript — while the owner still reads every message;
 *  - **the Title**, from the newest `session_info`.
 *
 * Not crossing: v1's system messages (v2 builds its own prompt), model and
 * thinking-level changes (a v2 Conversation runs on the configured Model),
 * usage records, labels, and extension entries — v1 wrote none of the last two.
 *
 * **Resumable and idempotent.** The Conversation and its receipt are created in one
 * commit; every entry is a write submission whose `requestId` is the v1 session and
 * entry id, so a second run, or a run after a crash halfway through a session,
 * returns the entries already written instead of writing them again. A session is
 * marked imported only after its last entry, and a second run skips it.
 *
 * **One writer.** A Store has no cross-process lock, so the importer must not run
 * while a v2 server has the same Spaces open. `src/import.ts` says so, and the
 * Switch stops the server first.
 */

import type { Context } from "@earendil-works/chord/context";
import { configure, type EntryId, type Harness, type ModelRef } from "@earendil-works/pi-durable";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { ConversationInfo, Imports } from "./docs.ts";
import type { Space } from "./spaces.ts";

/** What happened to one v1 session. */
export type SessionOutcome =
  | { file: string; status: "imported"; conversation: number; entries: number; title?: string }
  | { file: string; status: "already"; conversation: number }
  | { file: string; status: "skipped"; reason: string };

type V1Entry = {
  type: string;
  id?: string;
  parentId?: string | null;
  timestamp?: string;
  message?: { role: string; [key: string]: unknown };
  name?: string;
  summary?: string;
  firstKeptEntryId?: string;
};

/** A v1 session, read: its id, its current branch, its Title. */
export interface V1Session {
  id: string;
  branch: V1Entry[];
  title?: string;
}

/** Read one v1 session file, or say why it cannot be read. */
export function readV1Session(text: string): V1Session | string {
  const lines = text.split("\n").filter((line) => line.trim());
  if (lines.length === 0) return "the file is empty";
  let header: { type?: string; id?: string };
  const entries: V1Entry[] = [];
  try {
    header = JSON.parse(lines[0]!);
    for (const line of lines.slice(1)) entries.push(JSON.parse(line));
  } catch (error) {
    return `a line is not JSON (${error instanceof Error ? error.message : error})`;
  }
  if (header.type !== "session" || typeof header.id !== "string") return "the first line is not a pi session header";

  const byId = new Map<string, V1Entry>();
  for (const entry of entries) if (typeof entry.id === "string") byId.set(entry.id, entry);
  const leaf = entries.filter((e) => typeof e.id === "string").at(-1);
  const branch: V1Entry[] = [];
  const seen = new Set<string>();
  for (let at = leaf; at?.id !== undefined; at = at.parentId ? byId.get(at.parentId) : undefined) {
    if (seen.has(at.id)) return "its entries form a loop";
    seen.add(at.id);
    branch.unshift(at);
  }
  const title = entries.filter((e) => e.type === "session_info" && typeof e.name === "string").at(-1)?.name;
  return { id: header.id, branch, title: title?.trim() || undefined };
}

const ROLE_KIND: Record<string, string> = { user: "pi.user", assistant: "pi.assistant", toolResult: "pi.tool-result" };

const SUMMARY_PREFIX = "The conversation so far was summarized when it no longer fitted. The summary:\n\n";

/**
 * Import every v1 session in one Space.
 *
 * `harness` is the Space's, opened by the caller; `model` is what an imported
 * Conversation runs on from now on.
 */
export async function importSpace(harness: Harness, space: Space, model: ModelRef, context: Context): Promise<SessionOutcome[]> {
  const dir = join(space.dir, ".sessions");
  let files: string[];
  try {
    files = readdirSync(dir).filter((name) => name.endsWith(".jsonl")).sort();
  } catch {
    return [];
  }
  const outcomes: SessionOutcome[] = [];
  for (const name of files) {
    const file = join(dir, name);
    let session: V1Session | string;
    try {
      session = readV1Session(readFileSync(file, "utf8"));
    } catch (error) {
      session = `it could not be read (${error instanceof Error ? error.message : error})`;
    }
    if (typeof session === "string") {
      outcomes.push({ file, status: "skipped", reason: session });
      continue;
    }
    if (!session.branch.some((e) => e.type === "message" && e.message?.role === "user")) {
      outcomes.push({ file, status: "skipped", reason: "it has no message from the owner" });
      continue;
    }
    outcomes.push(await importSession(harness, file, session, model, context));
  }
  return outcomes;
}

async function importSession(harness: Harness, file: string, session: V1Session, model: ModelRef, context: Context): Promise<SessionOutcome> {
  // The Conversation and its receipt, in one commit: found again by a second run.
  const conversationId = await harness.commit(async (tx) => {
    const imports = await tx.doc(Imports);
    const existing = imports.sessions[session.id];
    if (existing !== undefined) return existing;
    const created = await tx.createConversation({ ownership: { kind: "ownerless" } });
    await configure(tx, created.id, { model });
    const info = await tx.doc(ConversationInfo, created.id);
    info.importedFrom = session.id;
    if (session.title) info.title = session.title;
    imports.sessions[session.id] = created.id;
    return created.id as number;
  }, context);

  const info = await harness.snapshot(ConversationInfo, conversationId as never, context);
  if (info?.imported) return { file, status: "already", conversation: conversationId };
  const conversation = await harness.conversation(conversationId as never, context);
  if (!conversation) throw new Error(`Conversation ${conversationId} vanished while importing ${file}`);

  const compaction = session.branch.findLast((e) => e.type === "compaction" && typeof e.summary === "string");
  const written = new Map<string, EntryId>();
  let count = 0;
  for (const entry of session.branch) {
    let draft: { kind: string; model: unknown[]; head?: EntryId; data?: unknown } | undefined;
    if (entry.type === "message" && entry.message && ROLE_KIND[entry.message.role]) {
      draft = { kind: ROLE_KIND[entry.message.role]!, model: [entry.message] };
      if (entry.message.role === "toolResult") draft.data = { diagnostics: [] };
    } else if (entry === compaction) {
      const head = written.get(compaction.firstKeptEntryId ?? "");
      draft = {
        kind: "pi.compaction",
        model: [{ role: "user", content: [{ type: "text", text: SUMMARY_PREFIX + compaction.summary }], timestamp: Date.parse(entry.timestamp ?? "") || Date.now() }],
        data: { reason: "manual" },
        // v1 kept nothing before it (a retain-none compaction names itself), or the
        // kept entry was not one that crossed: the summary heads itself.
        ...(head !== undefined ? { head } : { head: "self" as never }),
      };
    }
    if (!draft) continue;
    const submission = await conversation.submit(
      { type: "write", entry: draft as never, requestId: `import:${session.id}:${entry.id}` },
      context,
    );
    const settled = await submission.wait(context);
    if (settled.status !== "done" || settled.entry === undefined) {
      throw new Error(`entry ${entry.id} of ${file} was not written (${settled.status})`);
    }
    written.set(entry.id!, settled.entry);
    count += 1;
  }

  await harness.commit(async (tx) => {
    (await tx.doc(ConversationInfo, conversationId as never)).imported = true;
  }, context);
  return { file, status: "imported", conversation: conversationId, entries: count, title: session.title };
}
