/**
 * Rendering.
 *
 * Builds the DOM that Odysseus's stylesheet expects, from pi's event stream.
 * The two structures that matter:
 *
 *   .msg.msg-user / .msg.msg-ai  >  .role + .body        — message bubbles
 *   .thinking-section  >  .thinking-header  >  .thinking-header-left
 *                                              .thinking-header-right
 *                                              >  .thinking-elapsed
 *                                                 .thinking-toggle
 *                      +  .thinking-content > .thinking-content-inner
 *                                             >  .thinking-block
 *   .agent-thread  >  .agent-thread-node[.running|.error|.open]
 *                     >  .agent-thread-dot
 *                     +  .agent-thread-header  >  .agent-thread-icon
 *                                                 .agent-thread-elapsed
 *                                                 .agent-thread-tool
 *                                                 .agent-thread-status
 *                                                 .agent-thread-wave
 *                                                 .agent-thread-chevron
 *                     +  .agent-thread-content >  .agent-thread-cmd
 *                                                 details.agent-tool-output
 *
 * Tool activity is always rendered, never hidden — each call is one compact
 * line that expands on tap. Thinking is a panel of its own, so it can never be
 * read as a quieter answer (docs/issues/0013).
 */

import { element } from "./dom.js";
import { renderMarkdown, renderStreamingMarkdown } from "./markdown.js";

const WAVE_FRAMES = ["▁▂▃", "▂▃▄", "▃▄▅", "▄▅▆", "▅▆▇", "▆▅▄", "▅▄▃", "▄▃▂"];

/**
 * Minerva's Question tool.
 *
 * Its calls are never drawn as tool cards: a pending Question comes from
 * Minerva's own `question` message and an answered one from the tool result
 * (docs/adr/0007), so rendering the tool events too would duplicate the card.
 */
const QUESTION_TOOL = "ask_user_question";

/** One-line summary of a tool call, for the collapsed header. */
function summariseArgs(toolName, args = {}) {
  if (typeof args !== "object" || args === null) return "";
  if (args.command) return String(args.command);
  if (args.path) return String(args.path);
  // What a web tool is doing is the URL or the query, not `url="…"`.
  if (args.url) return String(args.url);
  if (args.query) return String(args.query);
  if (args.pattern) return String(args.pattern);
  if (args.file_path) return String(args.file_path);
  const keys = Object.keys(args);
  if (keys.length === 0) return "";
  return keys.map((key) => `${key}=${JSON.stringify(args[key])}`).join(" ");
}

/** Concatenated text of a tool result's content blocks. */
function resultText(result) {
  return (result?.content ?? [])
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("");
}

/**
 * Tool results, keyed by the call they answer: they arrive as their own entries.
 *
 * The **entry id** rides along, because reverting to a Question targets the
 * `toolResult` the owner produced rather than the call that asked
 * (docs/adr/0027), and the card is drawn from the call's block.
 */
function indexResults(entries) {
  const results = new Map();
  for (const entry of entries) {
    if (entry.type === "message" && entry.message.role === "toolResult") {
      results.set(entry.message.toolCallId, { ...entry.message, entryId: entry.id });
    }
  }
  return results;
}

/**
 * Split a Conversation into Turn-runs: one of the owner's messages and
 * everything said in answer to it, keyed by that message's session entry id.
 *
 * Keyed by the *user* entry and not by every entry because the owner's bubble is
 * the only node in the transcript that carries an id at all — one assistant
 * entry can become a thinking panel, a thread of tool cards and several bubbles,
 * and none of them is identifiable afterwards. A run is the grain a Revert works
 * at anyway: it drops one of the owner's messages and everything after it
 * (docs/adr/0011), which is a whole number of runs.
 *
 * Entries before the owner's first message, if a Conversation ever has any, are a
 * run with no id.
 */
function turnRuns(entries) {
  const runs = [];
  for (const entry of entries) {
    const owner = entry.type === "message" && entry.message?.role === "user";
    if (owner || runs.length === 0) {
      runs.push({ entryId: owner ? entry.id : undefined, message: owner ? entry.message : undefined, entries: [] });
    }
    runs.at(-1).entries.push(entry);
  }
  return runs;
}

/** Text of a message whose content is a string or an array of blocks. */
function messageText(message) {
  if (typeof message?.content === "string") return message.content;
  if (!Array.isArray(message?.content)) return "";
  return message.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("");
}

/**
 * What the owner typed, and the Attachments that rode with it, from one message.
 *
 * `sendPrompt` appends `describeAttachments`' note to the message text, so the
 * file's text is what the owner typed *plus* a block naming each Space path. A
 * Revert has to undo that split: the Composer gets the words back, and the paths
 * come back as chips (docs/issues/0059). Parsed rather than read from the entry
 * because the note is all the session file keeps — pi has no place for an
 * Attachment of its own (docs/adr/0014).
 */
export function splitAttachmentNote(text) {
  const marker = "Attached to this message:";
  const at = (text ?? "").lastIndexOf(`${marker}\n`);
  if (at < 0) return { text: text ?? "", attachments: [] };
  const lines = text.slice(at + marker.length + 1).split("\n");
  const attachments = [];
  for (const line of lines) {
    // `- path (size, media type, why)`: the path is everything before the facts,
    // and a path may contain spaces.
    const match = /^- (.+?) \(/.exec(line);
    if (!match) return { text: text ?? "", attachments: [] };
    attachments.push(match[1]);
  }
  if (attachments.length === 0) return { text: text ?? "", attachments: [] };
  return { text: text.slice(0, at).trimEnd(), attachments };
}

/**
 * One content block of the Model's message as it stands, by index.
 *
 * The source of truth for a streaming block (docs/adr/0017). `undefined` means
 * the accumulation has nothing to say about this index — a provider that streams
 * deltas without populating `partial` — and the caller leaves what is on screen
 * alone rather than inventing text for it.
 */
function accumulated(partial, index) {
  const block = partial?.content?.[index];
  if (!block) return undefined;
  return block.type === "thinking" ? block.thinking : block.text;
}

/** `HH:MM`, local time, from a session entry's ISO timestamp or a number. */
function formatClock(value) {
  const when = value === undefined ? new Date() : new Date(value);
  if (Number.isNaN(when.getTime())) return "";
  return `${String(when.getHours()).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")}`;
}

/**
 * Put text on the clipboard.
 *
 * `navigator.clipboard` exists only in a secure context, and Minerva is
 * regularly reached over plain HTTP on a tailnet or on loopback, so the
 * deprecated `execCommand` path is the one that actually runs there.
 */
async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through: a denied permission is not a reason to give up.
  }
  const staging = document.createElement("textarea");
  staging.value = text;
  staging.setAttribute("readonly", "");
  staging.style.cssText = "position:fixed;top:-1000px;opacity:0";
  document.body.append(staging);
  staging.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    staging.remove();
  }
}

