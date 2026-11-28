/**
 * WebSocket connection to one Conversation.
 *
 * Reconnects with backoff, because the expected failure is a phone that slept,
 * not a server that died. On every (re)connection the server sends the history
 * snapshot read from disk before attaching to the live stream, so reconnecting
 * is always safe: nothing committed is lost.
 *
 * Known gap: an answer that is mid-flight when the socket drops is only visible
 * again once the message completes and lands in the session file. That is the price
 * of a socket *dropping* — a slept phone, a proxy that gave up. It used to be the
 * price of a click as well: opening the Conversation already on screen ran the
 * whole arrival path and threw a live answer away, which is a defect and is fixed
 * where the decision belongs, in `app.js`'s `openConversation` (docs/issues/0042).
 * This class stays a dumb pipe that opens what it is told to open.
 *
 * **One socket, and only the current one reconnects.** The server broadcasts every
 * event to every attached client, so a stream holding two sockets on one
 * Conversation is a browser told everything twice. `this.socket` is therefore the
 * single source of truth for which connection is live, and a `close` event — which
 * belongs to one socket and arrives on a later task — may only act if its socket is
 * still that one (docs/issues/0026).
 */

const MAX_BACKOFF_MS = 15_000;
/**
 * Give up after this many consecutive failures that never reached `ready`.
 *
 * A Conversation opened without a session file makes the server create a new
 * one, so retrying a connection that dies during startup forever would spawn an
 * unbounded number of agent sessions.
 */
const MAX_FAILED_STARTS = 5;

export class ConversationStream {
  /**
   * @param {object} handlers
   * @param {(entries: unknown[], options?: {prompt?: string}) => void} handlers.onHistory
   * @param {(info: {space: string, sessionFile: string, isStreaming: boolean, isCompacting?: boolean}) => void} handlers.onReady
   * @param {(event: unknown) => void} handlers.onEvent
   * @param {(question: {toolCallId: string, question: string, details?: string, options: unknown[]}) => void} handlers.onQuestion
   * @param {(modules: unknown[]) => void} handlers.onModules
   * @param {(percent: number|undefined) => void} handlers.onContext
   * @param {(info: {title: string, sessionFile: string}) => void} handlers.onTitle
   * @param {() => void} handlers.onDeleted
   * @param {(message: string) => void} handlers.onError
   * @param {(state: "connecting"|"open"|"closed", detail?: object) => void} handlers.onConnectionState
   */
  constructor(handlers) {
    this.handlers = handlers;
    this.socket = undefined;
    this.target = undefined;
    this.attempt = 0;
    /** Consecutive connections that closed before the server said `ready`. */
    this.failedStarts = 0;
    this.reconnectTimer = undefined;
  }

  /** Connect to a Conversation. Omit sessionFile to begin a new one. */
  open(space, sessionFile) {
    this.close();
    this.target = { space, sessionFile };
    this.attempt = 0;
    this.failedStarts = 0;
    this.connect();
  }

