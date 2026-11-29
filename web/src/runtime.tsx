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

function attachmentAdapter(space: string): AttachmentAdapter {
  return {
    accept: "*",
    async add({ file }): Promise<PendingAttachment> {
      const response = await fetch(api(space, `attachments?name=${encodeURIComponent(file.name || "pasted.png")}`), { method: "POST", body: file });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Upload failed");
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
const requestId = () =>
  `${Date.now().toString(36)}-${Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("")}`;

const textOf = (message: AppendMessage) =>
  message.content.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n");

export function useMinervaRuntime(space: string, conversation: number | undefined, onOpened: (id: number) => void) {
  const [members, setMembers] = useState<Member[]>([]);
  const [active, setActive] = useState<number | undefined>(conversation);
  const [live, setLive] = useState<Live | undefined>();
  const [error, setError] = useState<string | undefined>();
  const socketRef = useRef<WebSocket | null>(null);
  const pending = useRef<Record<string, unknown>[]>([]);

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
    if (!space) return;
    if (active) void loadFamily(active);
    const params = new URLSearchParams({ space, ...(active ? { conversation: String(active) } : {}) });
    const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws2?${params}`);
    socketRef.current = ws;
    let id = active;
    ws.onopen = () => {
      for (const message of pending.current.splice(0)) ws.send(JSON.stringify(message));
    };
    ws.onmessage = (event) => {
      const frame = JSON.parse(event.data);
      if (frame.type === "ready") {
        id = frame.conversation;
        if (!active) onOpened(frame.conversation);
      } else if (frame.type === "view") {
        setLive(frame.live);
        setMembers((current) => {
          const known = current.find((m) => m.id === frame.conversation);
          if (!known) return [...current, { id: frame.conversation, entries: frame.entries, running: Boolean(frame.live.run) }];
          return current.map((m) => (m.id === frame.conversation ? { ...m, entries: merge(m.entries, frame.entries) } : m));
        });
      } else if (frame.type === "forked") {
        onOpened(frame.conversation);
      } else if (frame.type === "error") setError(frame.message);
    };
    ws.onclose = () => {
      if (socketRef.current === ws) socketRef.current = null;
    };
    void id;
    return () => ws.close();
  }, [space, active, loadFamily]);

  const socket: Socket = useMemo(
    () => ({
      send(message) {
        const ws = socketRef.current;
        if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
        else pending.current.push(message);
      },
    }),
    [],
  );

  const tree = useMemo(() => treeOf(members, active ?? -1, live), [members, active, live]);
  const repository = useMemo(
    () =>
      ExportedMessageRepository.fromBranchableArray(
        tree.nodes.map((n) => ({ message: n.message as ThreadMessageLike, parentId: n.parentId })),
        { headId: tree.head ?? undefined },
      ),
    [tree],
  );
  const adapters = useMemo(() => ({ attachments: attachmentAdapter(space) }), [space]);

  const runtime = useExternalStoreRuntime<ThreadMessageLike>({
    messageRepository: repository,
    isRunning: Boolean(live?.run),
    convertMessage: (message) => message,
    adapters,
    onNew: async (message) => {
      socket.send({
        type: "input",
        text: textOf(message),
        attachments: (message.attachments ?? []).map((a) => a.id),
        requestId: requestId(),
      });
    },
    onEdit: async (message) => {
      socket.send({
        type: "edit",
        before: Number(message.sourceId),
        text: textOf(message),
        attachments: (message.attachments ?? []).map((a) => a.id),
        requestId: requestId(),
      });
    },
    onReload: async (parentId) => {
      if (parentId) socket.send({ type: "reload", before: Number(parentId), requestId: requestId() });
    },
    onCancel: async () => socket.send({ type: "abort" }),
    // Branch switching needs `setMessages` to exist; what was switched to arrives in
    // `unstable_onBranchChange`, as the visible branch's ids.
    setMessages: () => {},
    unstable_onBranchChange: ({ visibleMessageIds }) => {
      // A branch switch: open the member that ends where the chosen branch ends.
      const member = memberEndingWith(members, tree.lastOf, visibleMessageIds.at(-1));
      if (member !== undefined && member !== active) onOpened(member);
    },
  });

  return { runtime, socket, live, error, clearError: () => setError(undefined), active };
}