function formatElapsed(ms) {
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  return `${Math.floor(seconds / 60)}m ${Math.floor(seconds % 60)}s`;
}

export class ChatRenderer {
  /**
   * @param {HTMLElement} history the .chat-history container
   * @param {{schedule?: (callback: () => void) => void}} [options]
   *   `schedule` runs a callback once, before the next paint. Injected so a test
   *   can pass an immediate one and keep asserting scroll position synchronously:
   *   what a test pins is the policy — follow the tail, never drag a reader back —
   *   and it should stay silent about which frame that happens in.
   */
  constructor(history, { schedule = (callback) => requestAnimationFrame(callback) } = {}) {
    this.history = history;
    this.schedule = schedule;
    /**
     * Whether the transcript is following its tail.
     *
     * **Remembered, not measured** — see `append`. Starts true: a Conversation
     * opens at its last message.
     */
    this.following = true;
    /**
     * How long each thinking block took, keyed by its text.
     *
     * Outlives `reset()` on purpose. A duration is only ever measured live, so a
     * panel rebuilt from the session file has nothing to put in its header
     * without this. A settled Turn no longer rebuilds anything
     * (docs/issues/0043): what is left is the snapshot the server pushes after a
     * Revert, and the fallback repaint when a patch cannot be reconciled — both of
     * which redraw panels the owner watched being measured a moment ago.
     */
    this.thinkingDurations = new Map();
    this.reset();
  }

  reset() {
    this.history.replaceChildren();
    // An empty transcript is at its tail, whatever the owner had scrolled to before.
    this.following = true;
    /** Streaming assistant content blocks, keyed by contentIndex. */
    this.blocks = new Map();
    /** Live tool nodes, keyed by toolCallId. */
    this.toolNodes = new Map();
    /** Question cards on screen, keyed by toolCallId. */
    this.questionCards = new Map();
    /**
     * Answered Question cards drawn live, keyed by toolCallId.
     *
     * A card that resolved while the owner watched has no session entry id, so it has
     * no Revert control until the file names it — the same problem the owner's own
     * bubbles have (docs/issues/0043), solved the same way, in `adoptQuestionCards`.
     */
    this.unnamedQuestionCards = new Map();
    this.thread = undefined;
    this.stopTickers();
  }

  /**
   * Wire up the per-message and per-Question Revert controls.
   *
   * Only entries read back from the session file can carry one: the control names an
   * entry id, and anything drawn live has none until the transcript is read again.
   */
  setMessageControls({ onRevert, onRevertQuestion }) {
    this.controls = { onRevert, onRevertQuestion };
  }

  /**
   * Enable or disable every per-message control, with the reason shown on the
   * button. Reverting is impossible while the agent is working — pi refuses tree
   * navigation mid-stream — and a disabled button that does not say why is
   * indistinguishable from a broken one.
   */
  setControlsEnabled(enabled, reason = "") {
    this.controlsEnabled = enabled;
    this.controlsReason = reason;
    for (const button of this.history.querySelectorAll(".msg-action-btn")) {
      button.disabled = !enabled;
      button.title = enabled ? button.dataset.title : reason;
    }
  }

  stopTickers() {
    for (const timer of this.tickers ?? []) clearInterval(timer);
    this.tickers = [];
  }

  // ── Scrolling ──────────────────────────────────────────────────────────────

  /**
   * True when the owner is reading the tail, so new content should follow.
   *
   * Reads layout, so it is only called from somewhere layout is already current: a
   * `scroll` handler, via `noteScroll`. **Do not call this from `append` or from a
   * stream delta.** That is what made arriving at a long Conversation take
   * seconds — see `append`.
   */
  isAtBottom() {
    const slack = 80;
    return this.history.scrollHeight - this.history.scrollTop - this.history.clientHeight < slack;
  }

  /**
   * The transcript was scrolled: remember whether it is still at its tail.
   *
   * The Shell calls this from its `scroll` listener. Our own `scrollToBottom`
   * provokes one too, which is how following is restored after content is added.
   */
  noteScroll() {
    this.following = this.isAtBottom();
  }

  /**
   * Add a node to the transcript, and settle the scroll **once**, later.
   *
   * This used to read `scrollHeight` (through `isAtBottom`), write `scrollTop`, and
   * then call `onContentChange`, which read layout again and did a
   * `getBoundingClientRect` on top. `renderHistory` appends every node of the
   * Conversation one at a time, so that was two or three forced synchronous layouts
   * of a document getting longer with every one of them — quadratic in the length of
   * the Conversation, and seconds of it on a transcript of a few hundred nodes.
   *
   * So nothing here touches layout. Whether the transcript is following its tail is
   * *remembered* (`following`, updated by `noteScroll` from the `scroll` event,
   * where a layout read is free because layout is already current), and the scroll
   * and the scroll-button repaint are coalesced into one frame however many nodes
   * were added. Four hundred appends cost one layout.
   *
   * The same mechanism serves streaming, which was reading layout on every delta,
   * and `patchHistory`. None of them has to know it is being batched, so there is no
   * bulk mode and no second drawing path to drift.
   */
  append(node) {
    this.history.append(node);
    this.settleScroll();
    return node;
  }

