/**
 * The UI spike's server half (docs/issues/README.md, "The UI spike"): routes under
 * `/api/v2/` and a socket at `/ws2` for the assistant-ui frontend in `web/`.
 *
 * **No translation.** Where `/ws` turns Pi Durable's view into v1's events
 * (`src/events.ts`), `/ws2` sends the view itself — entries and `pi.live` — and the
 * browser draws from it. Joining mid-answer is the first view, as on `/ws`.
 *
 * **Edit and regenerate are forks.** Pi Durable has no rewind; a fork is a new
 * Conversation that inherits its parent's history through one entry, with the
 * same entry ids. A Conversation and its forks are a **family**, and the browser
 * draws a family as one thread whose branches are its members.
 *
 * Spike code: tested by hand and by `test/v2-api.test.ts`, not yet shaped into
 * issues.
 */

import type { Context } from "@earendil-works/chord/context";
import type { Conversation, ConversationId, ConversationRecord, Cursor, EntryId, EntryRecord, Harness } from "@earendil-works/pi-durable";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join, relative, resolve, sep } from "node:path";
import type { WebSocket } from "ws";

import { ConversationInfo } from "./docs.ts";
import { type Fence, fenceFor } from "./fence.ts";
import type { Minerva } from "./minerva.ts";
import { toQuestionAnswer } from "./questions.ts";
import { COMPACTION_INSTRUCTIONS, contextFigure } from "./compaction.ts";
import { ownerTitle } from "./titles.ts";
import type { Space } from "./spaces.ts";
import { STORE_DIR } from "./store.ts";

export const ATTACHMENTS_DIR = "attachments";
/** What separates the owner's text from the list of what they attached (web/src/convert.ts). */
const ATTACHED_MARK = "\n\n[Attached, saved in the Space]";
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

/** Never listed in the file browser: Minerva's own, v1's own, or noise. */
const HIDDEN = new Set([STORE_DIR, ".sessions", ".git", "node_modules", ".DS_Store"]);
const isSecretName = (name: string) => name === ".env" || name.startsWith(".env.");

const MEDIA: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".html": "text/plain; charset=utf-8",
  ".js": "text/plain; charset=utf-8",
  ".ts": "text/plain; charset=utf-8",
};
export const mediaTypeOf = (path: string) => MEDIA[extname(path).toLowerCase()] ?? "application/octet-stream";
const IMAGE = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

export interface FamilyMember {
  id: number;
  parent?: { conversationId: number; at: number };
  entries: EntryRecord[];
  running: boolean;
}

export interface TreeNode {
  name: string;
  path: string;
  kind: "dir" | "file";
  children?: TreeNode[];
  bytes?: number;
}

type Send = (message: unknown) => void;

export interface SearchHit {
  /** The Conversation to open: the one that wrote the entry. */
  conversation: number;
  family: number;
  /** Absent for a hit on a Title. */
  entry?: number;
  role: "user" | "assistant" | "title";
  title?: string;
  line: string;
  at?: string;
}

const ARCHIVED = "\u0000archived";

function textOfContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.flatMap((b: { type?: string; text?: string }) => (b.type === "text" && b.text ? [b.text] : [])).join("\n");
}

