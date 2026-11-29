/**
 * The HTTP and WebSocket server v1's Shell talks to (docs/issues/0002).
 *
 * Built by a function and handed a `Minerva`, so the production composition root
 * (`src/main.ts`) and a test's (`test/support/server-child.ts`) differ only in what
 * they hand it. Nothing here listens until its caller says so.
 *
 * **The routes are v1's, and only the ones the Shell needs to open a Space and talk
 * in a Conversation.** Everything else answers 501 with a sentence naming the issue
 * it waits for, so nothing is missing silently — `NOT_YET` below is that list, and
 * docs/issues/0002 repeats it.
 *
 * A Conversation's id travels where v1 put a session file (`sessionFile`,
 * `?conversation=`). It is a number; the Shell never reads it as anything but an
 * opaque string.
 */

import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import type { Conversation, ConversationWatch } from "@earendil-works/pi-durable";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { type WebSocket, WebSocketServer } from "ws";

import { EventTranslator } from "./events.ts";
import type { Minerva } from "./minerva.ts";
import { explainEmpty, listSpaces, type Space, spaceIn } from "./spaces.ts";
import { toQuestionAnswer } from "./questions.ts";
import { toV1Entries } from "./v1-shapes.ts";
import { V2Api } from "./v2-api.ts";
import { deleteModuleState, listModuleState, MODULE_STATE_LIMIT, readModuleState, writeModuleState } from "./v1/module-state.ts";
import { listMemory, readMemoryFile } from "./v1/memory.ts";
import { fetchForModule } from "./v1/module-fetch.ts";
import { listModules, readModuleAsset } from "./v1/modules.ts";

export interface ServerOptions {
  minerva: Minerva;
  spacesRoot: string;
  /** v1's `static/`, copied. */
  staticRoot?: string;
  /** The spike's built frontend (`web/dist`), served under `/next/`. */
  nextRoot?: string;
  /** Send `/` to `/next/` instead of v1's Shell: the demo, which has only the new UI to show. */
  nextAtRoot?: boolean;
  log?: (line: string) => void;
}

export interface MinervaServer {
  server: Server;
  /** Stop: close every socket on purpose rather than wait for a tab (v1 docs/adr/0028). */
  stop(): Promise<void>;
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
};

/**
 * Routes v1 serves that v2 does not yet, and the issue each waits for.
 *
 * Matched on the route's shape after `/api/spaces/:name/`, and answered 501: the
 * Shell shows the sentence rather than a blank, and a reader of the log sees which
 * part of v1 was reached for.
 */