  /**
   * Follow the tail and repaint the scroll button, once, before the next paint.
   *
   * Idempotent within a frame: the pending flag is what turns a burst of appends
   * into one layout. If the owner scrolls up in between, `noteScroll` has already
   * run and the frame leaves them where they are.
   */
  settleScroll() {
    if (this.scrollPending) return;
    this.scrollPending = true;
    this.schedule(() => {
      this.scrollPending = false;
      if (this.following) this.scrollToBottom();
      // Appending fires no scroll event when the transcript was already at its tail,
      // so anything watching how far it is from that tail has to be told.
      this.onContentChange?.();
    });
  }

  scrollToBottom() {
    this.history.scrollTop = this.history.scrollHeight;
    this.following = true;
  }

  // ── Bubbles ────────────────────────────────────────────────────────────────

  /**
   * The owner's message.
   *
   * `timestamp` is the session entry's; a bubble drawn from what was just typed
   * has none yet and is stamped with the clock, which is the same minute.
   */
  userBubble(text, entryId, timestamp) {
    const bubble = element("div", "msg msg-user");
    // The owner's Markdown is rendered too, by the same escape-first renderer:
    // a message that reads as Markdown everywhere else should not be the one
    // place it stays literal. `text` is carried to Revert unchanged below, so the
    // composer gets what was typed and never what was drawn.
    const body = element("div", "body");
    body.innerHTML = renderMarkdown(text ?? "");
    bubble.append(body);
    if (entryId) bubble.dataset.entryId = entryId;
    // The owner's bubbles carry no role line, so their time goes in the footer
    // (docs/issues/0009).
    const footer = element("div", "msg-footer");
    footer.append(element("span", "timestamp", formatClock(timestamp)));
    if (entryId) {
      const actions = this.revertAction(entryId, text);
      if (actions) footer.append(actions);
    }
    bubble.append(footer);
    return this.append(bubble);
  }

  /**
   * Revert, in the message footer.
   *
   * The only control here, and the only way a Conversation moves back to an
   * earlier point (`CONTEXT.md` **Revert**): reverting drops this message and
   * everything after it, and the Conversation carries on from the new text.
   * Sending the text back unchanged retries the turn.
   */
  revertAction(entryId, text) {
    if (!this.controls) return undefined;
    const actions = element("div", "msg-actions");

    const button = (className, glyph, title, action, onClick) => {
      const node = element("button", `msg-action-btn ${className}`, glyph);
      node.type = "button";
      node.dataset.action = action;
      node.dataset.title = title;
      node.title = this.controlsEnabled === false ? this.controlsReason : title;
      node.disabled = this.controlsEnabled === false;
      node.setAttribute("aria-label", title);
      node.addEventListener("click", (event) => {
        event.stopPropagation();
        onClick();
      });
      return node;
    };

    actions.append(
      button(
        "footer-copy-btn",
        "✎",
        "Revert to this message — drops it and everything after it, then sends your new text",
        "revert",
        () => {
          const { text: typed, attachments } = splitAttachmentNote(text);
          this.controls.onRevert?.(entryId, typed, attachments);
        },
      ),
    );
    return actions;
  }

  /**
   * Copy, in the footer of Minerva's messages only.
   *
   * Reads the body when tapped rather than closing over the text, so a bubble
   * still streaming copies what it has, and Markdown-rendered output copies as
   * text and not as HTML. Never disabled by `setControlsEnabled`: copying does
   * not touch the session tree, so it is fine mid-turn.
   */
  copyAction(body) {
    const actions = element("div", "msg-actions");
    const title = "Copy this message";
    const node = element("button", "footer-copy-btn", "⧉");
    node.type = "button";
    node.dataset.action = "copy";
    node.title = title;
    node.setAttribute("aria-label", title);
    node.addEventListener("click", async (event) => {
      event.stopPropagation();
      const done = await copyText(body.textContent ?? "");
      node.textContent = done ? "✓" : "✗";
      node.title = done ? "Copied" : "Could not copy — select the text instead";
      setTimeout(() => {
        node.textContent = "⧉";
        node.title = title;
      }, 1200);
    });
    actions.append(node);
    return actions;
  }

  /**
   * Mark what a Revert in progress would throw away: this message and everything
   * after it. Nothing has been asked of the server at this point.
   */
  markDiscarding(entryId) {
    this.clearDiscarding();
    let discarding = false;
    for (const node of this.history.children) {
      if (node.dataset?.entryId === entryId) discarding = true;
      if (discarding) node.classList.add("minerva-discarding");
    }
  }

  /**
   * The same, from the entry *after* this one.
   *
   * What reverting to a Question drops: the Question itself survives its own Revert
   * — only the answer and what followed leave (docs/adr/0027) — so the card being
   * answered again must not be dimmed along with them.
   */
  markDiscardingAfter(entryId) {
    this.clearDiscarding();
    let discarding = false;
    for (const node of this.history.children) {
      if (discarding) node.classList.add("minerva-discarding");
      if (node.dataset?.entryId === entryId) discarding = true;
    }
  }

  clearDiscarding() {
    for (const node of this.history.querySelectorAll(".minerva-discarding")) {
      node.classList.remove("minerva-discarding");
    }
  }

  /** An assistant bubble. `variant` adds a Minerva-only class such as error. */
  assistantBubble(variant = "", timestamp) {
    const bubble = element("div", `msg msg-ai${variant ? ` ${variant}` : ""}`);
    const role = element("div", "role", "Minerva");
    role.append(element("span", "role-timestamp", formatClock(timestamp)));
    const body = element("div", "body");
    const footer = element("div", "msg-footer");
    footer.append(this.copyAction(body));
    bubble.append(role, body, footer);
    return this.append(bubble);
  }

  // ── Thinking ───────────────────────────────────────────────────────────────