/** About 160 characters of `line` around the first match, so a long paragraph stays readable. */
function excerpt(line: string, word: string): string {
  // Markdown's markers read as noise in a one-line excerpt.
  const flat = line.replace(/(\*\*|__|`+|^#+\s*|^>\s*)/g, "").replace(/\s+/g, " ").trim();
  if (flat.length <= 160) return flat;
  const at = Math.max(0, flat.toLowerCase().indexOf(word) - 60);
  return `${at > 0 ? "…" : ""}${flat.slice(at, at + 160).trim()}${at + 160 < flat.length ? "…" : ""}`;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(payload) });
  res.end(payload);
}

async function body(req: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw Object.assign(new Error(`Larger than ${limit} bytes`), { status: 413 });
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export class V2Api {
  readonly #minerva: Minerva;
  /** Families being named now, so two quick messages ask for one Title. */
  readonly #naming = new Set<string>();
  readonly #fences = new Map<string, Fence>();

  constructor(minerva: Minerva) {
    this.#minerva = minerva;
  }

  #fence(space: Space): Fence {
    let fence = this.#fences.get(space.dir);
    if (!fence) {
      fence = fenceFor(space, space.dir);
      this.#fences.set(space.dir, fence);
    }
    return fence;
  }

  /** A Space-relative path as an absolute one the fence allows, or a refusal. */
  #resolve(space: Space, path: string, write: boolean): { path: string } | { error: string } {
    const absolute = resolve(space.dir, path.replace(/^\/+/, ""));
    if (absolute !== space.dir && !absolute.startsWith(space.dir + sep)) return { error: `Refused: ${path} is outside the Space.` };
    const fence = this.#fence(space);
    const refused = write ? fence.refuseWrite(absolute) : fence.refuseRead(absolute);
    return refused ? { error: refused } : { path: absolute };
  }

  // ---- Conversations and families ----

  async #records(harness: Harness, context: Context): Promise<ConversationRecord[]> {
    const records: ConversationRecord[] = [];
    let cursor: Cursor | undefined;
    do {
      const after = cursor;
      const page = await harness.commit((tx) => tx.scanConversations({}, 500, after), context);
      records.push(...page.items);
      cursor = page.next;
    } while (cursor !== undefined);
    return records;
  }

  /**
   * How each Conversation joins its family: its fork parent, or the `branchOf` it names
   * (src/docs.ts). Read once per listing.
   */
  async #links(harness: Harness, records: ConversationRecord[], context: Context): Promise<Map<number, number>> {
    const links = new Map<number, number>();
    for (const record of records) {
      if (record.owner) continue;
      if (record.parent) links.set(record.id, record.parent.conversationId);
      else {
        const info = await harness.snapshot(ConversationInfo, record.id, context);
        if (info?.branchOf !== undefined) links.set(record.id, info.branchOf);
      }
    }
    return links;
  }

  /** The family's root: follow the links up. */
  #rootOf(links: Map<number, number>, id: number): number {
    const seen = new Set<number>();
    let current = id;
    while (links.has(current) && !seen.has(current)) {
      seen.add(current);
      current = links.get(current)!;
    }
    return current;
  }

  /**
   * The sidebar: one row per family, under the root's id and Title, dated by the
   * family's newest message, and naming the member that was active last so a
   * click opens where the owner left off.
   */
  async list(space: Space, context: Context, options: { archived?: boolean } = {}) {
    const harness = await this.#minerva.harness(space, context);
    const records = await this.#records(harness, context);
    const links = await this.#links(harness, records, context);
    const rows = await this.#minerva.list(space, context);
    const byRoot = new Map<number, { row: (typeof rows)[number]; latest: number; members: number; ids: number[] }>();
    for (const row of rows) {
      const id = Number(row.path);
      const root = this.#rootOf(links, id);
      const stamp = row.modified ? Date.parse(row.modified) : 0;
      const current = byRoot.get(root);
      if (!current) byRoot.set(root, { row, latest: id, members: 1, ids: [id] });
      else {
        current.members += 1;
        current.ids.push(id);
        const currentStamp = current.row.modified ? Date.parse(current.row.modified) : 0;
        if (stamp > currentStamp) byRoot.set(root, { ...current, row: { ...row, name: current.row.name ?? row.name }, latest: id });
      }
    }
    const out = [];
    for (const [root, { row, latest, members, ids }] of byRoot) {
      const info = await harness.snapshot(ConversationInfo, root as ConversationId, context);
      if (Boolean(info?.archived) !== Boolean(options.archived)) continue;
      out.push({ id: root, open: latest, title: info?.title ?? row.name, firstMessage: row.firstMessage.split(ATTACHED_MARK)[0], modified: row.modified, branches: members, members: ids });
    }
    return out.sort((a, b) => (Date.parse(b.modified ?? "0") || 0) - (Date.parse(a.modified ?? "0") || 0));
  }

  /** Every member of `id`'s family with its whole fork-aware transcript. */
  async family(space: Space, id: number, context: Context): Promise<FamilyMember[] | undefined> {
    const harness = await this.#minerva.harness(space, context);
    const records = await this.#records(harness, context);
    if (!records.some((r) => r.id === id && !r.owner)) return undefined;
    const links = await this.#links(harness, records, context);
    const root = this.#rootOf(links, id);
    const inFamily = (r: ConversationRecord) => !r.owner && this.#rootOf(links, r.id) === root;
    const members: FamilyMember[] = [];
    for (const record of records.filter(inFamily)) {
      const conversation = await harness.conversation(record.id, context);
      if (!conversation) continue;
      const watch = await conversation.watch(context, { min: 1, max: 1 });
      const live = watch.value.docs["pi.live"] as { run?: unknown } | undefined;
      await watch.stop();
      members.push({
        id: record.id,
        parent: record.parent ? { conversationId: record.parent.conversationId, at: record.parent.at } : undefined,
        entries: await this.#minerva.entries(conversation, context),
        running: Boolean(live?.run),
      });
    }
    return members;
  }

  /** The family's root, which holds its Title and whether it is archived. */
  async rootOf(space: Space, id: number, context: Context): Promise<number> {
    const harness = await this.#minerva.harness(space, context);
    return this.#rootOf(await this.#links(harness, await this.#records(harness, context), context), id);
  }

  /** Change a family's Title or whether it is archived. `undefined` leaves a field alone. */
  async update(space: Space, id: number, change: { title?: string; archived?: boolean }, context: Context) {
    const harness = await this.#minerva.harness(space, context);
    const records = await this.#records(harness, context);
    if (!records.some((r) => r.id === id && !r.owner)) return undefined;
    const root = this.#rootOf(await this.#links(harness, records, context), id);
    const title = change.title === undefined ? undefined : ownerTitle(change.title);
    if (title === "") throw Object.assign(new Error("A Title cannot be empty."), { status: 400 });
    return harness.commit(async (tx) => {
      const info = await tx.doc(ConversationInfo, root as ConversationId);
      if (title !== undefined) info.title = title;
      if (change.archived !== undefined) info.archived = change.archived;
      return { id: root, title: info.title, archived: Boolean(info.archived) };
    }, context);
  }

  /**
   * Name the family after its first message, if nobody has: Minerva writes a Title once
   * (src/titles.ts). Runs beside the answer, so the row is named while Minerva works.
   */
  async #nameIfUnnamed(space: Space, conversation: Conversation, context: Context): Promise<void> {
    const root = await this.rootOf(space, conversation.id, context);
    const key = `${space.dir}:${root}`;
    if (this.#naming.has(key)) return;
    const harness = await this.#minerva.harness(space, context);
    if ((await harness.snapshot(ConversationInfo, root as ConversationId, context))?.title) return;
    this.#naming.add(key);
    try {
      const first = (await this.#minerva.entries(conversation, context)).find((e) => e.kind === "pi.user");
      const content = (first?.model?.[0] as { content?: unknown } | undefined)?.content;
      const text = typeof content === "string" ? content : Array.isArray(content) ? content.map((b: { text?: string }) => b.text ?? "").join(" ") : "";
      const title = await this.#minerva.title(space, text.split(ATTACHED_MARK)[0]!);
      if (!title) return;
      await harness.commit(async (tx) => {
        const info = await tx.doc(ConversationInfo, root as ConversationId);
        // The owner may have named it while Minerva was thinking: theirs wins.
        if (!info.title) info.title = title;
      }, context);
    } finally {
      this.#naming.delete(key);
    }
  }

  /**
   * Search a Space's Conversations (docs/issues/0011): every family that is not archived, every
   * Branch, the owner's messages and Minerva's answers, and Titles. Newest first, one hit per
   * message, with the line it matched on.
   *
   * A scan, not an index: entries are read from the Store as they are. An entry a fork inherits
   * is read once, under the Conversation that wrote it, which is the one to open to see it.
   */
  async search(space: Space, query: string, context: Context, limit = 50): Promise<SearchHit[]> {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length === 0) return [];
    const matches = (text: string) => {
      const lower = text.toLowerCase();
      return words.every((w) => lower.includes(w));
    };
    const harness = await this.#minerva.harness(space, context);
    const records = await this.#records(harness, context);
    const links = await this.#links(harness, records, context);
    const hits: SearchHit[] = [];
    const seen = new Set<number>();
    const titles = new Map<number, string | undefined>();
    const infoOf = async (root: number) => {
      if (!titles.has(root)) {
        const info = await harness.snapshot(ConversationInfo, root as ConversationId, context);
        titles.set(root, info?.archived ? ARCHIVED : info?.title);
      }
      return titles.get(root);
    };
    for (const record of records) {
      if (record.owner) continue;
      const root = this.#rootOf(links, record.id);
      const title = await infoOf(root);
      if (title === ARCHIVED) continue;
      const conversation = await harness.conversation(record.id, context);
      if (!conversation) continue;
      for (const entry of await this.#minerva.entries(conversation, context)) {
        if (seen.has(entry.id) || (entry.kind !== "pi.user" && entry.kind !== "pi.assistant")) continue;
        seen.add(entry.id);
        const message = entry.model?.[0] as { content?: unknown; timestamp?: number } | undefined;
        const text = textOfContent(message?.content).split(ATTACHED_MARK)[0]!;
        if (!matches(text)) continue;
        const line = text.split("\n").find((l) => matches(l)) ?? text.split("\n").find((l) => words.some((w) => l.toLowerCase().includes(w))) ?? text;
        hits.push({
          conversation: entry.conversationId,
          family: root,
          entry: entry.id,
          role: entry.kind === "pi.user" ? "user" : "assistant",
          title,
          line: excerpt(line, words[0]!),
          at: message?.timestamp ? new Date(message.timestamp).toISOString() : undefined,
        });
      }
    }
    // A Title that matches finds its family even when no message does.
    for (const [root, title] of titles) {
      if (title && title !== ARCHIVED && matches(title) && !hits.some((h) => h.family === root)) {
        hits.push({ conversation: root, family: root, role: "title", title, line: title });
      }
    }
    // Newest first by entry id, which the Store hands out in commit order. A message's own
    // timestamp can't be trusted for this: imported ones are v1's, and a provider sets its own.
    // Title hits go last.
    return hits.sort((a, b) => (b.entry ?? -1) - (a.entry ?? -1)).slice(0, limit);
  }

  // ---- Files ----

  tree(space: Space, maxEntries = 2000): TreeNode[] {
    let budget = maxEntries;
    const walk = (dir: string): TreeNode[] => {
      let names: string[];
      try {
        names = readdirSync(dir);
      } catch {
        return [];
      }
      const nodes: TreeNode[] = [];
      for (const name of names.sort((a, b) => a.localeCompare(b))) {
        if (budget-- <= 0) break;
        if (HIDDEN.has(name) || isSecretName(name)) continue;
        const absolute = join(dir, name);
        const path = relative(space.dir, absolute).split(sep).join("/");
        let stat;
        try {
          stat = statSync(absolute);
        } catch {
          continue;
        }
        if (stat.isDirectory()) nodes.push({ name, path, kind: "dir", children: walk(absolute) });
        else nodes.push({ name, path, kind: "file", bytes: stat.size });
      }
      return nodes.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "dir" ? -1 : 1));
    };
    return walk(space.dir);
  }

  storeAttachment(space: Space, rawName: string, bytes: Buffer): { path: string; mediaType: string; bytes: number } {
    const day = new Date().toISOString().slice(0, 10);
    const cleaned = rawName.normalize("NFKD").replace(/[^\w.\-]+/g, "-").replace(/^[.\-]+/, "").slice(-80) || "attachment";
    const dir = join(space.dir, ATTACHMENTS_DIR);
    mkdirSync(dir, { recursive: true });
    const extension = extname(cleaned);
    const stem = `${day}-${extension ? cleaned.slice(0, -extension.length) : cleaned}`;
    let name = `${stem}${extension}`;
    for (let n = 2; existsSync(join(dir, name)); n += 1) name = `${stem}-${n}${extension}`;
    const path = `${ATTACHMENTS_DIR}/${name}`;
    const target = this.#resolve(space, path, true);
    if ("error" in target) throw new Error(target.error);
    writeFileSync(target.path, bytes);
    return { path, mediaType: mediaTypeOf(path), bytes: bytes.length };
  }

  /**
   * What the Model is sent for the owner's message: the text, each attached
   * picture as an image, and a line naming every Attachment's path so Minerva can
   * open the ones it cannot see.
   */
  contentFor(space: Space, text: string, attachments: string[]) {
    if (attachments.length === 0) return text;
    const parts: ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[] = [];
    const lines: string[] = [];
    for (const path of attachments) {
      const target = this.#resolve(space, path, false);
      if ("error" in target || !path.startsWith(`${ATTACHMENTS_DIR}/`)) throw new Error(`Not an Attachment: ${path}`);
      const mediaType = mediaTypeOf(path);
      lines.push(`- ${path} (${mediaType})`);
      if (IMAGE.has(mediaType)) parts.push({ type: "image", data: readFileSync(target.path).toString("base64"), mimeType: mediaType });
    }
    parts.unshift({ type: "text", text: `${text}${ATTACHED_MARK}\n${lines.join("\n")}`.trim() });
    return parts;
  }

  // ---- HTTP ----

  /** `rest` is what follows `/api/v2/spaces/:name/`. */
  async route(req: IncomingMessage, res: ServerResponse, url: URL, space: Space, rest: string[], context: Context): Promise<boolean> {
    const method = req.method ?? "GET";
    try {
      if (method === "GET" && rest[0] === "conversations" && rest.length === 1) {
        sendJson(res, 200, { conversations: await this.list(space, context, { archived: url.searchParams.get("archived") === "1" }) });
        return true;
      }
      if (method === "PATCH" && rest[0] === "conversations" && rest.length === 2) {
        const change = JSON.parse((await body(req, 64 * 1024)).toString("utf8") || "{}") as { title?: unknown; archived?: unknown };
        const updated = await this.update(
          space,
          Number(rest[1]),
          {
            title: typeof change.title === "string" ? change.title : undefined,
            archived: typeof change.archived === "boolean" ? change.archived : undefined,
          },
          context,
        );
        if (!updated) sendJson(res, 404, { error: `No Conversation ${rest[1]} in ${space.name}` });
        else sendJson(res, 200, updated);
        return true;
      }
      if (method === "GET" && rest[0] === "conversations" && rest[2] === "family") {
        const members = await this.family(space, Number(rest[1]), context);
        if (!members) sendJson(res, 404, { error: `No Conversation ${rest[1]} in ${space.name}` });
        else sendJson(res, 200, { members });
        return true;
      }
      if (method === "GET" && rest[0] === "search") {
        const started = Date.now();
        const hits = await this.search(space, url.searchParams.get("q") ?? "", context);
        sendJson(res, 200, { hits, ms: Date.now() - started });
        return true;
      }
      if (method === "GET" && rest[0] === "tree") {
        sendJson(res, 200, { tree: this.tree(space) });
        return true;
      }
      if (rest[0] === "file") {
        const path = url.searchParams.get("path") ?? "";
        const target = this.#resolve(space, path, method !== "GET");
        if ("error" in target) {
          sendJson(res, 403, { error: target.error });
          return true;
        }
        if (method === "GET") {
          const bytes = readFileSync(target.path);
          res.writeHead(200, { "content-type": mediaTypeOf(path), "content-length": bytes.length, "cache-control": "no-cache" });
          res.end(bytes);
          return true;
        }
        if (method === "PUT") {
          if (!existsSync(target.path) || !statSync(target.path).isFile()) {
            sendJson(res, 404, { error: `${path} is not a file in the Space; only existing files can be edited here.` });
            return true;
          }
          writeFileSync(target.path, await body(req, MAX_ATTACHMENT_BYTES));
          sendJson(res, 200, { path, bytes: statSync(target.path).size });
          return true;
        }
      }
      if (method === "POST" && rest[0] === "attachments") {
        const name = url.searchParams.get("name") ?? "attachment";
        sendJson(res, 201, this.storeAttachment(space, name, await body(req, MAX_ATTACHMENT_BYTES)));
        return true;
      }
    } catch (error) {
      const status = (error as { status?: number }).status ?? ((error as { code?: string }).code === "ENOENT" ? 404 : 500);
      sendJson(res, status, { error: messageOf(error) });
      return true;
    }
    return false;
  }

  // ---- Socket ----

  /**
   * One socket on one Conversation. Sends `{type:"view"}` for every value of the
   * watch — the window of entries and `pi.live` — and takes `input`, `abort`,
   * `answer`, `edit` (fork before an entry, then send) and `reload` (fork before
   * an answer's Turn and send its message again).
   */
  async attach(socket: WebSocket, space: Space, id: number, context: Context): Promise<void> {
    const send: Send = (message) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
    };
    const queue: unknown[] = [];
    let handle: (message: unknown) => void = (message) => void queue.push(message);
    socket.on("message", (raw) => {
      try {
        handle(JSON.parse(String(raw)));
      } catch {
        send({ type: "error", message: "Malformed message" });
      }
    });
    let closed = false;
    let stop: (() => Promise<unknown>) | undefined;
    socket.on("close", () => {
      closed = true;
      void stop?.();
    });

    const conversation = id ? await this.#minerva.open(space, id, context) : await this.#minerva.create(space, context);
    if (!conversation) throw new Error(`No Conversation ${id} in ${space.name}`);
    const watch = await conversation.watch(context, { min: 50, max: 100 });
    stop = () => watch.stop();
    if (closed) return void (await watch.stop());
    const viewOf = (v: typeof watch.value) => ({ type: "view", conversation: conversation.id, entries: v.entries, live: v.docs["pi.live"] ?? {} });
    // The Context figure (src/compaction.ts), sent after the view whenever an entry is committed:
    // it changes only with an answer or a Compaction, and reading the context costs a little.
    let measuredAt: number | undefined;
    const measure = async (v: typeof watch.value) => {
      const newest = v.entries.at(-1)?.id as number | undefined;
      if (newest === measuredAt) return;
      measuredAt = newest;
      const figure = contextFigure(await conversation.context(context), this.#minerva.contextWindow(), this.#minerva.compactionPolicy());
      send({ type: "context", conversation: conversation.id, figure: figure ?? null });
    };
    send({ type: "ready", conversation: conversation.id });
    send(viewOf(watch.value));
    void measure(watch.value).catch((error) => console.warn("[minerva2] context figure failed", error));
    watch.start(async (call) => {
      if (call.kind !== "value") return;
      send(viewOf(call.value));
      await measure(call.value).catch((error) => console.warn("[minerva2] context figure failed", error));
    });

    const fail = (error: unknown, requestId?: string) => send({ type: "error", message: messageOf(error), requestId });
    // An input is acknowledged once it is committed. Until then the browser keeps it and sends it
    // again after a reconnect, under the same request id, which Pi Durable answers with the same
    // submission rather than a second one.
    const accepted = (requestId: string) => send({ type: "accepted", requestId });
    type Message = { type?: string; text?: string; attachments?: string[]; toolCallId?: string; answer?: never; at?: number; before?: number; requestId?: string };
    handle = (raw) => {
      const message = raw as Message;
      const requestId = message.requestId ?? randomUUID();
      switch (message.type) {
        case "input":
          void (async () => {
            const content = this.contentFor(space, message.text ?? "", message.attachments ?? []);
            await conversation.submit({ type: "input", content, requestId, whenBusy: "followUp" }, context);
            accepted(requestId);
            void this.#nameIfUnnamed(space, conversation, context).catch((error) => console.warn("[minerva2] naming failed", error));
          })().catch((error) => fail(error, requestId));
          break;
        case "steer":
          void conversation
            .submit({ type: "input", content: message.text ?? "", requestId, whenBusy: "steer" }, context)
            .then(() => accepted(requestId), (error) => fail(error, requestId));
          break;
        case "abort":
          void conversation.abort(context).catch(fail);
          break;
        case "compact":
          // The owner's Compaction (docs/issues/0013). It runs while the Conversation keeps
          // working; every device sees it in `pi.live.compactions`, and its summary arrives as a
          // `pi.compaction` entry. One that finds nothing to compact says so.
          void (async () => {
            const harness = await this.#minerva.harness(space, context);
            const task = await conversation.compact(COMPACTION_INSTRUCTIONS, context);
            accepted(requestId);
            const { outcome } = (await harness.waitForTask(task, context)).state as {
              outcome: { status: string; result?: { entryId?: unknown; submissionId?: unknown }; error?: { message?: string } };
            };
            if (outcome.status === "completed" && outcome.result?.entryId === undefined && outcome.result?.submissionId === undefined) {
              send({ type: "notice", requestId, message: "There is not enough of this Conversation to compact yet." });
            } else if (outcome.status !== "completed" && outcome.status !== "aborted") {
              fail(new Error(`Compacting this Conversation failed${outcome.error?.message ? `: ${outcome.error.message}` : "."}`), requestId);
            }
          })().catch((error) => fail(error, requestId));
          break;
        case "answer": {
          const answer = toQuestionAnswer(message.answer);
          if (!message.toolCallId || !answer) {
            send({ type: "error", message: "Malformed answer" });
            break;
          }
          void this.#minerva.answerQuestion(space, conversation, message.toolCallId, answer, context).catch(fail);
          break;
        }
        case "edit":
        case "reload":
          void this.#branch(space, conversation, message, requestId, context)
            .then((forked) => send({ type: "forked", conversation: forked, requestId }))
            .catch((error) => fail(error, requestId));
          break;
        default:
          send({ type: "error", message: `Unknown message type: ${message.type}` });
      }
    };
    for (const message of queue.splice(0)) handle(message);
  }

  /**
   * A new branch: a fork through the entry before `before` (a `pi.user` entry),
   * with a message sent in it — the edited text for `edit`, the same message
   * again for `reload`. Before the first message there is nothing to fork
   * through, so that branch is a new Conversation recorded as the family's.
   */
  async #branch(
    space: Space,
    conversation: Conversation,
    message: { type?: string; text?: string; attachments?: string[]; before?: number },
    requestId: string,
    context: Context,
  ): Promise<number> {
    const before = message.before as EntryId | undefined;
    if (before === undefined) throw new Error("An edit needs the entry it replaces");
    const entries = await this.#minerva.entries(conversation, context);
    const index = entries.findIndex((e) => e.id === before);
    if (index < 0 || entries[index]!.kind !== "pi.user") throw new Error(`Entry ${before} is not one of the owner's messages here`);
    const original = entries[index]!.model?.[0] as { content?: unknown } | undefined;
    const content =
      message.type === "reload"
        ? (original?.content as string | never[]) ?? ""
        : this.contentFor(space, message.text ?? "", message.attachments ?? []);
    // A Branch made mid-answer would leave the answer running on the other Branch, unseen. The
    // Shell hides Edit and Regenerate while running; this is for a device that didn't know yet.
    const watch = await conversation.watch(context, { min: 1, max: 1 });
    const running = Boolean((watch.value.docs["pi.live"] as { run?: unknown } | undefined)?.run);
    await watch.stop();
    if (running) throw new Error("Minerva is still answering here. Stop the answer first, then edit.");

    const at = index > 0 ? entries[index - 1]!.id : undefined;
    let fork: Conversation;
    if (at !== undefined) fork = await conversation.fork(at, { ownership: { kind: "ownerless" } }, context);
    else {
      // Nothing before the first message to fork through: a new Conversation in the family.
      const harness = await this.#minerva.harness(space, context);
      const links = await this.#links(harness, await this.#records(harness, context), context);
      const root = this.#rootOf(links, conversation.id);
      fork = await this.#minerva.create(space, context);
      await harness.commit(async (tx) => {
        (await tx.doc(ConversationInfo, fork.id)).branchOf = root;
      }, context);
    }
    await fork.submit({ type: "input", content: content as string, requestId }, context);
    return fork.id;
  }
}
