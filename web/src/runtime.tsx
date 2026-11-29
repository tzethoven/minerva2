/**
 * The runtime: a Conversation's family over HTTP, its active member over `/ws2`,
 * and assistant-ui's ExternalStoreRuntime drawn from both.
 */

import {
  type AppendMessage,
  type AttachmentAdapter,
  type CompleteAttachment,
  ExportedMessageRepository,
  type PendingAttachment,
  type ThreadMessageLike,
  useExternalStoreRuntime,
} from "@assistant-ui/react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import { type Entry, type Live, type Member, memberEndingWith, treeOf } from "./convert.ts";

export type ContextFigure = { tokens: number; window: number; percent: number; background: number; blocking: number };

export type Socket = { send: (message: Record<string, unknown>) => void };
export const SocketContext = createContext<{ socket: Socket; live: Live | undefined; space: string }>({
  socket: { send: () => {} },
  live: undefined,
  space: "",
});
export const useMinerva = () => useContext(SocketContext);

export const api = (space: string, path: string) => `/api/v2/spaces/${encodeURIComponent(space)}/${path}`;

/** Merge a view's window into a member's whole transcript, by entry id. */
function merge(entries: Entry[], window: Entry[]): Entry[] {
  if (window.length === 0) return entries;
  const byId = new Map(entries.map((e) => [e.id, e]));
  for (const entry of window) byId.set(entry.id, entry);
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

/** The server's cap (`MAX_ATTACHMENT_BYTES` in src/v2-api.ts), checked first so a big file fails at once. */
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

function attachmentAdapter(space: string, onError: (message: string) => void): AttachmentAdapter {
  const refuse = (message: string): never => {
    onError(message);
    throw new Error(message);
  };
  return {
    accept: "*",
    async add({ file }): Promise<PendingAttachment> {
      const name = file.name || "pasted.png";
      if (file.size > MAX_ATTACHMENT_BYTES) refuse(`${name} is ${(file.size / 1048576).toFixed(1)} MB; an Attachment can be at most 10 MB.`);
      let response: Response;
      try {
        response = await fetch(api(space, `attachments?name=${encodeURIComponent(name)}`), { method: "POST", body: file });
      } catch {
        return refuse(`${name} was not uploaded: Minerva could not be reached.`);
      }
      const body = await response.json().catch(() => ({}));
      if (!response.ok) refuse(`${name} was not uploaded: ${body.error ?? `the server answered ${response.status}`}.`);
      return {
        id: body.path,
        type: file.type.startsWith("image/") ? "image" : "document",
        name: file.name || body.path,
        contentType: file.type,
        file,
        status: { type: "requires-action", reason: "composer-send" },
      };
    },
    async send(attachment): Promise<CompleteAttachment> {
      return { ...attachment, status: { type: "complete" }, content: [] };
    },
    async remove() {
      // Stays in attachments/: the Space keeps what it was given (v1 docs/adr/0014).
    },
  };
}

/**
 * A request id. Not `crypto.randomUUID()`: that exists only in a secure context,
 * and `http://devbox:7375` over the tailnet is not one, so every send threw
 * before reaching the socket (localhost is secure, which is why the e2e passed).
 */
export const requestId = () =>
  `${Date.now().toString(36)}-${Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("")}`;

const textOf = (message: AppendMessage) =>
  message.content.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n");

export type Connection = "connecting" | "open" | "offline";

/** Reconnect delays: quick at first, for a restart, then every few seconds. */
const BACKOFF = [250, 500, 1000, 2000, 4000, 5000];

export function useMinervaRuntime(space: string, conversation: number | undefined, onOpened: (id: number) => void) {
  const [members, setMembers] = useState<Member[]>([]);
  const [active, setActive] = useState<number | undefined>(conversation);
  const [live, setLive] = useState<Live | undefined>();
  const [error, setError] = useState<string | undefined>();
  // The Context figure (src/compaction.ts), and a passing word such as "nothing to compact".
  const [figure, setFigure] = useState<ContextFigure | null>(null);
  const [notice, setNotice] = useState<string | undefined>();
  const [connection, setConnection] = useState<Connection>("connecting");
  const socketRef = useRef<WebSocket | null>(null);
  /** Waiting for a socket: anything sent while there is none. Sent once, on the next open. */
  const pending = useRef<Record<string, unknown>[]>([]);
  /**
   * Inputs sent but not yet acknowledged (`accepted`), by request id. Sent again on every
   * reconnect until they are: the server answers a repeated request id with the same
   * submission, so a message is never lost to a restart and never asked twice.
   */
  const unconfirmed = useRef(new Map<string, Record<string, unknown>>());
  const onOpenedRef = useRef(onOpened);
  onOpenedRef.current = onOpened;

  useEffect(() => setActive(conversation), [space, conversation]);

  const loadFamily = useCallback(
    async (id: number) => {
      const response = await fetch(api(space, `conversations/${id}/family`));
      if (response.ok) setMembers((await response.json()).members);
    },
    [space],
  );

  useEffect(() => {
    // A branch switch stays in the family: keep what is drawn while the socket moves.
    setMembers((current) => (active && current.some((m) => m.id === active) ? current : []));
    setLive(undefined);
    setFigure(null);
    if (!space) return;
    let disposed = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const connect = () => {
      setConnection("connecting");
      const params = new URLSearchParams({ space, ...(active ? { conversation: String(active) } : {}) });
      const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws2?${params}`);
      socketRef.current = ws;
      ws.onopen = () => {
        attempt = 0;
        setConnection("open");
        // What happened while away is in the Store: read the family again, whole.
        if (active) void loadFamily(active).catch(() => {});
        for (const message of unconfirmed.current.values()) ws.send(JSON.stringify(message));
        for (const message of pending.current.splice(0)) {
          if (message.type === "input" || message.type === "steer") {
            if (unconfirmed.current.has(message.requestId as string)) continue;
            unconfirmed.current.set(message.requestId as string, message);
          }
          ws.send(JSON.stringify(message));
        }
      };
      ws.onmessage = (event) => {
        const frame = JSON.parse(event.data);
        if (frame.type === "ready") {
          if (!active) onOpenedRef.current(frame.conversation);
        } else if (frame.type === "view") {
          setLive(frame.live);
          setMembers((current) => {
            const known = current.find((m) => m.id === frame.conversation);
            if (!known) return [...current, { id: frame.conversation, entries: frame.entries, running: Boolean(frame.live.run) }];
            return current.map((m) => (m.id === frame.conversation ? { ...m, entries: merge(m.entries, frame.entries) } : m));
          });
        } else if (frame.type === "context") {
          setFigure(frame.figure ?? null);
        } else if (frame.type === "notice") {
          setNotice(frame.message);
        } else if (frame.type === "accepted") {
          unconfirmed.current.delete(frame.requestId);
        } else if (frame.type === "forked") {
          onOpenedRef.current(frame.conversation);
        } else if (frame.type === "error") {
          if (frame.requestId) unconfirmed.current.delete(frame.requestId);
          setError(frame.message);
        }
      };
      ws.onclose = () => {
        if (socketRef.current === ws) socketRef.current = null;
        if (disposed) return;
        setConnection("offline");
        timer = setTimeout(connect, BACKOFF[Math.min(attempt++, BACKOFF.length - 1)]);
      };
    };
    connect();
    // Back from the background, a phone's socket is often dead without having said so.
    const wake = () => {
      if (document.visibilityState !== "visible" || disposed) return;
      if (!socketRef.current) {
        clearTimeout(timer);
        attempt = 0;
        connect();
      }
    };
    document.addEventListener("visibilitychange", wake);
    addEventListener("online", wake);
    return () => {
      disposed = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", wake);
      removeEventListener("online", wake);
      socketRef.current?.close();
      socketRef.current = null;
    };
  }, [space, active, loadFamily]);

  const socket: Socket = useMemo(
    () => ({
      send(message) {
        const ws = socketRef.current;
        if (ws && ws.readyState === WebSocket.OPEN) {
          if (message.type === "input" || message.type === "steer") unconfirmed.current.set(message.requestId as string, message);
          ws.send(JSON.stringify(message));
        } else pending.current.push(message);
      },
    }),
    [],
  );

  /** A runtime handler that fails says so, rather than leaving the owner wondering. */
  const saying =
    <A extends unknown[]>(what: string, handler: (...args: A) => Promise<void>) =>
    async (...args: A) => {
      try {
        await handler(...args);
      } catch (error) {
        setError(`${what} failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    };

  const tree = useMemo(() => treeOf(members, active ?? -1, live), [members, active, live]);
  const repository = useMemo(
    () =>
      ExportedMessageRepository.fromBranchableArray(
        tree.nodes.map((n) => ({ message: n.message as ThreadMessageLike, parentId: n.parentId })),
        { headId: tree.head ?? undefined },
      ),
    [tree],
  );
  const adapters = useMemo(() => ({ attachments: attachmentAdapter(space, setError) }), [space]);

  const runtime = useExternalStoreRuntime<ThreadMessageLike>({
    messageRepository: repository,
    isRunning: Boolean(live?.run),
    convertMessage: (message) => message,
    adapters,
    onNew: saying("Sending", async (message: AppendMessage) => {
      socket.send({
        type: "input",
        text: textOf(message),
        attachments: (message.attachments ?? []).map((a) => a.id),
        requestId: requestId(),
      });
    }),
    onEdit: saying("Editing", async (message: AppendMessage) => {
      socket.send({
        type: "edit",
        before: Number(tree.real(String(message.sourceId))),
        text: textOf(message),
        attachments: (message.attachments ?? []).map((a) => a.id),
        requestId: requestId(),
      });
    }),
    onReload: saying("Regenerating", async (parentId: string | null) => {
      if (parentId) socket.send({ type: "reload", before: Number(tree.real(parentId)), requestId: requestId() });
    }),
    onCancel: saying("Stopping", async () => socket.send({ type: "abort" })),
    // Branch switching needs `setMessages` to exist; what was switched to arrives in
    // `unstable_onBranchChange`, as the visible branch's ids.
    setMessages: () => {},
    unstable_onBranchChange: ({ visibleMessageIds }) => {
      // A branch switch: open the member that ends where the chosen branch ends.
      const member = memberEndingWith(members, tree.lastOf, visibleMessageIds.at(-1));
      if (member !== undefined && member !== active) onOpened(member);
    },
  });

  // How many entries the open family has committed: moves on every message and tool result a
  // Turn writes, which is when a file in the Space may have changed.
  const committed = members.reduce((n, m) => n + m.entries.length, 0);
  return { runtime, socket, live, error, connection, clearError: () => setError(undefined), active, committed, figure, notice, clearNotice: () => setNotice(undefined) };
}