  /**
   * The panel adjacent thinking blocks share.
   *
   * Reused only while a panel is the last thing in the transcript: several
   * thinking deltas around one reply are one train of thought and belong
   * together, but a tool card between two blocks changes what the second one
   * means, so that is two panels (docs/issues/0013).
   */
  thinkingPanel() {
    const last = this.history.lastElementChild;
    if (last?.classList.contains("thinking-section")) return last;

    const panel = element("div", "thinking-section");
    panel.dataset.elapsedMs = "0";

    const header = element("div", "thinking-header");
    const left = element("div", "thinking-header-left");
    left.append(element("span", "thinking-icon", "✻"), element("span", "", "Thinking"));
    const right = element("div", "thinking-header-right");
    right.append(element("span", "thinking-elapsed", ""), element("span", "thinking-toggle"));
    header.append(left, right);

    const content = element("div", "thinking-content");
    content.append(element("div", "thinking-content-inner"));
    panel.append(header, content);
    header.addEventListener("click", () => this.expandPanel(panel, !this.panelExpanded(panel)));

    return this.append(panel);
  }

  panelExpanded(panel) {
    return panel.querySelector(".thinking-content").classList.contains("expanded");
  }

  /** Open or close a panel; the chevron carries the state. */
  expandPanel(panel, expanded) {
    panel.querySelector(".thinking-content").classList.toggle("expanded", expanded);
    panel.querySelector(".thinking-toggle").classList.toggle("expanded", expanded);
  }

  /**
   * One thinking block, in the panel it belongs to.
   *
   * A live block starts expanded, because the stream is the main sign that
   * anything is happening. Collapsed is the resting state, so a block read back
   * from history arrives closed.
   */
  thinkingBlock(text, { live }) {
    const panel = this.thinkingPanel();
    const body = element("div", "thinking-block", text);
    panel.querySelector(".thinking-content-inner").append(body);
    if (live) this.expandPanel(panel, true);
    return { panel, body };
  }

  /** Add a block's duration to its panel's total, shown on the header. */
  addThinkingElapsed(panel, ms) {
    const total = Number(panel.dataset.elapsedMs) + ms;
    panel.dataset.elapsedMs = String(total);
    panel.querySelector(".thinking-elapsed").textContent = formatElapsed(total);
  }

  // ── Tool timeline ──────────────────────────────────────────────────────────

  /** The thread for the current turn, created on first tool call. */
  currentThread() {
    if (this.thread?.isConnected) return this.thread;
    const thread = element("div", "agent-thread streaming");
    if (this.history.lastElementChild) thread.classList.add("has-top");
    this.thread = this.append(thread);
    return thread;
  }

  toolStart(toolCallId, toolName, args) {
    const node = element("div", "agent-thread-node running");

    const header = element("div", "agent-thread-header");
    const icon = element("span", "agent-thread-icon", "▶");
    const elapsed = element("span", "agent-thread-elapsed", "");
    const tool = element("span", "agent-thread-tool", toolName);
    const status = element("span", "agent-thread-status", summariseArgs(toolName, args));
    const wave = element("span", "agent-thread-wave", WAVE_FRAMES[0]);
    const chevron = element("span", "agent-thread-chevron", "›");
    header.append(icon, elapsed, tool, status, wave, chevron);

    const content = element("div", "agent-thread-content");
    if (args?.command) content.append(element("div", "agent-thread-cmd", String(args.command)));
    const details = element("details", "agent-tool-output");
    details.append(element("summary", "", "output"));
    const output = element("pre", "", "");
    details.append(output);
    content.append(details);

    node.append(element("div", "agent-thread-dot"), header, content);
    header.addEventListener("click", () => node.classList.toggle("open"));

    this.currentThread().append(node);
    this.settleScroll();

    // Elapsed counter and the wave both stop at tool end.
    const startedAt = Date.now();
    let frame = 0;
    const ticker = setInterval(() => {
      elapsed.textContent = formatElapsed(Date.now() - startedAt);
      frame = (frame + 1) % WAVE_FRAMES.length;
      wave.textContent = WAVE_FRAMES[frame];
    }, 100);
    this.tickers.push(ticker);

    this.toolNodes.set(toolCallId, { node, icon, output, wave, ticker, startedAt, elapsed });
  }

  toolUpdate(toolCallId, partialResult) {
    const entry = this.toolNodes.get(toolCallId);
    if (!entry) return;
    // partialResult carries accumulated output, not a delta: replace it.
    entry.output.textContent = resultText(partialResult);
  }

  toolEnd(toolCallId, result, isError) {
    const entry = this.toolNodes.get(toolCallId);
    if (!entry) return;
    clearInterval(entry.ticker);
    entry.output.textContent = resultText(result);
    entry.elapsed.textContent = formatElapsed(Date.now() - entry.startedAt);
    entry.wave.remove();
    entry.node.classList.remove("running");
    if (isError) entry.node.classList.add("error");
    entry.icon.textContent = isError ? "✗" : "✓";
    this.toolNodes.delete(toolCallId);
  }

  /** A completed tool call read back from history, collapsed and inert. */
  historicTool(toolName, args, result, isError) {
    const node = element("div", `agent-thread-node${isError ? " error" : ""}`);
    const header = element("div", "agent-thread-header");
    header.append(
      element("span", "agent-thread-icon", isError ? "✗" : "✓"),
      element("span", "agent-thread-tool", toolName),
      element("span", "agent-thread-status", summariseArgs(toolName, args)),
      element("span", "agent-thread-chevron", "›"),
    );
    const content = element("div", "agent-thread-content");
    if (args?.command) content.append(element("div", "agent-thread-cmd", String(args.command)));
    if (result !== undefined) {
      const details = element("details", "agent-tool-output");
      details.append(element("summary", "", "output"), element("pre", "", result));
      content.append(details);
    }
    node.append(element("div", "agent-thread-dot"), header, content);
    header.addEventListener("click", () => node.classList.toggle("open"));
    this.currentThread().append(node);
  }

  // ── Questions ──────────────────────────────────────────────────────────────

