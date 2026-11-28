/**
 * A `WebSocket` that does nothing until the test tells it to.
 *
 * Built for docs/issues/0026, whose whole cause was asynchrony: `close()` marks the
 * socket closed and *queues* the close event rather than firing it, because that is
 * what a real socket does — the state changes now and the listener runs on a later
 * task. A stub that fired `close` synchronously would prove the opposite of what it
 * looks like it proves. `flushCloses()` is when that later task happens, and a test
 * that never calls it is a test where the browser has not caught up yet.
 *
 * Shared rather than copied, because the two things that need it are opposites and
 * have to be told apart by the same instrument: docs/issues/0026 drew every frame
 * twice, docs/issues/0042 throws the drawing away. `test/stream.test.js` drives
 * `ConversationStream` directly; `test/open-conversation.test.js` installs this as
 * `globalThis.WebSocket` under a real boot of `app.js`.
 *
 * `instances` is static and per-process, which is what `node --test` gives each
 * file. Reset it at the top of a test that counts sockets.
 */
export class StubSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;

  /** Every socket ever constructed in the current test. */
  static instances = [];

  constructor(url) {
    this.url = url;
    this.readyState = StubSocket.CONNECTING;
    this.listeners = new Map();
    this.sent = [];
    /** Set when the client asked for the close, rather than the socket dying. */
    this.closedByClient = false;
    this.pendingClose = undefined;
    StubSocket.instances.push(this);
  }

  addEventListener(type, handler) {
    const handlers = this.listeners.get(type) ?? [];
    handlers.push(handler);
    this.listeners.set(type, handlers);
  }

  send(data) {
    this.sent.push(data);
  }

  close(code = 1000) {
    if (this.readyState === StubSocket.CLOSED) return;
    this.readyState = StubSocket.CLOSED;
    this.closedByClient = true;
    this.pendingClose = { code, reason: "", wasClean: true };
  }

  // ── Test-side controls ──────────────────────────────────────────────────────

  emit(type, event) {
    for (const handler of this.listeners.get(type) ?? []) handler(event);
  }

  /** The server accepted the connection. */
  accept() {
    if (this.readyState !== StubSocket.CONNECTING) return;
    this.readyState = StubSocket.OPEN;
    this.emit("open", {});
  }

  /** The server said `ready`, pinning the resolved Conversation. */
  ready(space, sessionFile, isStreaming = false, isCompacting = false) {
    this.emit("message", {
      data: JSON.stringify({ type: "ready", space, sessionFile, isStreaming, isCompacting }),
    });
  }

  /** Accept and say `ready`, resolving the Conversation from what was asked for. */
  serve() {
    const params = new URL(this.url).searchParams;
    this.accept();
    this.ready(params.get("space"), params.get("conversation") ?? "new.jsonl");
  }

  /** One frame from the server. */
  deliver(payload) {
    this.emit("message", { data: JSON.stringify(payload) });
  }

  /** The socket died on its own: a slept phone, a proxy, a restarted server. */
  die(code = 1006) {
    if (this.readyState === StubSocket.CLOSED) return;
    this.readyState = StubSocket.CLOSED;
    this.emit("close", { code, reason: "", wasClean: false });
  }

  get conversation() {
    return new URL(this.url).searchParams.get("conversation");
  }

  get isOpen() {
    return this.readyState === StubSocket.OPEN;
  }
}

/** Run the close listeners a real browser would have run on a later task. */
export function flushCloses() {
  for (const socket of StubSocket.instances) {
    const event = socket.pendingClose;
    if (!event) continue;
    socket.pendingClose = undefined;
    socket.emit("close", event);
  }
}

/** Every socket still open, in construction order. */
export function openSockets() {
  return StubSocket.instances.filter((socket) => socket.isOpen);
}