  connect() {
    if (!this.target) return;
    // Never two at once. `open()` closes the current socket before this runs, but
    // a reconnect can arrive at any time, and a socket overwritten while open is
    // a socket nothing can reach: still delivering into the same handlers, still
    // attached on the server (docs/issues/0026).
    this.socket?.close();
    const params = new URLSearchParams({ space: this.target.space });
    if (this.target.sessionFile) params.set("conversation", this.target.sessionFile);
    const scheme = location.protocol === "https:" ? "wss" : "ws";

    this.handlers.onConnectionState?.("connecting");
    const socket = new WebSocket(`${scheme}://${location.host}/ws?${params}`);
    this.socket = socket;
    let reachedReady = false;

    socket.addEventListener("open", () => {
      this.attempt = 0;
      this.handlers.onConnectionState?.("open");
    });

    socket.addEventListener("message", (message) => {
      let payload;
      try {
        payload = JSON.parse(message.data);
      } catch {
        return;
      }
      switch (payload.type) {
        case "history":
          this.handlers.onHistory?.(payload.entries, { prompt: payload.prompt });
          break;
        case "ready":
          // Pin the resolved session file so a reconnect rejoins the same
          // Conversation instead of starting another one.
          reachedReady = true;
          this.failedStarts = 0;
          this.target = { space: payload.space, sessionFile: payload.sessionFile };
          this.handlers.onReady?.(payload);
          break;
        case "event":
          this.handlers.onEvent?.(payload.event);
          break;
        case "question":
          this.handlers.onQuestion?.(payload.question);
          break;
        case "context":
          // How full the Conversation's Context is (docs/adr/0025). `percent` is
          // *absent*, not null, when there is no honest figure, and the bar drops the
          // reading rather than drawing a placeholder (docs/issues/0050).
          this.handlers.onContext?.(payload.percent);
          break;
        case "modules":
          // The Space's Modules moved during the Turn that just settled
          // (docs/adr/0018). The whole list rides on the frame, so the shell
          // repaints from it rather than fetching one.
          this.handlers.onModules?.(payload.modules ?? []);
          break;
        case "title":
          // A Conversation was just named (docs/adr/0023). The title rides on the
          // frame but the shell re-lists rather than patching a row from it: the
          // listing is authoritative, and it is the same one fetch every attached
          // device makes, so they all agree.
          this.handlers.onTitle?.({ title: payload.title, sessionFile: payload.sessionFile });
          break;
        case "deleted":
          // The Conversation no longer exists. Stop reconnecting to it: there is
          // nothing to come back to, and a reconnect would start a new one.
          this.close();
          this.handlers.onDeleted?.();
          break;
        case "error":
          this.handlers.onError?.(payload.message);
          break;
      }
    });

    socket.addEventListener("close", (event) => {
      // Only the current connection may reconnect.
      //
      // A `close` event belongs to one socket and arrives on a later task, so by
      // the time it runs this stream may have moved on: `close()` cleared the
      // socket, or `open()` replaced it with the Conversation now on screen.
      // Either way this socket is no longer `this.socket`, and reconnecting it
      // would attach a second socket to a Conversation — which is one browser
      // told everything twice (docs/issues/0026). A socket that died on its own
      // *is* still current, so backoff and `failedStarts` are unaffected.
      if (this.socket !== socket) return;

      // Close codes are the only clue when a connection dies without an error
      // frame: 1006 means the socket died abnormally (server crash, proxy, or
      // the process being restarted), 1011 an unhandled server error.
      const detail = { code: event.code, reason: event.reason, wasClean: event.wasClean };
      this.handlers.onConnectionState?.("closed", detail);

      if (!reachedReady) this.failedStarts += 1;
      if (this.failedStarts >= MAX_FAILED_STARTS) {
        this.handlers.onError?.(
          `connection closed ${this.failedStarts} times before the server was ready` +
            ` (last close code ${event.code}${event.reason ? `: ${event.reason}` : ""}).` +
            ` Giving up; check the server log.`,
        );
        return;
      }

      const delay = Math.min(MAX_BACKOFF_MS, 500 * 2 ** this.attempt++);
      this.reconnectTimer = setTimeout(() => this.connect(), delay);
    });

    socket.addEventListener("error", () => {
      // The error event carries no detail by design; the close event that
      // follows has the code.
      this.handlers.onConnectionState?.("error");
    });
  }

  send(message) {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message));
      return true;
    }
    return false;
  }

  /**
   * Start a turn: say something new at the end of the Conversation.
   *
   * `attachments` are Space-relative paths already uploaded. Paths only: the
   * server decides the media type and whether the Model sees the picture
   * (docs/adr/0014).
   */
  prompt(text, attachments) {
    return this.send({ type: "prompt", text, attachments });
  }

  /**
   * Revert to an earlier point and carry on from `continuation` (docs/issues/0059).
   *
   * One frame, because it is one act: the server moves the Conversation back to
   * `targetId` and continues in the same operation, so no client sees it truncated
   * in between. `continuation` is `{ kind: "message", text, attachments }` — the
   * reverted message's Attachments are Space paths already, so they ride along
   * without being uploaded again.
   */
  revert(targetId, continuation) {
    return this.send({ type: "revert", targetId, continuation });
  }

  steer(text) {
    return this.send({ type: "steer", text });
  }

  abort() {
    return this.send({ type: "abort" });
  }

  /**
   * Ask for a Compaction (docs/issues/0057).
   *
   * Carries nothing, and expects no reply of its own: what comes back is pi's
   * `compaction_start` / `compaction_end` events — broadcast to every attached device,
   * so the other phone shows it too — then a `context` frame with no figure, which is
   * what takes the control off the bar. A refusal arrives as an `error`.
   */
  compact() {
    return this.send({ type: "compact" });
  }

  /**
   * Answer the pending Question.
   *
   * The tool call id goes with it in both directions: the Question belongs to
   * the Conversation, so by the time this lands it may already be resolved, and
   * the server ignores an answer for anything that is not pending.
   */
  answer(toolCallId, answer) {
    return this.send({ type: "answer", toolCallId, answer });
  }

  close() {
    clearTimeout(this.reconnectTimer);
    // Cleared first: the socket's `close` listener asks whether it is still the
    // current connection, and this is the answer.
    const socket = this.socket;
    this.socket = undefined;
    socket?.close();
  }
}