  /**
   * The card for a Question waiting on the owner.
   *
   * `onAnswer` is handed one of `{kind:"option",index}`, `{kind:"text",text}` or
   * `{kind:"dismiss"}`; the card locks itself as soon as it has sent one, since
   * the Conversation owns the Question and the first answer anywhere wins.
   * Announcing the same Question twice (a reconnect, a second attach) reuses the
   * card already on screen rather than stacking another.
   */
  pendingQuestion(question, onAnswer) {
    const existing = this.questionCards.get(question.toolCallId);
    if (existing?.isConnected) return existing;

    const card = this.questionCardNode(question, onAnswer);
    this.questionCards.set(question.toolCallId, card);
    return this.append(card);
  }

  /**
   * A settled Question, presented again so the owner can answer it differently
   * (docs/issues/0060).
   *
   * The same card as a live pending Question — the same options, the same free-text
   * box, the same dismiss — because it is the same act: answering. What it adds is the
   * warning and `Cancel`, **on the card** rather than in the Composer strip: the commit
   * happens here, possibly a long way up the transcript, and a warning the owner can
   * commit past while it is off-screen is the failure that put the message warning
   * inline in the first place (docs/issues/0004).
   *
   * Returned unattached: the caller replaces the answered card with it, and puts that
   * card back if the owner cancels. Nothing is sent until an answer is given.
   */
  revertingQuestion(result, { warning, onAnswer, onCancel }) {
    const question = {
      toolCallId: undefined,
      question: result?.question ?? "(question)",
      details: result?.details,
      options: result?.options ?? [],
    };
    return this.questionCardNode(question, onAnswer, { warning, onCancel });
  }