const NOT_YET: { test: (rest: string[], method: string) => boolean; what: string }[] = [
  { test: (r, m) => r[0] === "conversations" && m === "PATCH", what: "Renaming a Conversation" },
  { test: (r, m) => r[0] === "conversations" && m === "DELETE", what: "Deleting a Conversation" },
  { test: (r) => r[0] === "attachments", what: "Attachments" },
];

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(payload) });
  res.end(payload);
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function createMinervaServer(options: ServerOptions): MinervaServer {
  const { minerva, spacesRoot } = options;
  const staticRoot = resolve(options.staticRoot ?? new URL("../static", import.meta.url).pathname);
  const nextRoot = resolve(options.nextRoot ?? new URL("../web/dist", import.meta.url).pathname);
  const v2 = new V2Api(minerva);
  const log = options.log ?? ((line: string) => console.log(`[minerva2] ${line}`));

  const space = (name: string): Space => spaceIn(spacesRoot, name);

  async function serveStatic(res: ServerResponse, pathname: string): Promise<void> {
    if (options.nextAtRoot && pathname === "/") {
      res.writeHead(302, { location: "/next/" }).end();
      return;
    }
    if (pathname === "/next" || pathname.startsWith("/next/")) {
      // A single-page app: anything that is not a built file is its index.
      const wanted = normalize(pathname.slice("/next".length) || "/").replace(/^(\.\.[/\\])+/, "");
      let file = join(nextRoot, wanted);
      if (!file.startsWith(nextRoot)) return void res.writeHead(403).end("Forbidden");
      if (wanted === "/" || !extname(file)) file = join(nextRoot, "index.html");
      try {
        const body = await readFile(file);
        res.writeHead(200, {
          "content-type": MIME[extname(file)] ?? "application/octet-stream",
          "cache-control": file.includes("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
        });
        res.end(body);
      } catch {
        res.writeHead(404).end("Not found: build web/ first (cd web && npm run build)");
      }
      return;
    }
    // v1's stylesheet references its fonts as `/static/fonts/...`.
    const requested = pathname.startsWith("/static/") ? pathname.slice("/static".length) : pathname;
    const relative = normalize(requested === "/" ? "/index.html" : requested).replace(/^(\.\.[/\\])+/, "");
    const file = join(staticRoot, relative);
    if (!file.startsWith(staticRoot)) {
      res.writeHead(403).end("Forbidden");
      return;
    }
    try {
      const body = await readFile(file);
      const cacheable = relative.startsWith("/fonts/") || extname(file) === ".woff2";
      res.writeHead(200, {
        "content-type": MIME[extname(file)] ?? "application/octet-stream",
        "cache-control": cacheable ? "public, max-age=31536000, immutable" : "no-cache",
      });
      res.end(body);
    } catch {
      res.writeHead(404).end("Not found");
    }
  }

  async function routeApi(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
    const segments = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    if (segments[0] !== "api") return false;
    const method = req.method ?? "GET";

    if (method === "GET" && segments.length === 2 && segments[1] === "capabilities") {
      // No Skills and no Attachments yet; `modelAcceptsImages` only changes what
      // the composer says, and nothing can be attached to be seen.
      sendJson(res, 200, { modelAcceptsImages: false, maxAttachmentBytes: 0, maxAttachmentsPerMessage: 0, skills: [] });
      return true;
    }

    if (method === "GET" && segments.length === 2 && segments[1] === "spaces") {
      const spaces = listSpaces(spacesRoot);
      sendJson(res, 200, { spaces, hint: spaces.length === 0 ? explainEmpty(spacesRoot) : undefined });
      return true;
    }

    if (segments[1] === "v2" && segments[2] === "spaces" && segments.length >= 5) {
      let inSpace: Space;
      try {
        inSpace = space(segments[3]!);
      } catch (error) {
        sendJson(res, 404, { error: messageOf(error) });
        return true;
      }
      if (await v2.route(req, res, url, inSpace, segments.slice(4), context)) return true;
      sendJson(res, 404, { error: "Unknown endpoint" });
      return true;
    }

    if (segments[1] !== "spaces" || segments.length < 4) {
      sendJson(res, 404, { error: "Unknown endpoint" });
      return true;
    }
    let target: Space;
    try {
      target = space(segments[2]!);
    } catch (error) {
      sendJson(res, 404, { error: messageOf(error) });
      return true;
    }
    const rest = segments.slice(3);

    const waiting = NOT_YET.find((route) => route.test(rest, method));
    if (waiting) {
      sendJson(res, 501, { error: `${waiting.what} is not in Minerva 2 yet.` });
      return true;
    }

    if (rest.length === 1 && rest[0] === "conversations") {
      if (method === "GET") {
        sendJson(res, 200, { conversations: await minerva.list(target, context) });
        return true;
      }
      if (method === "POST") {
        const conversation = await minerva.create(target, context);
        sendJson(res, 201, { sessionFile: String(conversation.id) });
        return true;
      }
    }

    if (method === "GET" && rest.length === 1 && rest[0] === "history") {
      const id = url.searchParams.get("conversation");
      if (!id) {
        sendJson(res, 400, { error: "Missing conversation" });
        return true;
      }
      const conversation = await minerva.open(target, Number(id), context);
      if (!conversation) {
        sendJson(res, 404, { error: `No Conversation ${id} in ${target.name}` });
        return true;
      }
      sendJson(res, 200, { entries: toV1Entries(await minerva.entries(conversation, context)) });
      return true;
    }

    // Memory, by v1's own rule (`src/v1/memory.ts`), at v1's routes: v1's Shell lists it, and a
    // Module reads it through `api.memory` (docs/issues/0012).
    if (method === "GET" && rest[0] === "memory" && rest.length === 1) {
      sendJson(res, 200, { memory: listMemory(target as never) });
      return true;
    }
    if (method === "GET" && rest[0] === "memory" && rest[1] === "file" && rest.length === 2) {
      const result = readMemoryFile(target as never, url.searchParams.get("path") ?? "");
      sendJson(res, "error" in result ? 403 : 200, result);
      return true;
    }

    // Modules, by v1's own code (`src/v1/`), at v1's routes: the UI spike mounts
    // them with v1's `static/js/modules.js`, and v1's Shell on v2 gets them too.
    if (rest[0] === "modules") {
      const answer = (result: unknown) =>
        sendJson(res, result && typeof result === "object" && "error" in result ? 403 : 200, result);
      if (method === "GET" && rest.length === 1) {
        sendJson(res, 200, { modules: listModules(target as never) });
        return true;
      }
      if (rest[2] === "state" && rest.length <= 4) {
        const document = rest[3];
        if (method === "GET") answer(document ? readModuleState(target as never, rest[1]!, document) : listModuleState(target as never, rest[1]!));
        else if (method === "PUT" && document) {
          const chunks: Buffer[] = [];
          let size = 0;
          for await (const chunk of req) {
            size += (chunk as Buffer).length;
            if (size > MODULE_STATE_LIMIT) {
              sendJson(res, 413, { error: `${document} is larger than ${MODULE_STATE_LIMIT} bytes` });
              return true;
            }
            chunks.push(chunk as Buffer);
          }
          answer(writeModuleState(target as never, rest[1]!, document, Buffer.concat(chunks).toString("utf8")));
        } else if (method === "DELETE" && document) answer(deleteModuleState(target as never, rest[1]!, document));
        else sendJson(res, 405, { error: `${method} is not something a state document does` });
        return true;
      }
      // An Errand (src/errands.ts): POST runs one and answers with what `result` wrote; GET says
      // whether one is running. Every refusal is a 403 with a sentence, as in v1.
      if (rest[2] === "errand" && rest.length === 3) {
        if (method === "GET") answer(await minerva.errand(target, rest[1]!, undefined, context));
        else if (method === "POST") {
          const chunks: Buffer[] = [];
          let size = 0;
          for await (const chunk of req) {
            size += (chunk as Buffer).length;
            if (size > MODULE_STATE_LIMIT) {
              sendJson(res, 403, { error: `Too big to ask for: an Errand may be at most ${MODULE_STATE_LIMIT} bytes` });
              return true;
            }
            chunks.push(chunk as Buffer);
          }
          let asked: { document?: unknown; action?: unknown; schema?: unknown };
          try {
            asked = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
          } catch {
            sendJson(res, 403, { error: "An Errand is asked for as JSON: { document, action, schema }" });
            return true;
          }
          answer(await minerva.errand(target, rest[1]!, { document: String(asked.document ?? ""), action: String(asked.action ?? ""), schema: asked.schema }, context));
        } else sendJson(res, 405, { error: `${method} is not something an Errand does` });
        return true;
      }
      // `api.fetch`: the web for a Module, public internet only (src/v1/module-fetch.ts). The
      // site's own bytes and status, not JSON, so `response.ok` means what a Module thinks.
      if (rest[2] === "fetch" && rest.length === 3) {
        if (method !== "GET") {
          sendJson(res, 405, { error: `${method} is not something api.fetch does` });
          return true;
        }
        const fetched = await fetchForModule(target as never, rest[1]!, url.searchParams.get("url") ?? "");
        res.writeHead(fetched.status, fetched.headers);
        res.end(fetched.body);
        return true;
      }
      if (method === "GET" && rest.length === 3) {
        const result = readModuleAsset(target as never, rest[1]!, rest[2]!);
        if ("error" in result) {
          sendJson(res, 404, result);
          return true;
        }
        const body = Buffer.from(result.text, "utf8");
        res.writeHead(200, { "content-type": MIME[extname(rest[2]!)] ?? "text/plain; charset=utf-8", "content-length": body.length, "cache-control": "no-store" });
        res.end(body);
        return true;
      }
    }

    sendJson(res, 404, { error: "Unknown endpoint" });
    return true;
  }

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    if (url.pathname.startsWith("/api/")) log(`${req.method} ${url.pathname}${url.search}`);
    routeApi(req, res, url)
      .then((handled) => (handled ? undefined : serveStatic(res, url.pathname)))
      .catch((error: unknown) => {
        console.error("[minerva2]", error);
        if (!res.headersSent) sendJson(res, 500, { error: messageOf(error) });
        else res.end();
      });
  });

  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    const { pathname } = new URL(req.url ?? "/", "http://localhost");
    if (pathname !== "/ws" && pathname !== "/ws2") {
      socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (client) => wss.emit("connection", client, req));
  });

  wss.on("connection", (socket: WebSocket, req: IncomingMessage) => {
    const at = new URL(req.url ?? "/ws", "http://localhost");
    if (at.pathname === "/ws2") {
      void Promise.resolve()
        .then(() => v2.attach(socket, space(at.searchParams.get("space") ?? ""), Number(at.searchParams.get("conversation") ?? 0), context))
        .catch((error: unknown) => {
          console.error("[minerva2] connection failed", error);
          send(socket, { type: "error", message: messageOf(error) });
          socket.close();
        });
      return;
    }
    void attach(socket, new URL(req.url ?? "/ws", "http://localhost")).catch((error: unknown) => {
      console.error("[minerva2] connection failed", error);
      send(socket, { type: "error", message: messageOf(error) });
      socket.close();
    });
  });

  function send(socket: WebSocket, message: unknown): void {
    if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
  }

  type ClientMessage = {
    type?: string;
    text?: string;
    toolCallId?: string;
    answer?: { kind?: string; index?: number; text?: string };
  };

  /**
   * One socket on one Conversation: a history snapshot, `ready`, then the live
   * view as v1's events (`src/events.ts`).
   *
   * The order is v1's — history first, so a slow open never shows `ready` over an
   * empty transcript. What differs is what follows: v1 attached to a stream it
   * could only join from the present, so a device arriving mid-answer saw nothing
   * until the answer landed. Here the watch's first value *is* the present, partial
   * answer included.
   */
  async function attach(socket: WebSocket, url: URL): Promise<void> {
    // Messages that arrive before the Conversation is open are kept and replayed,
    // as v1 does: the socket is open well before the Harness is.
    const queue: ClientMessage[] = [];
    let handle = (message: ClientMessage) => void queue.push(message);
    socket.on("message", (raw) => {
      let message: ClientMessage;
      try {
        message = JSON.parse(String(raw));
      } catch {
        send(socket, { type: "error", message: "Malformed message" });
        return;
      }
      handle(message);
    });
    let watch: ConversationWatch | undefined;
    let closed = false;
    socket.on("close", () => {
      closed = true;
      void watch?.stop();
    });

    const target = space(url.searchParams.get("space") ?? "");
    const requested = url.searchParams.get("conversation");
    let conversation: Conversation;
    if (requested) {
      const found = await minerva.open(target, Number(requested), context);
      if (!found) throw new Error(`No Conversation ${requested} in ${target.name}`);
      conversation = found;
    } else {
      conversation = await minerva.create(target, context);
    }

    const history = await minerva.entries(conversation, context);
    send(socket, { type: "history", entries: toV1Entries(history) });

    watch = await conversation.watch(context);
    if (closed) {
      await watch.stop();
      return;
    }
    const translator = new EventTranslator(history);
    const first = watch.value;
    const live = (first.docs["pi.live"] ?? {}) as { run?: unknown };
    send(socket, {
      type: "ready",
      space: target.name,
      sessionFile: String(conversation.id),
      isStreaming: Boolean(live.run),
      isCompacting: false,
    });
    for (const frame of translator.next(first)) send(socket, frame);
    watch.start(async (call) => {
      if (call.kind !== "value") return;
      for (const frame of translator.next(call.value)) send(socket, frame);
    });

    const fail = (error: unknown) => send(socket, { type: "error", message: messageOf(error) });
    const submit = (text: string, whenBusy: "followUp" | "steer") =>
      // A fresh request id per message: the Shell sends none. A retried frame is
      // therefore a second message — as it was in v1 — until the Shell sends one.
      conversation.submit({ type: "input", content: text, requestId: randomUUID(), whenBusy }, context);

    handle = (message) => {
      switch (message.type) {
        case "prompt":
          if (message.text) void submit(message.text, "followUp").catch(fail);
          break;
        case "steer":
          if (message.text) void submit(message.text, "steer").catch(fail);
          break;
        case "abort":
          void conversation.abort(context).catch(fail);
          break;
        case "answer": {
          // An answer for a Question no longer asked is ignored, as in v1: a
          // second device answering after the first one won is normal.
          const answer = toQuestionAnswer(message.answer);
          if (!message.toolCallId || !answer) {
            send(socket, { type: "error", message: "Malformed answer" });
            break;
          }
          void minerva.answerQuestion(target, conversation, message.toolCallId, answer, context).catch(fail);
          break;
        }
        case "revert":
        case "compact":
          send(socket, { type: "error", message: `"${message.type}" is not in Minerva 2 yet.` });
          break;
        default:
          send(socket, { type: "error", message: `Unknown message type: ${message.type}` });
      }
    };
    for (const message of queue.splice(0)) handle(message);
  }

  return {
    server,
    async stop() {
      for (const client of wss.clients) client.terminate();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