  /**
   * The Question card itself, live or re-presented, built once.
   *
   * One builder because two would be two cards drifting apart, and the whole claim of
   * docs/issues/0060 is that a re-presented Question is indistinguishable from one
   * being asked for the first time.
   */
  questionCardNode(question, onAnswer, { warning, onCancel } = {}) {
    const card = element("div", "ask-user-card minerva-question");
    const head = element("div", "ask-user-head");
    const dismiss = element("button", "modal-close ask-user-close");
    dismiss.type = "button";
    dismiss.title = "Dismiss — Minerva carries on without an answer";
    dismiss.setAttribute("aria-label", "Dismiss question");
    head.append(dismiss);
    card.append(head, element("div", "ask-user-question", question.question));
    if (question.details) card.append(element("div", "minerva-ask-details", question.details));

    const controls = [dismiss];
    let sent = false;
    const answer = (value) => {
      // One answer per card, guarded here and not only by `disabled`: the first
      // answer anywhere wins, so a second tap must not reach the socket.
      if (sent) return;
      sent = true;
      // Locked rather than removed: the answered card replaces it when the tool
      // result arrives, which is also how another device's answer lands here.
      for (const control of controls) control.disabled = true;
      card.classList.add("minerva-question-sent");
      onAnswer(value);
    };
    dismiss.addEventListener("click", () => answer({ kind: "dismiss" }));

    const options = question.options ?? [];
    if (options.length > 0) {
      const list = element("div", "ask-user-options");
      options.forEach((option, index) => {
        const button = element("button", "ask-user-option");
        button.type = "button";
        button.append(element("span", "ask-user-option-label", option.label));
        if (option.description) {
          button.append(element("span", "ask-user-option-desc", option.description));
        }
        button.addEventListener("click", () => answer({ kind: "option", index: index + 1 }));
        controls.push(button);
        list.append(button);
      });
      card.append(list);
    }

    // Free text is always available: with options present this is "Other".
    const other = element("div", "ask-user-other");
    const input = element("input", "styled-prompt-input ask-user-other-input");
    input.type = "text";
    input.placeholder = options.length > 0 ? "Or answer in your own words…" : "Your answer…";
    const send = element("button", "confirm-btn confirm-btn-primary ask-user-other-send", "Send");
    send.type = "button";
    const sendText = () => {
      const text = input.value.trim();
      if (text) answer({ kind: "text", text });
    };
    send.addEventListener("click", sendText);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        sendText();
      }
    });
    controls.push(input, send);
    other.append(input, send);
    card.append(other);

    if (warning || onCancel) {
      const strip = element("div", "minerva-question-warning");
      if (warning) strip.append(element("span", "minerva-question-warning-text", warning));
      if (onCancel) {
        const cancel = element("button", "confirm-btn minerva-question-cancel", "Cancel");
        cancel.type = "button";
        cancel.dataset.action = "cancel-revert-question";
        cancel.addEventListener("click", () => onCancel());
        controls.push(cancel);
        strip.append(cancel);
      }
      card.append(strip);
    }

    return card;
  }

  /**
   * Replace a pending card with the static record of how the Question ended.
   *
   * Called for every attached client, including the one that did not answer.
   */
  resolveQuestion(toolCallId, result) {
    const card = this.answeredQuestion(result);
    const pending = this.questionCards.get(toolCallId);
    this.questionCards.delete(toolCallId);
    // Drawn live, so there is no entry id yet and no Revert control on it. Named
    // when the file is read back, in `adoptQuestionCards`.
    this.unnamedQuestionCards.set(toolCallId, card);
    if (pending?.isConnected) {
      pending.replaceWith(card);
      return card;
    }
    return this.append(card);
  }

  /**
   * Give the Question cards drawn live the session entries they turned out to be,
   * which is what gives them their Revert control (docs/issues/0060).
   *
   * The same asymmetry as `adoptBubble`, for the same reason and matched more safely:
   * a card knows its `toolCallId`, so this is a lookup rather than a guess by
   * position.
   */
  adoptQuestionCards(entries) {
    if (this.unnamedQuestionCards.size === 0) return;
    for (const entry of entries) {
      if (entry.type !== "message" || entry.message.role !== "toolResult") continue;
      if (entry.message.toolName !== QUESTION_TOOL) continue;
      const card = this.unnamedQuestionCards.get(entry.message.toolCallId);
      if (!card) continue;
      this.unnamedQuestionCards.delete(entry.message.toolCallId);
      if (!card.isConnected || card.querySelector(".minerva-question-footer")) continue;
      card.dataset.entryId = entry.id;
      const footer = this.revertQuestionAction(entry.id, entry.message.details);
      if (footer) card.append(footer);
    }
  }

  /** A Question read back from its tool result: the question and the answer. */
  answeredQuestion(result, entryId) {
    const card = element("div", "ask-user-card minerva-question minerva-answered");
    card.append(element("div", "ask-user-question", result?.question ?? "(question)"));
    if (result?.details) card.append(element("div", "minerva-ask-details", result.details));

    if (result?.status === "answered" && result.answer) {
      const list = element("div", "ask-user-options");
      const chosen = element("button", "ask-user-option minerva-chosen");
      chosen.type = "button";
      chosen.disabled = true;
      chosen.append(element("span", "ask-user-option-label", result.answer.label || "(empty answer)"));
      list.append(chosen);
      card.append(list);
    } else {
      card.append(
        element(
          "div",
          "minerva-ask-details minerva-unanswered",
          result?.message ?? "Unanswered — Minerva carried on without an answer.",
        ),
      );
    }

    const footer = this.revertQuestionAction(entryId, result);
    if (footer) {
      // The id of the `toolResult`, which is what a Revert to this Question names
      // (docs/adr/0027) — and what the shell finds the card by.
      card.dataset.entryId = entryId;
      card.append(footer);
    }
    return card;
  }

  /**
   * Revert, in the footer of a settled Question card (docs/issues/0060).
   *
   * The same word as on a message, because it is the same act: the Conversation moves
   * back to a point where it was waiting on the owner and carries on from what they
   * say this time (`CONTEXT.md` **Revert**). **Any** settled Question qualifies —
   * answered, dismissed, cancelled by Stop, or closed by a restart — and a Question
   * still pending has no control at all, because answering it is not reverting.
   */
  revertQuestionAction(entryId, result) {
    if (!entryId || !this.controls?.onRevertQuestion) return undefined;
    const footer = element("div", "minerva-question-footer");
    const title = "Revert to this question — drops your answer and everything after it, then answers it again";
    const button = element("button", "msg-action-btn footer-copy-btn", "✎");
    button.type = "button";
    button.dataset.action = "revert-question";
    button.dataset.title = title;
    button.title = this.controlsEnabled === false ? this.controlsReason : title;
    button.disabled = this.controlsEnabled === false;
    button.setAttribute("aria-label", title);
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      this.controls.onRevertQuestion?.(entryId, result);
    });
    footer.append(button);
    return footer;
  }

  endTurn() {
    this.thread?.classList.remove("streaming");
    this.thread = undefined;
    for (const [toolCallId] of this.toolNodes) this.toolEnd(toolCallId, undefined, false);
    for (const block of this.blocks.values()) this.finaliseBlock(block);
    this.blocks = new Map();
  }

  // ── History from disk ──────────────────────────────────────────────────────

  /**
   * Render a Conversation read back from its session file, from nothing.
   *
   * The snapshot is already the current branch, root to leaf: the server walks
   * the session tree and sends only that path. Everything given is rendered, in
   * order, including entries from before a compaction.
   *
   * This is what arriving at a Conversation draws, and what a snapshot pushed
   * after a Revert draws. It is no longer what a settled Turn draws — that is
   * `patchHistory` (docs/issues/0043) — but it stays its fallback, so a
   * transcript that cannot be reconciled with the file still ends up showing the
   * file.
   */
  renderHistory(entries) {
    this.reset();
    this.renderEntries(entries, indexResults(entries));
    this.scrollToBottom();
  }

  /**
   * Reconcile the transcript with the Conversation as the session file now has
   * it, keeping every node that has not moved (docs/issues/0043).
   *
   * Called when a Turn settles, for one narrow reason: the bubbles drawn from
   * what the owner just typed carry no session entry id, so they have no Revert
   * control until the file names them. Everything else on screen is already
   * right — a live block is painted from the Model's own accumulated message
   * (docs/adr/0017) and closes into the same Markdown the file would render — so
   * it is left alone, nodes and all: an expanded thinking panel stays expanded, a
   * measured duration stays measured, and a selection inside the reply being read
   * survives.
   *
   * Returns `false` when the two cannot be reconciled, and the caller repaints.
   * It may have changed the DOM before deciding that; the repaint starts from
   * `reset()`, so a half-applied patch is not a state anything can observe.
   */
  patchHistory(entries) {
    // Question cards drawn live gain their entry ids here, whatever happens to the
    // bubbles below: a card is matched by `toolCallId`, so nothing about it depends
    // on the reconciliation succeeding.
    this.adoptQuestionCards(entries);
    const wanted = turnRuns(entries);
    const drawn = this.drawnRuns();

    // A run drawn from the file carries its id, and the runs of the Turn that has
    // just settled carry none. Unkeyed runs can therefore only be at the end; one
    // in the middle means the transcript is not what this function thinks it is.
    const firstLive = drawn.findIndex((run) => run.bubble && !run.entryId);
    if (firstLive >= 0 && drawn.slice(firstLive).some((run) => run.entryId)) return false;

    let w = 0;
    let d = 0;
    if (drawn[0] && !drawn[0].bubble) {
      // Whatever precedes the owner's first message: notices this client drew,
      // and the file's own preamble if it has one. Left where it is — it is
      // already on screen and nothing about it can have moved.
      d = 1;
      if (wanted[0] && !wanted[0].entryId) w = 1;
    } else if (wanted[0] && !wanted[0].entryId) {
      // The file starts with something no bubble on screen accounts for.
      return false;
    }

    let dropped = false;
    while (d < drawn.length && drawn[d].entryId) {
      const found = wanted.findIndex((run, index) => index >= w && run.entryId === drawn[d].entryId);
      // Not in the file any more: a Revert dropped this message, so it and
      // everything after it leave the transcript too (docs/adr/0011,
      // docs/issues/0021).
      if (found < 0) {
        dropped = true;
        break;
      }
      // The file has a Turn between two that are on screen. Nothing here can
      // insert one, so this is the repaint's case.
      if (found > w) return false;
      w = found + 1;
      d += 1;
    }

    if (dropped) {
      for (const stale of drawn.slice(d)) for (const node of stale.nodes) node.remove();
      this.thread = undefined;
    } else {
      for (; d < drawn.length; d += 1) {
        const run = wanted[w];
        // A bubble with no id and no entry left to name it: the owner's message
        // is not in the file yet, so there is nothing to adopt and guessing would
        // give Revert the wrong entry.
        if (!run?.entryId) return false;
        this.adoptBubble(drawn[d].bubble, run);
        w += 1;
      }
    }

    // What the file has and the screen does not: a Turn another device sent, or
    // the Turn that replaced the ones a Revert dropped.
    const rest = wanted.slice(w).flatMap((run) => run.entries);
    if (rest.length > 0) this.renderEntries(rest, indexResults(entries));
    return true;
  }

  /**
   * The transcript split into Turn-runs the way `turnRuns` splits the file: a
   * user bubble and every node drawn after it.
   */
  drawnRuns() {
    const runs = [];
    for (const node of this.history.children) {
      const bubble = node.classList.contains("msg-user");
      if (bubble || runs.length === 0) {
        runs.push({
          entryId: bubble ? node.dataset.entryId : undefined,
          bubble: bubble ? node : undefined,
          nodes: [],
        });
      }
      runs.at(-1).nodes.push(node);
    }
    return runs;
  }

  /**
   * Give a bubble drawn from what was just typed the session entry it turned out
   * to be, which is what gives it its Revert control.
   *
   * The asymmetry is worth stating rather than discovering: everything else in
   * this reconciliation is matched by id, and these are matched by *position*,
   * because the bubbles with no id are the last runs on screen and the entries
   * with no bubble are the last user entries in the file, in the same order. A
   * steered Turn is why there can be more than one.
   *
   * The text handed to Revert is the file's, not the bubble's: a message sent with
   * an Attachment was drawn with a line naming the file, and the composer must
   * get what pi holds.
   */
  adoptBubble(bubble, run) {
    bubble.dataset.entryId = run.entryId;
    const footer = bubble.querySelector(".msg-footer");
    if (!footer || footer.querySelector(".msg-actions")) return;
    const actions = this.revertAction(run.entryId, messageText(run.message));
    if (actions) footer.append(actions);
  }

  /** Draw entries in order, onto whatever is already in the transcript. */
  renderEntries(entries, results) {
    for (const entry of entries) {
      if (entry.type === "compaction") {
        this.append(element("div", "chat-meta", "— context compacted —"));
        continue;
      }
      if (entry.type !== "message") continue;
      const message = entry.message;

      if (message.role === "user") {
        this.userBubble(messageText(message), entry.id, entry.timestamp);
        this.thread = undefined;
        continue;
      }

      if (message.role !== "assistant") continue;

      if (typeof message.content === "string") {
        if (message.content.trim()) this.assistantText(message.content, entry.timestamp);
        continue;
      }

      // In block order, not text-first: a live turn streams thinking before its
      // reply, and a Conversation read back must not reorder what was watched
      // arriving.
      for (const block of message.content ?? []) {
        if (block.type === "text" && block.text?.trim()) {
          this.assistantText(block.text, entry.timestamp);
        }
        if (block.type === "thinking" && block.thinking) {
          const { panel } = this.thinkingBlock(block.thinking, { live: false });
          const took = this.thinkingDurations.get(block.thinking.trim());
          if (took !== undefined) this.addThinkingElapsed(panel, took);
        }
        if (block.type === "toolCall") {
          const result = results.get(block.id);
          // A Question is a card, not a tool card, even in history. One with no
          // result yet is either pending on a live agent — the `question`
          // message draws that card — or dangling, and repaired on open.
          if (block.name === QUESTION_TOOL) {
            // The result's own entry is the Revert target, not this call
            // (docs/adr/0027): the Question survives, the answer does not.
            if (result) this.append(this.answeredQuestion(result.details, result.entryId));
            this.thread = undefined;
            continue;
          }
          this.historicTool(
            block.name,
            block.arguments,
            result ? resultText(result) : undefined,
            result?.isError ?? false,
          );
        }
      }
    }
  }

  /** A settled assistant bubble, rendered as Markdown. */
  assistantText(text, timestamp) {
    const bubble = this.assistantBubble("", timestamp);
    bubble.querySelector(".body").innerHTML = renderMarkdown(text);
    return bubble;
  }

  // ── Live events ────────────────────────────────────────────────────────────

  handleEvent(event) {
    switch (event.type) {
      case "message_start":
        // The live blocks are deliberately *not* cleared here. A message ending is
        // what ends a block — `message_end`, and `endTurn` from `turn_end` and
        // `agent_settled` — and a reset on *start* is the only one that can fire
        // while blocks are live, which is what turned a duplicated frame into a
        // second bubble (docs/issues/0026).
        break;

      case "message_update":
        this.streamDelta(event.assistantMessageEvent);
        break;

      case "message_end":
        for (const block of this.blocks.values()) this.finaliseBlock(block);
        this.blocks = new Map();
        // pi does not report provider failures as an error event: the turn ends
        // normally and the failure is recorded on the message. Without this,
        // a rejected request renders nothing at all.
        this.showMessageFailure(event.message);
        break;

      case "tool_execution_start":
        if (event.toolName === QUESTION_TOOL) break;
        this.toolStart(event.toolCallId, event.toolName, event.args);
        break;

      case "tool_execution_update":
        this.toolUpdate(event.toolCallId, event.partialResult);
        break;

      case "tool_execution_end":
        // The Question's own card, not a tool card: this is how a client that
        // did not answer learns the Question is resolved.
        if (event.toolName === QUESTION_TOOL) {
          this.resolveQuestion(event.toolCallId, event.result?.details);
          break;
        }
        this.toolEnd(event.toolCallId, event.result, event.isError);
        break;

      case "turn_end":
        this.endTurn();
        break;

      // A run that was aborted or errored may never produce turn_end, so settle
      // is the backstop that closes out any still-spinning tool card.
      case "agent_settled":
        this.endTurn();
        break;

      case "compaction_start":
        this.append(element("div", "chat-meta", "— compacting context —"));
        break;

      case "compaction_end":
        // pi emits this whether or not anything was compacted: a cancelled Compaction
        // and a refused one ("nothing to compact", reachable now that the owner can ask
        // — docs/issues/0057) both end here, carrying `aborted` or `errorMessage`.
        // Saying "context compacted" then would be the transcript lying about the one
        // thing it is the only lasting record of. The reason itself arrives as an
        // `error`; this line only has to stop claiming it happened.
        this.append(
          element(
            "div",
            "chat-meta",
            event.aborted || event.errorMessage ? "— context left as it was —" : "— context compacted —",
          ),
        );
        break;

      default:
        break;
    }
  }

  /** Surface a failed assistant message, if that is what this is. */
  showMessageFailure(message) {
    if (message?.stopReason !== "error") return;
    const detail = message.errorMessage ?? "the model call failed";
    const diagnostic = message.diagnostics?.find((entry) => entry.details?.status);
    const status = diagnostic?.details?.status;
    this.error(status ? `${detail} (HTTP ${status})` : detail);
  }

  /** A visible failure line, styled with the theme's red. */
  error(text) {
    const bubble = element("div", "msg msg-ai minerva-error");
    bubble.append(element("div", "role", "error"), element("div", "body", text));
    return this.append(bubble);
  }

  /**
   * Reassemble streaming content by contentIndex.
   *
   * A block is painted from the Model's accumulated message rather than from the
   * deltas (docs/adr/0017), so applying the same frame twice paints the same
   * string twice and a duplicated frame cannot double a block.
   *
   * Text is re-rendered on every delta, in the shape it will settle into
   * (`renderStreamingMarkdown`). Thinking stays plain text: it is a panel of raw
   * reasoning rather than a reply, and reads as what the Model actually emitted.
   */
  streamDelta(delta) {
    const index = delta.contentIndex;
    const thinking = delta.type.startsWith("thinking");

    if (delta.type === "text_start" || delta.type === "thinking_start") {
      // Idempotent per contentIndex: a second start for a block already live is
      // the same block, not another one.
      if (!this.blocks.has(index)) this.blocks.set(index, this.startBlock(thinking));
      return;
    }

    if (delta.type === "text_delta" || delta.type === "thinking_delta") {
      let block = this.blocks.get(index);
      if (!block) {
        // A provider that streams deltas without a start event.
        block = this.startBlock(thinking);
        this.blocks.set(index, block);
      }
      this.paintBlock(block, accumulated(delta.partial, index));
      // No layout read per delta: the frame decides whether to follow (`append`).
      this.settleScroll();
      return;
    }

    if (delta.type === "text_end" || delta.type === "thinking_end") {
      const block = this.blocks.get(index);
      if (block) {
        block.text = delta.content ?? accumulated(delta.partial, index) ?? block.text;
        this.finaliseBlock(block);
        this.blocks.delete(index);
      }
    }
  }

  /** Draw a live block's text, as the Model has it so far. */
  paintBlock(block, text) {
    if (text === undefined) return;
    block.text = text;
    if (block.kind === "thinking") {
      block.body.textContent = block.text;
      block.panel.querySelector(".thinking-content").scrollTop = 1e6;
      return;
    }
    this.paintStreamingText(block);
  }

  /** A live content block: a bubble for text, a panel entry for thinking. */
  startBlock(thinking) {
    if (!thinking) {
      const bubble = this.assistantBubble();
      return { kind: "text", body: bubble.querySelector(".body"), text: "", html: "" };
    }
    const { panel, body } = this.thinkingBlock("", { live: true });
    const startedAt = Date.now();
    const base = Number(panel.dataset.elapsedMs);
    const elapsed = panel.querySelector(".thinking-elapsed");
    const ticker = setInterval(() => {
      elapsed.textContent = formatElapsed(base + (Date.now() - startedAt));
    }, 100);
    this.tickers.push(ticker);
    return { kind: "thinking", panel, body, text: "", startedAt, ticker };
  }

  /**
   * Redraw a live text block.
   *
   * The renderer is a whole-string function, so every delta re-renders the
   * block; deltas are small and a block is one message, so that is cheap. The
   * comparison is not there for speed but for the DOM: an identical innerHTML
   * write still destroys and rebuilds every node under it, which is visible as
   * flicker and would lose a selection inside the reply being read.
   */
  paintStreamingText(block) {
    const html = renderStreamingMarkdown(block.text);
    if (html === block.html) return;
    block.html = html;
    block.body.innerHTML = html;
  }

  /**
   * Close a block: Markdown for text, and for thinking the final duration and a
   * collapse back to the one-line header.
   */
  finaliseBlock(block) {
    if (block.kind === "thinking") {
      clearInterval(block.ticker);
      // Redrawn from the settled text, so a panel that went wrong mid-stream is
      // right as soon as the reasoning closes — which is also the only moment it
      // is put right, now that a settled Turn patches rather than repaints
      // (docs/issues/0043).
      block.body.textContent = block.text;
      const took = Date.now() - block.startedAt;
      this.addThinkingElapsed(block.panel, took);
      if (block.text.trim()) this.thinkingDurations.set(block.text.trim(), took);
      this.expandPanel(block.panel, false);
      // Collapsing the panel makes the transcript shorter, so a reader following
      // the tail has to be taken back to it.
      this.settleScroll();
      return;
    }
    block.html = renderMarkdown(block.text);
    block.body.innerHTML = block.html;
    this.settleScroll();
  }
}
