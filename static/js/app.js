/**
 * Shell wiring: Space picker, Conversation list, composer, and status.
 *
 * Keeps no state the server does not already have. The session file is the
 * source of truth for a Conversation, so reloading the page is always safe.
 */

import {
  fetchCapabilities,
  fetchConversations,
  fetchHistory,
  fetchSpaces,
  moduleAssetUrl,
  moduleFetch,
  moduleMemory,
  moduleErrand,
  moduleState,
  readMemoryFile,
  uploadAttachment,
} from "./api.js";
import { createCompletion } from "./complete.js";
import { confirmAction } from "./confirm.js";
import { element } from "./dom.js";
import { formatBytes } from "./format.js";
import { createMemoryView } from "./memory.js";
import { createModuleView } from "./modules.js";
import { createPaste } from "./paste.js";
import { destinationToOpen, rememberDestination, rememberSpace, spaceToOpen } from "./recall.js";
import { ChatRenderer } from "./render.js";
import { createSidebar } from "./sidebar.js";
import { ConversationStream } from "./stream.js";
import { applyAppearance } from "./theme.js";

// The stored Theme first, before anything draws: otherwise the page paints in
// the default colours and then jumps.
applyAppearance();

const el = (id) => document.getElementById(id);

/**
 * `?debug=1` shows an overlay logging connection state and every WebSocket frame.
 *
 * WebSocket frames do not appear in the browser's network inspector, so without
 * this there is no way to see whether a message left the page.
 */
const DEBUG = new URLSearchParams(location.search).has("debug");
/** `?demo=1` replays a canned Conversation: no provider, no socket, no agent. */
const DEMO = new URLSearchParams(location.search).has("demo");
/**
 * `?modules=off` is safe mode: the shell boots with no Module mounted and asks
 * the server for none.
 *
 * A Module runs at Minerva's origin now (docs/adr/0016), so a bad one can break
 * the shell it is meant to be fixed from. This is the way back in, and it has to
 * be a URL because a broken shell has no buttons.
 */
const MODULES_OFF = new URLSearchParams(location.search).get("modules") === "off";

const debugLog = DEBUG ? document.createElement("pre") : undefined;
if (debugLog) {
  debugLog.id = "minerva-debug";
  debugLog.style.cssText =
    "position:fixed;right:0;bottom:0;z-index:999;max-height:45vh;width:min(520px,100vw);" +
    "overflow:auto;margin:0;padding:6px 8px;font-size:10px;line-height:1.35;" +
    // Without pointer-events:none it covers the composer and swallows clicks on
    // Send. Found exactly that way.
    "pointer-events:none;opacity:0.85;" +
    "background:#000c;color:#0f0;border-top-left-radius:6px;white-space:pre-wrap";
  document.body?.append(debugLog) ??
    document.addEventListener("DOMContentLoaded", () => document.body.append(debugLog));
}

function log(...parts) {
  const line = parts
    .map((part) => (typeof part === "string" ? part : JSON.stringify(part)))
    .join(" ");
  if (debugLog) {
    debugLog.textContent += `${new Date().toISOString().slice(11, 23)} ${line}\n`;
    debugLog.scrollTop = debugLog.scrollHeight;
  }
  if (DEBUG) console.log("[minerva]", line);
}

const ui = {
  sidebar: el("sidebar"),
  sidebarToggle: el("sidebar-toggle"),
  sidebarBackdrop: el("minerva-sidebar-backdrop"),
  spaceSwitcher: el("space-switcher"),
  spaces: el("spaces"),
  conversations: el("conversations"),
  modules: el("modules"),
  memory: el("memory"),
  appearanceBar: el("appearance-bar"),
  newConversation: el("new-conversation"),
  history: el("chat-history"),
  inputBar: document.querySelector(".chat-input-bar"),
  memoryView: el("memory-view"),
  memoryTitle: el("memory-title"),
  memoryMeta: el("memory-meta"),
  memoryBody: el("memory-body"),
  memoryClose: el("memory-close"),
  moduleView: el("module-view"),
  moduleTitle: el("module-title"),
  moduleMeta: el("module-meta"),
  moduleSlot: el("module-slot"),
  moduleClose: el("module-close"),
  metaSpace: el("meta-space"),
  metaStatus: el("meta-status"),
  text: el("composer-text"),
  send: el("send"),
  attach: el("attach"),
  attachInput: el("attach-input"),
  attachmentList: el("attachment-list"),
  attachmentNote: el("attachment-note"),
  chatContainer: el("chat-container"),
  stop: el("stop"),
  cancelRevert: el("cancel-revert"),
  contextSlot: el("minerva-context-slot"),
  revertWarning: el("revert-warning"),
  scrollBottom: el("scroll-bottom-btn"),
};

const renderer = new ChatRenderer(ui.history);

const state = {
  spaces: [],
  space: undefined,
  sessionFile: undefined,
  /** True between agent_start and agent_settled: the agent is working. */
  busy: false,
  /** The tool call id of the Question on screen, if Minerva is waiting. */
  question: undefined,
  /**
   * How full this Conversation's Context is, as a whole percentage.
   *
   * `undefined` means there is no honest figure and the bar says nothing at all
   * (docs/adr/0025 lists the three cases). Told by the server, never worked out here:
   * one derivation, so every device agrees.
   */
  context: undefined,
  /**
   * True while a Compaction is running, pi's own or one the owner asked for.
   *
   * Learned from pi's `compaction_start` / `compaction_end` events rather than from a
   * control message of Minerva's, which is what makes it cover the automatic case for
   * free (docs/issues/0057). pi refuses a prompt outright while one is in flight, so
   * this is also what keeps `Send` from producing an error banner in a normal race.
   */
  compacting: false,
  /**
   * The Revert the owner has begun: `{entryId, dropped}`. Nothing has been sent
   * for it yet, so cancelling costs nothing (docs/adr/0006).
   */
  reverting: undefined,
  /**
   * The Revert to a Question the owner has begun: `{entryId, card, answered}`.
   *
   * Its own state and not `reverting`, because it commits on the card rather than
   * from the Composer, and the Composer stays usable throughout (docs/issues/0060).
   */
  revertingQuestion: undefined,
  connection: "closed",
  /** True once the server has confirmed a Conversation is attached. */
  ready: false,
  /** Shown in place of a Space name when there is no Space to show. */
  hint: undefined,
  /**
   * Files chosen in the composer and not yet sent (docs/adr/0014).
   *
   * `File` objects, not paths: nothing is uploaded until Send, so removing one
   * here leaves nothing behind in the Space.
   */
  attachments: [],
  /**
   * Attachments that came back with a Revert: Space-relative paths, not `File`s.
   *
   * They are already in the Space (docs/adr/0014), so they need no upload and
   * removing one here only means this message will not carry it (docs/issues/0059).
   */
  storedAttachments: [],
  /**
   * Whether the Model can see an image. Fetched at boot.
   *
   * Never used to refuse an Attachment — only to say so, in the composer and on
   * the prompt, because a confident attachment the Model cannot read is worse
   * than one it is honest about.
   */
  modelAcceptsImages: true,
};

// ── Completing a Module in the composer ───────────────────────────────────────

/**
 * `/name` in the composer names one of the Space's Modules (docs/issues/0036).
 *
 * Built before the sidebar, because the sidebar's first paint feeds it. It owns no
 * state of Minerva's: the Module list arrives from `paintModules`, and the only
 * thing it produces is text in the composer, sent by the ordinary path like
 * anything typed by hand.
 */
const completion = createCompletion({ textarea: ui.text, onChange: () => autosize() });

/**
 * Pasting keeps the structure (docs/issues/0055).
 *
 * Owns nothing but the `paste` event: it reads the clipboard's HTML flavor, and
 * what it produces is text in the composer, sent by the ordinary path like
 * anything typed by hand. `handleKeydown` below is how it hears ⌘⇧V.
 */
const paste = createPaste({ textarea: ui.text });

// ── Sidebar ───────────────────────────────────────────────────────────────────

/**
 * Everything the sidebar can do goes through this object; everything it needs to
 * know arrives as an argument. `sidebar.js` reads no state of its own.
 */
const sidebar = createSidebar({
  root: ui.sidebar,
  toggle: ui.sidebarToggle,
  backdrop: ui.sidebarBackdrop,
  switcher: ui.spaceSwitcher,
  spaces: ui.spaces,
  conversations: ui.conversations,
  modules: ui.modules,
  memory: ui.memory,
  appearance: ui.appearanceBar,
  onSelectSpace: (name) => void selectSpace(name),
  onOpenConversation: (space, sessionFile) => openConversation(space, sessionFile),
  getActive: () => ({ space: state.space, sessionFile: state.sessionFile }),
  onActiveConversationDeleted: (space, sessionFile) => leaveDeleted(space, sessionFile),
  onOpenMemory: (file) => void openMemory(file),
  onOpenModule: (module) => void openModule(module),
  notice: (text) => notice(text),
});

// ── A Space's Memory ───────────────────────────────────────────────

/**
 * A Memory file takes over the chat pane.
 *
 * The Conversation carries on behind it: nothing about the socket, the turn or
 * the transcript changes while a file is open, so leaving it shows everything
 * that arrived meanwhile — which is why this hides elements rather than resetting
 * the renderer.
 *
 * `/?demo=1` has no server-side Space, so its Memory is canned in `demo.js` — read
 * through the real view, the real renderer and the real refusal path, only with the
 * transport swapped. One transport, because a Module reads Memory too
 * (docs/issues/0031) and a second canned Space would be a second thing to keep in
 * step with `listMemory`.
 *
 * Forwarded rather than fetched up front for the reason `DEMO_STATE` is: nothing
 * about `demo.js` belongs in the shell a real Space boots.
 */
let demoMemoryStore;
const demoMemoryVerb = async (verb, args) => {
  demoMemoryStore ??= (await import("./demo.js")).demoMemory();
  return demoMemoryStore[verb](...args);
};
const DEMO_MEMORY_TRANSPORT = {
  list: (...args) => demoMemoryVerb("list", args),
  read: (...args) => demoMemoryVerb("read", args),
};

const memory = createMemoryView({
  root: ui.memoryView,
  title: ui.memoryTitle,
  meta: ui.memoryMeta,
  body: ui.memoryBody,
  close: ui.memoryClose,
  onChange: () => {
    showDestination();
    paintChatPane();
  },
  readFile: (space, path) =>
    DEMO ? DEMO_MEMORY_TRANSPORT.read(space, path) : readMemoryFile(space, path),
});

async function openMemory(file) {
  if (!state.space && !DEMO) return;
  claimChatPane("memory");
  await memory.show(state.space, file);
  // The row lights from `onChange` inside `show`, before the read lands; this is
  // only the listing, in case the file arrived since it was last drawn.
  if (!DEMO && state.space) void sidebar.refreshMemory(state.space);
}

// ── A Space's Modules ─────────────────────────────────────────────────────────

/**
 * The demo's state transport, imported the way the rest of `demo.js` is.
 *
 * `demo.js` is loaded on demand — nothing about it should be in the shell a real
 * Space boots — so the four verbs are forwarded rather than fetched up front.
 */
let demoState;
const demoStateVerb = async (verb, args) => {
  demoState ??= (await import("./demo.js")).demoModuleState();
  return demoState[verb](...args);
};
const DEMO_STATE = {
  list: (...args) => demoStateVerb("list", args),
  read: (...args) => demoStateVerb("read", args),
  write: (...args) => demoStateVerb("write", args),
  delete: (...args) => demoStateVerb("delete", args),
};

/**
 * The demo's Errand transport, forwarded the way the other two are.
 *
 * `/?demo=1` has no provider and no credential, so there is no Model to run an
 * Errand — but the thing worth eyeballing is that the owner taps a button, waits,
 * and the Module's own document comes back changed. So the shell swaps the
 * transport and `demoErrand()` stands in for the Model, writing through the same
 * demo state store the canned Module reads (docs/adr/0019). The Module calls the
 * same `api.errand.run` either way, and the gesture guard is the real one.
 */
let demoErrandStore;
const demoErrandVerb = async (verb, args) => {
  const demo = await import("./demo.js");
  demoErrandStore ??= demo.demoErrand(DEMO_STATE);
  return demoErrandStore[verb](...args);
};
const DEMO_ERRAND = {
  run: (...args) => demoErrandVerb("run", args),
  inFlight: (...args) => demoErrandVerb("inFlight", args),
};

/**
 * The demo's fetch transport, forwarded the way the other three are.
 *
 * `/?demo=1` reaches **no network at all** — `test/boot.test.js` stubs `fetch` to
 * throw, so a demo that quietly talked to a server would fail there rather than
 * look right — and a canned Space has no server to proxy through anyway. So
 * `demoFetch()` answers one URL out of a fixture and refuses everything else in the
 * shape the real route refuses, and the Module's own `api.fetch(url)` is unchanged
 * (docs/issues/0033).
 */
let demoFetchStore;
const DEMO_FETCH = {
  get: async (...args) => {
    demoFetchStore ??= (await import("./demo.js")).demoFetch();
    return demoFetchStore.get(...args);
  },
};

/**
 * A Module takes over the chat pane, and the Conversation carries on behind it.
 *
 * The mount, the shadow root, the managed lifecycle and the error boundary are
 * all `modules.js`. What is here is the two things only the shell knows: where a
 * Module's files are served from, and that `/?demo=1` has no Space on disk — so
 * the demo's Module is handed over as an already-loaded namespace, through this
 * exact path, rather than through a second one nothing else uses.
 */
const moduleView = createModuleView({
  root: ui.moduleView,
  title: ui.moduleTitle,
  meta: ui.moduleMeta,
  slot: ui.moduleSlot,
  close: ui.moduleClose,
  // Every open and every close, which is also every change to *which destination*
  // the owner is in: a Module opening, a Module closing, one Module replacing
  // another, and a Turn deleting the open one. Derived from the view rather than
  // recorded at each call site, so a fifth route into it cannot forget
  // (docs/issues/0035).
  onChange: () => {
    showDestination();
    paintChatPane();
    rememberCurrentDestination();
  },
  loadModule: async (space, module) =>
    DEMO
      ? (await import("./demo.js")).demoModule()
      : // A real URL and a real ES module: DevTools shows the file Minerva wrote,
        // with its own line numbers, and the version query is what gets past the
        // browser's module map when Minerva rewrites it (docs/adr/0018).
        import(moduleAssetUrl(space, module, "module.js")),
  styleUrl: (space, module) => (DEMO ? undefined : moduleAssetUrl(space, module, "module.css")),
  // Module State goes to `state/` in the Space — except under `/?demo=1`, which
  // has no Space on disk and so keeps its one document in this browser instead.
  // The Module calls the same `api.state` either way, so what the demo shows is
  // the real API and a real reload, not a mock of one.
  state: DEMO ? DEMO_STATE : moduleState,
  // Memory goes to the same route the owner's own Memory view reads, because there
  // is one rule for what a path in a Space means (`src/memory.ts`). Two verbs and
  // no third: a Module reads Memory and Minerva writes it (docs/adr/0002).
  memory: DEMO ? DEMO_MEMORY_TRANSPORT : moduleMemory,
  // An Errand goes to the server, which runs it outside any Conversation and
  // writes the result into the Module's own `state/` (docs/adr/0019). Under
  // `/?demo=1` there is no provider, so `demoErrand()` stands in for the Model —
  // the transport is swapped, not the Module's code.
  errand: DEMO ? DEMO_ERRAND : moduleErrand,
  // The web, proxied through the server: CORS stops a page reading most APIs it does
  // not own, and this browser is on the tailnet, so `window.fetch` would bypass the
  // rule that only the public internet is reachable (docs/adr/0013,
  // `src/module-fetch.ts`). `/?demo=1` answers out of a fixture instead, because it
  // reaches no network at all.
  fetch: DEMO ? DEMO_FETCH : moduleFetch,
});

async function openModule(module) {
  if (MODULES_OFF) return;
  if (!state.space && !DEMO) return;
  claimChatPane("module");
  await moduleView.show(state.space, module);
  if (!DEMO && state.space) void sidebar.refreshModules(state.space);
}

/**
 * Which Destination the owner is in, derived from what is on screen.
 *
 * One value, computed in one place, because a Destination is one of the places in
 * a Space the owner can be and there is only ever one at a time (CONTEXT.md). It
 * is *derived* rather than recorded: "which Destination" then has the same single
 * answer that "who owns the chat pane" has, and a fourth route into a Module
 * cannot forget to set it (docs/issues/0035, docs/adr/0022).
 *
 * The two overlays are mutually exclusive — `claimChatPane` guarantees it — so the
 * order below is only a statement of which is drawn over the transcript, not a
 * precedence that has to be got right.
 */
function currentDestination() {
  if (moduleView.openPath) return { kind: "module", path: moduleView.openPath };
  if (memory.openPath) return { kind: "memory", path: memory.openPath };
  return { kind: "conversation", path: state.sessionFile };
}

/** Tell the sidebar where the owner is, so exactly one row is lit. Costs no fetch. */
function showDestination() {
  sidebar.showDestination(currentDestination());
}

/**
 * Write down which Destination the owner is in, so reopening lands there
 * (docs/issues/0035).
 *
 * Derived from what is on screen rather than passed in: "a Module is open" has one
 * answer, and the alternative is a `rememberDestination` call in every opener and
 * every closer — the shape of bug docs/issues/0038 named one layer up.
 *
 * A Memory file is a Destination that is deliberately **never remembered**. It is a
 * file being read rather than somewhere to be, it is opened over whichever
 * Destination the owner was in, and opening one already closes an open Module — so
 * `recall.js` stores the Conversation and reopening lands there. Remembering it
 * would mean deciding what a remembered file that has been rewritten since ought to
 * show, which is 0019's question, not this one.
 *
 * Safe mode records nothing. `?modules=off` is a way back in, not a session worth
 * remembering: it lands in a Conversation by definition, and letting it write that
 * down would mean rescuing a Module and then having to navigate to it again.
 */
function rememberCurrentDestination() {
  if (DEMO || MODULES_OFF || !state.space) return;
  rememberDestination(state.space, currentDestination());
}

// ── Who owns the chat pane ──────────────────────────────────────────

/**
 * The destinations a Space has, and how each gives the chat pane up.
 *
 * Enumerated in one place so a fourth destination is a line here rather than a
 * line in every other destination's opener — which is how `openConversation`
 * came to close a Module but not a Memory file (docs/issues/0038).
 *
 * The transcript closes nothing: it is what the other two are drawn over, so
 * claiming the pane for it means only that the overlays let go.
 */
export const CHAT_PANE_DESTINATIONS = Object.freeze({
  conversation: () => {},
  memory: () => memory.close(),
  module: () => moduleView.close(),
});

/**
 * Take the chat pane for `owner`.
 *
 * The counterpart to `paintChatPane`: one function decides who owns the pane, and
 * one decides how it looks. A Memory file, a Module and a Conversation are
 * mutually exclusive (docs/adr/0016, docs/issues/0028), and leaving that rule to
 * each destination is the same bug one layer up from the two independent painters
 * that `paintChatPane` was written to stop: `openConversation` closed a Module and
 * not a Memory file, so a turn streamed behind the file with the composer
 * correctly hidden for a view the owner had left.
 *
 * Throws for a name that is not a destination, because the alternative is a
 * silent no-op that stacks two views — the exact failure this exists to prevent.
 */
function claimChatPane(owner) {
  if (!Object.hasOwn(CHAT_PANE_DESTINATIONS, owner)) {
    throw new Error(`Not a chat-pane destination: ${owner}`);
  }
  for (const [name, giveUp] of Object.entries(CHAT_PANE_DESTINATIONS)) {
    if (name !== owner) giveUp();
  }
}

/**
 * Who owns the chat pane: the transcript, a Memory file, or a Module.
 *
 * One function, because "is the composer hidden" has to have a single answer.
 * Two independent painters is how a view ends up hidden with the composer still
 * gone, and the shape of that bug is easy to reintroduce (docs/issues/0016).
 */
function paintChatPane() {
  const overlay = Boolean(memory.openPath) || Boolean(moduleView.openPath);
  ui.history.hidden = overlay;
  ui.inputBar.hidden = overlay;
  // The scroll button is positioned against the composer, which is not there.
  if (overlay) ui.scrollBottom.hidden = true;
  else {
    // Measured rather than remembered: the transcript was hidden, so what it is
    // scrolled to now is not what the renderer was last told.
    renderer.noteScroll();
    updateScrollButton();
  }
}

/** Redraw the Space list from `state`. The sidebar is told, it does not ask. */
function paintSpaces() {
  sidebar.paintSpaces(state.spaces, state.space);
}

function refreshConversations(space) {
  return sidebar.refreshConversations(space);
}

// ── Status line ───────────────────────────────────────────────────────────────

/** Show a line in the transcript that is Minerva talking about itself. */
function notice(text) {
  renderer.append(element("div", "chat-meta", text));
}

/**
 * The Context reading, as a control when it can be one (docs/issues/0057).
 *
 * **The reading is the button.** No new element and no new place in the frame: the
 * number is the reason to press it, which is why a permanent `Compact` button was
 * rejected — it would have to explain itself to an owner with no figure to weigh it
 * against. And `/compact` was never an option: `docs/issues/README.md` still rejects
 * slash commands as a *control surface*, and docs/adr/0024 survives only because a `/`
 * pick is nothing but text in the textarea.
 *
 * **Always a `<button>`, `disabled` whenever it cannot be pressed** — while Minerva is
 * working, while a Question is waiting, before the Conversation is ready, and while a
 * Compaction is already running. The server refuses a Compaction mid-Turn regardless;
 * this is the courtesy, that is the guarantee (`Conversation.compact`). It used to
 * become plain text in those states, which was right in a line of prose and wrong in
 * the Composer's control row it now lives in (docs/issues/0061): a control that turns
 * into text is invisible in prose and is a box that disappears in a 44px row — and it
 * disappeared at the same instant `Steer` and `Stop` appeared, so the whole row
 * shuffled under a thumb already on its way down. Same rule as the send button: one
 * shape, `disabled` for "not now".
 *
 * **`6%`, without the word.** The status line's `·`-separated prose needed *Context*;
 * a gauge in a control row does not.
 *
 * Nothing is needed for the case where there is no figure: the caller does not call
 * this, so there is no element at all, and the control comes and goes with the reading
 * it is drawn from (docs/issues/0050). After a Compaction that is exactly right — the
 * figure drops out, so a second press cannot be made until the Model answers again.
 */
function contextPart() {
  const button = element("button", "minerva-context minerva-composer-btn", `${state.context}%`);
  button.type = "button";
  button.disabled = !state.ready || state.busy || Boolean(state.question) || state.compacting;
  // A hover for a desktop, never the only route: the status line already says why
  // nothing can be asked for now.
  button.title = button.disabled
    ? "Context — a Compaction cannot be asked for right now"
    : "Compact this Conversation’s Context";
  button.addEventListener("click", () => void requestCompaction());
  return button;
}

/**
 * Draw the reading into the Composer's control row (docs/issues/0061).
 *
 * The **Shell** decides where its own reading goes (docs/issues/0056); the Composer
 * does not own it, and `CONTEXT.md`'s definition of **Composer** — the one place the
 * owner writes a message before sending it — is unchanged by something being drawn
 * beside it.
 */
function paintContext() {
  ui.contextSlot.replaceChildren(...(typeof state.context === "number" ? [contextPart()] : []));
}

/**
 * Ask for a Compaction, once the owner has confirmed it.
 *
 * Confirmed because it cannot be taken back and the Model loses detail it had; *not*
 * styled destructive, because nothing is erased — the transcript keeps every message
 * and no file in the Space is touched (`CONTEXT.md`'s **Compaction**). The wording says
 * both halves, since "compact" on its own sounds like deletion.
 *
 * The rest of what the owner sees comes back over the socket: pi's own
 * `compaction_start` / `compaction_end`, which every attached device is told about, and
 * a Context reading afterwards. A refusal arrives as an `error`.
 */
async function requestCompaction() {
  const confirmed = await confirmAction({
    title: "Compact this Conversation?",
    message:
      "Minerva will replace the earlier part of this Conversation with a summary of it, so it can " +
      "carry on within the Model’s limit.\n\n" +
      "Nothing is deleted: you keep every message on screen, and files in this Space are " +
      "untouched. Minerva will no longer see the detail of what was summarised.",
    confirmLabel: "Compact",
  });
  if (!confirmed) return;
  stream.compact();
}

function paintStatus(extra) {
  const parts = [];
  // A pending Question is technically still streaming, so "working…" would be a
  // lie: the agent is doing nothing until the owner replies.
  if (state.question) parts.push("waiting for you…");
  else if (state.busy) parts.push("working…");
  if (!state.ready) parts.push(state.connection === "open" ? "starting agent…" : state.connection);
  // Not "working…": a Compaction is not a Turn (`CONTEXT.md`), and saying so would
  // claim Minerva is answering something. Its own words, and the same words whether
  // the owner asked or pi decided (docs/issues/0057).
  if (state.compacting) parts.push("compacting Context…");
  if (extra) parts.push(extra);
  // The Context reading is no longer one of these parts: it is a control, and it sits
  // in the Composer's control row (docs/issues/0061). What is left here is what is
  // happening now and why — including why the send button is disabled, which is the
  // only route to that reason on a touch device.
  paintContext();
  // One owner for the Space name: the status line. `paintSpaces` used to write
  // it too, and whichever ran last won.
  ui.metaSpace.textContent = state.space ?? state.hint ?? "—";
  // Rebuilt from nodes rather than assigned as one string, because a part of the line
  // may be an element. Still one owner: nothing else writes in here.
  ui.metaStatus.replaceChildren();
  for (const part of parts) ui.metaStatus.append(" · ", part);
  ui.stop.hidden = !state.busy;
  ui.cancelRevert.hidden = !state.reverting;
  // The owner's warning at the point where it can still be acted on: cancelling
  // a Revert costs nothing, sending it cannot be taken back (docs/adr/0006).
  ui.revertWarning.hidden = !state.reverting;
  if (state.reverting) {
    const dropped = state.reverting.dropped;
    ui.revertWarning.textContent =
      `Reverting — sending drops ${dropped} message${dropped === 1 ? "" : "s"}, this one and everything after it. ` +
      "Nothing is erased and no files change: what Minerva already wrote in this Space stays as it is.";
  }
  // The label says what the button does; `disabled` says you cannot; the status line
  // says why (docs/issues/0061). It used to become `…` before the Conversation was
  // ready, with the reason in a `title` no touch device can reach — so a phone got a
  // dead button with no word in it and no way to find out why. The word is now
  // independent of readiness, and `starting agent…` / the connection state /
  // `compacting Context…` is on screen above, without a hover.
  ui.send.disabled = !state.ready || state.compacting;
  ui.send.textContent = state.reverting ? "Resend" : state.busy ? "Steer" : "Send";
  ui.send.title = !state.ready
    ? `not ready: ${state.connection}`
    : state.compacting
      ? "compacting the Context — a moment"
      : "";
  // A Revert moves the session's leaf pointer, which Minerva refuses mid-stream:
  // a move under a running turn would strand its writes on an abandoned path.
  renderer.setControlsEnabled(
    !state.busy,
    "Minerva is working — wait for it to finish before reverting",
  );
  document.getElementById("chat-container").setAttribute("aria-busy", String(state.busy));
}

// ── Connection ────────────────────────────────────────────────────────────────

const stream = new ConversationStream({
  onHistory: (entries, { prompt } = {}) => {
    log("history", entries.length, "entries", prompt ? "(reverted)" : "");
    // The snapshot repaints everything, including any Question card; the server
    // re-announces a pending Question straight after `ready`.
    state.question = undefined;
    cancelRevert();
    cancelQuestionRevert();
    renderer.renderHistory(entries);
    // The message the Conversation carries on with, drawn here because the turn's
    // own events start after this snapshot. The owner was warned in the composer
    // before sending, and there is no line here afterwards: it would mean a durable
    // entry for something already read and acted on (docs/adr/0006).
    if (prompt) renderer.userBubble(prompt);
    paintStatus();
  },

  onReady: ({ space, sessionFile, isStreaming, isCompacting }) => {
    log("ready", { space, sessionFile, isStreaming });
    const isNew = state.sessionFile !== sessionFile;
    state.space = space;
    state.sessionFile = sessionFile;
    state.busy = isStreaming;
    // A device attaching mid-Compaction missed `compaction_start`, and pi refuses a
    // prompt while one is running (docs/issues/0057).
    state.compacting = Boolean(isCompacting);
    state.ready = true;
    paintStatus();
    // A brand-new Conversation needs to appear in the sidebar, and to be the lit
    // row once it has a session file to be lit by.
    if (isNew) {
      showDestination();
      void refreshConversations(space);
    }
  },

  onEvent: (event) => {
    log("event", event.type);
    if (event.type === "auto_retry_start") {
      state.busy = true;
      paintStatus(`retry ${event.attempt}/${event.maxAttempts}`);
      renderer.handleEvent(event);
      return;
    }
    dispatchEvent(event);
  },

  onQuestion: (question) => {
    log("question", question.toolCallId);
    askQuestion(question);
  },

  onModules: (modules) => {
    log("modules", modules.length);
    void settleModules(modules);
  },

  onContext: (percent) => {
    log("context", percent);
    state.context = typeof percent === "number" ? percent : undefined;
    paintStatus();
  },

  onTitle: ({ title, sessionFile }) => {
    log("title", title, sessionFile);
    // One fetch, and the listing is what draws the row: `conversationLabel` already
    // prefers `info.name`, so re-listing is the whole client side of a Title
    // (docs/adr/0023).
    //
    // This *names* a row mid-Turn; it is not what makes the row exist. That is the
    // settled-Turn listing in `dispatchEvent`, and the split matters because a Title
    // is best-effort: `titleFor` answers `undefined` on a timeout or a Model that
    // never calls the tool, and a Conversation with no Title is still shown
    // (`CONTEXT.md`).
    void refreshConversations(state.space);
  },

  onDeleted: () => {
    log("deleted", state.sessionFile);
    void leaveDeleted(state.space, state.sessionFile);
  },

  onError: (message) => {
    // An agent that failed to start never emits agent_settled, so the status
    // has to be cleared here or the composer stays stuck on "Steer".
    state.busy = false;
    paintStatus();
    notice(`error: ${message}`);
    console.error("[minerva]", message);
  },

  onConnectionState: (connection, detail) => {
    log("connection", connection, detail ?? "");
    state.connection = connection;
    if (connection !== "open") state.ready = false;
    paintStatus();
  },
});

// ── Questions ───────────────────────────────────────────────────────────────

/**
 * Show a Question and let any of the answers go back on the socket.
 *
 * The composer deliberately stays live: steering Minerva instead of answering is
 * a legitimate response to a badly aimed Question, and the Question stays
 * pending until it is answered, dismissed, or stopped.
 *
 * `deliver` is how the answer travels; `?demo=1` swaps in its own.
 */
/**
 * A settled Turn changed this Space's Modules (docs/adr/0018).
 *
 * The list arrives on the socket — every attached device gets it, not just the one
 * whose message provoked it — so nothing is fetched here. The open Module is
 * brought up to date first and the sidebar painted after, because a Module that a
 * Turn deleted closes, and `settle`'s `onChange` is what tells the sidebar the owner
 * is no longer in it.
 *
 * Safe mode is honoured: `?modules=off` exists to get in when a Module breaks the
 * shell, so a Turn must not be able to mount one in it.
 */
async function settleModules(modules) {
  if (MODULES_OFF || DEMO) return;
  // Read before the settle, because a Module that has been deleted is not in the
  // list this is about to be told about.
  const was = moduleView.openModule;
  const outcome = await moduleView.settle(state.space, modules);
  sidebar.paintModules(modules);
  if (outcome === "closed") {
    notice(`the ${was?.name ?? "open"} Module is gone — Minerva removed it`);
  }
}

function askQuestion(question, deliver = sendAnswer) {
  state.question = question.toolCallId;
  paintStatus();
  renderer.pendingQuestion(question, (answer) => deliver(answer, question));
}

function sendAnswer(answer, question) {
  if (!stream.answer(question.toolCallId, answer)) {
    notice("not connected — answer not sent, try again in a moment");
  }
}

// ── Reverting to an earlier point ────────────────────────────────────────

renderer.setMessageControls({
  onRevert: (entryId, text, attachments) => startRevert(entryId, text, attachments),
  onRevertQuestion: (entryId, result) => startQuestionRevert(entryId, result),
});

/** How many messages sending this Revert would drop, for the inline warning. */
function messagesFrom(entryId) {
  const bubbles = [...ui.history.children];
  const index = bubbles.findIndex((node) => node.dataset?.entryId === entryId);
  if (index < 0) return 0;
  return bubbles.slice(index).filter((node) => node.classList.contains("msg")).length;
}

/**
 * Begin a Revert: this changes nothing on the server.
 *
 * The text goes into the composer, the message's Attachments come back beside it
 * as chips, the messages that would be dropped are marked, the warning about
 * unchanged files appears, and cancelling restores the view with nothing lost —
 * because no request was ever made. Sending moves the Conversation back and
 * continues it as one operation.
 */
function startRevert(entryId, text, attachments = []) {
  state.reverting = { entryId, dropped: messagesFrom(entryId) };
  // "Same message, different words" is the default, so losing the photograph has to
  // be something the owner does deliberately, by removing the chip
  // (docs/issues/0059).
  state.storedAttachments = [...attachments];
  renderer.markDiscarding(entryId);
  ui.text.value = text;
  paintAttachments();
  autosize();
  ui.text.focus();
  paintStatus();
}

function cancelRevert() {
  if (!state.reverting) return;
  state.reverting = undefined;
  state.storedAttachments = [];
  renderer.clearDiscarding();
  ui.text.value = "";
  paintAttachments();
  autosize();
  paintStatus();
}

/**
 * Begin a Revert to a Question: this changes nothing on the server either
 * (docs/issues/0060).
 *
 * The answered card is replaced, in place, by the same card the owner saw when the
 * Question was asked — options, free text, dismiss — with the warning and `Cancel`
 * on the card, because the commit happens *here* and may be a long way up the
 * transcript (docs/issues/0004). `Cancel` puts the answered card back; nothing is
 * sent until an answer is given.
 *
 * The Composer is untouched: a pending Question already does not lock it, so the
 * owner may ignore this and steer instead — which cancels it.
 */
function startQuestionRevert(entryId, result) {
  cancelQuestionRevert();
  const answered = questionCardFor(entryId);
  if (!answered) return;
  const card = renderer.revertingQuestion(result, {
    warning: questionRevertWarning(answered),
    onAnswer: (answer) => sendQuestionRevert(entryId, answer),
    onCancel: () => cancelQuestionRevert(),
  });
  card.dataset.entryId = entryId;
  state.revertingQuestion = { entryId, card, answered };
  answered.replaceWith(card);
  renderer.markDiscardingAfter(entryId);
}

/** The answered card for one `toolResult` entry, as drawn. */
function questionCardFor(entryId) {
  return [...ui.history.children].find(
    (node) => node.dataset?.entryId === entryId && node.classList.contains("minerva-answered"),
  );
}

/**
 * What this Revert drops, in the owner's terms.
 *
 * Minerva's own work goes without being counted — the owner cannot count tool cards
 * and does not think in them — but their *own* later messages are named, because
 * those are the ones they would miss. A Question closed by a restart is the last
 * thing in the Conversation, so it drops nothing, and says so.
 */
function questionRevertWarning(answered) {
  const after = [...ui.history.children].slice([...ui.history.children].indexOf(answered) + 1);
  const mine = after.filter((node) => node.classList.contains("msg-user")).length;
  const files =
    "Nothing is erased and no files change: what Minerva already wrote in this Space stays as it is.";
  if (after.length === 0) {
    return `Reverting — answering drops nothing: this question is the last thing in the Conversation. ${files}`;
  }
  const later = mine > 0 ? `, including ${mine} of your later message${mine === 1 ? "" : "s"}` : "";
  return `Reverting — answering drops your answer and everything Minerva did after it${later}. ${files}`;
}

function sendQuestionRevert(entryId, answer) {
  if (!stream.revert(entryId, { kind: "answer", answer })) {
    notice("not connected — answer not sent, try again in a moment");
    cancelQuestionRevert();
    return;
  }
  // The server repaints every client with the moved history and the new answer, so
  // nothing is drawn here.
  state.revertingQuestion = undefined;
  renderer.clearDiscarding();
}

/** Put the answered card back, exactly as it ended. */
function cancelQuestionRevert() {
  const pending = state.revertingQuestion;
  state.revertingQuestion = undefined;
  renderer.clearDiscarding();
  if (pending?.card?.isConnected) pending.card.replaceWith(pending.answered);
}

/**
 * Move off a Conversation that no longer exists: the newest one left, or a fresh
 * empty one when that was the last.
 *
 * Reached twice for the client that did the deleting — once from its own request
 * and once from the server's eviction message — so it bails if the move already
 * happened.
 */
async function leaveDeleted(space, sessionFile) {
  if (!space || !sessionFile || state.sessionFile !== sessionFile) return;
  state.sessionFile = undefined;
  // A listing that fails must not leave the owner on a Conversation that is gone:
  // a fresh one is where an empty list lands too (docs/issues/0039).
  let conversations = [];
  let failure;
  try {
    conversations = await fetchConversations(space);
  } catch (error) {
    failure = error?.message ?? String(error);
  }
  if (conversations.length > 0) openConversation(space, conversations[0].path);
  else startConversation(space);
  // After the move, not before: opening a Conversation resets the transcript, and
  // a notice written first would be wiped by it.
  if (failure) notice(`could not list conversations: ${failure}`);
  paintStatus("the conversation you were in was deleted");
}

// ── Navigation ────────────────────────────────────────────────────────────────

/**
 * Is the Conversation being asked for the one already on screen and working?
 *
 * `state.ready` is what makes this honest rather than an equality test on the path:
 * a Conversation whose socket is still connecting, or whose `ready` never arrived,
 * *should* be reopened by a click, because that click is the owner's only way to
 * retry a connection that gave up after `MAX_FAILED_STARTS`.
 */
function alreadyOnScreen(space, sessionFile) {
  return state.ready && state.space === space && state.sessionFile === sessionFile;
}

function openConversation(space, sessionFile) {
  // Arriving where you already are is not a reconnect (docs/issues/0042).
  // `paintConversations` wires every row to this, including the row it has just
  // marked active, and the rest of this function is written for *arriving
  // somewhere*: it empties the transcript, clears `busy` and swaps the socket for
  // a new one that gets its history from disk. Mid-Turn that blanks the reply
  // being read and says nothing is happening, until the next snapshot puts it
  // back — the standing gap in `stream.js`'s header, reached by a click rather
  // than by a dropped socket.
  //
  // One guard, and it goes here. Inside `ConversationStream.open` it would save
  // the socket and not the transcript, so it could not be the only one, and being
  // the second one gives "already there" two definitions that can drift: this
  // knows `state.ready`, a stream would know `readyState`.
  if (alreadyOnScreen(space, sessionFile)) {
    // Two things still happen, and neither touches the Conversation. An overlay is
    // drawn *over* the transcript, so the row is a legitimate way back from a
    // Memory file or a Module (docs/issues/0038) — and on a phone the row is also
    // how the sidebar gets out of the way, where a tap that closes nothing reads
    // as a dead control.
    claimChatPane("conversation");
    sidebar.closeOnMobile();
    return;
  }
  state.space = space;
  rememberSpace(space);
  // The transcript takes the pane back from whatever was drawn over it. One
  // function, so a destination added later cannot be forgotten here.
  claimChatPane("conversation");
  state.sessionFile = sessionFile;
  state.busy = false;
  state.question = undefined;
  state.ready = false;
  state.compacting = false;
  // The reading belongs to the Conversation being left, and the arriving one sends
  // its own beside its history snapshot (docs/adr/0025).
  state.context = undefined;
  renderer.reset();
  paintSpaces();
  paintStatus();
  sidebar.closeOnMobile();
  stream.open(space, sessionFile);
  showDestination();
  void refreshConversations(space);
  // After the pane is claimed, so this records the Conversation even when there was
  // no Module open for `onChange` to fire about.
  rememberCurrentDestination();
}

function startConversation(space = state.space) {
  if (!space) return;
  claimChatPane("conversation");
  state.sessionFile = undefined;
  state.busy = false;
  state.question = undefined;
  state.ready = false;
  state.compacting = false;
  // Nothing has been given to a Model yet, so there is no Context to report.
  state.context = undefined;
  renderer.reset();
  paintStatus();
  sidebar.closeOnMobile();
  stream.open(space);
  // Nothing to light: an unsent Conversation has no row in the list yet.
  showDestination();
  rememberCurrentDestination();
}

/**
 * Land in the Module the owner was in when Minerva was last closed.
 *
 * Only at boot, and only for the Space being reopened — not on a Space change,
 * where the owner has just navigated deliberately and a restore would make the
 * sidebar row's destination depend on hidden history.
 *
 * Ordered *after* the Conversation is opened, which is what makes every edge a
 * silent fallback rather than a case to handle: the Destination the owner would
 * otherwise have landed in is already on screen and drawn, and a Module is opened
 * over it or not at all. So a Module that a Turn deleted since, one whose Space is
 * gone (its Destination is never read, because `spaceToOpen` will not return that
 * Space), and a listing that failed all end the same way, with no error at boot.
 *
 * `modules` is the listing the sidebar was painted from, not a second one: the
 * restore and the active row cannot disagree about what exists.
 */
async function restoreDestination(space, destination, modules) {
  // Safe mode overrides the restore entirely. Otherwise a Module that breaks the
  // shell breaks it again on every reopen, which is exactly when `?modules=off` is
  // needed (docs/issues/0035).
  if (MODULES_OFF || DEMO) return;
  if (destination?.kind !== "module") return;
  const remembered = (modules ?? []).find((module) => module.path === destination.path);
  if (!remembered) return;
  await openModule(remembered);
}

async function selectSpace(name, { restore } = {}) {
  state.space = name;
  rememberSpace(name);
  paintSpaces();
  // A Memory file belongs to the Space it was read from; leaving the Space leaves
  // the file, rather than showing another Space's name over it. A Module is the
  // same: it reads its own Space and nothing else.
  //
  // `reset()` on both rather than `claimChatPane`: leaving a Space is not one
  // destination taking the pane from another, and the Conversation this ends up
  // opening belongs to the new Space, not to whatever was on screen.
  memory.reset();
  moduleView.reset();
  void sidebar.refreshMemory(name);
  // Started here and awaited at the end: one listing serves both the sidebar and
  // the decision about a remembered Module, and it runs alongside the Conversation
  // list rather than after it.
  const listing = MODULES_OFF ? undefined : sidebar.refreshModules(name);
  let conversations;
  try {
    conversations = await fetchConversations(name);
  } catch (error) {
    // Switched, and honest about what is missing. This is the one await in a
    // Space change, and it used to be unguarded: a failed listing left the Space
    // half-switched — painted active, nothing open, nothing said (docs/issues/0039).
    // The Conversation list is emptied rather than left showing the Space the
    // owner has left, and a fresh Conversation gives them a composer to work in.
    sidebar.paintConversations(name, []);
    startConversation(name);
    notice(`could not list conversations: ${error?.message ?? error}`);
    // No restore on this path on purpose: the notice is in the transcript, and a
    // Module drawn over it would hide the one sentence saying what is missing.
    return;
  }
  if (conversations.length > 0) openConversation(name, conversations[0].path);
  else startConversation(name);
  if (restore) await restoreDestination(name, restore, await listing);
}

// ── Attachments ───────────────────────────────────────────────────────────────

/**
 * What the owner has chosen and not yet sent (docs/adr/0014).
 *
 * Nothing is refused for its type: the size and the count are the only limits,
 * they are checked here where the sizes are already known, and again on the
 * route. What the Model can do with a file is said, not enforced.
 */
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_ATTACHMENTS = 5;

function addAttachments(files) {
  for (const file of files) {
    if (state.attachments.length + state.storedAttachments.length >= MAX_ATTACHMENTS) {
      notice(`at most ${MAX_ATTACHMENTS} files can ride on one message — ${file.name} was not added`);
      continue;
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      notice(
        `${file.name} is ${formatBytes(file.size)} — the limit is ${formatBytes(MAX_ATTACHMENT_BYTES)}, so it was not added`,
      );
      continue;
    }
    if (file.size === 0) {
      notice(`${file.name} is empty, so it was not added`);
      continue;
    }
    state.attachments.push(file);
  }
  paintAttachments();
}

function removeAttachment(file) {
  state.attachments = state.attachments.filter((candidate) => candidate !== file);
  paintAttachments();
}

/** Drop one of the Attachments a Revert brought back: this message will not carry it. */
function removeStoredAttachment(path) {
  state.storedAttachments = state.storedAttachments.filter((candidate) => candidate !== path);
  paintAttachments();
}

function paintAttachments() {
  ui.attachmentList.replaceChildren();
  ui.attachmentList.hidden = state.attachments.length + state.storedAttachments.length === 0;

  const chip = (label, size, remove) => {
    const node = element("div", "attachment-chip");
    node.setAttribute("role", "listitem");
    node.append(element("span", "attachment-chip-name", label));
    if (size) node.append(element("span", "attachment-chip-size", size));
    const button = element("button", "attachment-chip-remove", "✕");
    button.type = "button";
    button.title = `Remove ${label}`;
    button.setAttribute("aria-label", `Remove ${label}`);
    button.addEventListener("click", remove);
    node.append(button);
    ui.attachmentList.append(node);
  };

  // The reverted message's own Attachments first, in the order it carried them, and
  // anything added since after them (docs/issues/0059). No size: the file is in the
  // Space, not in the browser, and asking the server for a figure the owner already
  // saw once would be a fetch per chip.
  for (const path of state.storedAttachments) {
    chip(path, "", () => removeStoredAttachment(path));
  }
  for (const file of state.attachments) {
    chip(file.name, formatBytes(file.size), () => removeAttachment(file));
  }

  // The one thing the owner cannot see for themselves, said before they send
  // rather than discovered afterwards.
  const images = state.attachments.some((file) => file.type.startsWith("image/"));
  const note =
    images && !state.modelAcceptsImages
      ? "this Model cannot see images — the file will be saved to the Space"
      : "";
  ui.attachmentNote.textContent = note;
  ui.attachmentNote.hidden = note === "";
}

/**
 * Upload everything in the composer, and report what did not make it.
 *
 * On send, not on selection, so a file the owner changed their mind about never
 * lands in the Space.
 */
async function uploadAttachments() {
  const stored = [];
  for (const file of state.attachments) {
    try {
      const attachment = await uploadAttachment(state.space, file);
      stored.push(attachment.path);
    } catch (error) {
      notice(`${file.name} was not attached: ${error?.message ?? error}`);
    }
  }
  return stored;
}

ui.attach.addEventListener("click", () => ui.attachInput.click());
ui.attachInput.addEventListener("change", () => {
  addAttachments([...ui.attachInput.files]);
  // Cleared so choosing the same file twice in a row still fires `change`.
  ui.attachInput.value = "";
});

// Dropping on the chat pane attaches, which is the desktop half of 0011. The
// outline is on while dragging because a drop target nobody can see is a drop
// target nobody finds.
let dragDepth = 0;
const carriesFiles = (event) => [...(event.dataTransfer?.types ?? [])].includes("Files");
ui.chatContainer.addEventListener("dragenter", (event) => {
  if (!carriesFiles(event)) return;
  event.preventDefault();
  dragDepth += 1;
  ui.chatContainer.classList.add("drop-target");
});
ui.chatContainer.addEventListener("dragover", (event) => {
  if (carriesFiles(event)) event.preventDefault();
});
ui.chatContainer.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) ui.chatContainer.classList.remove("drop-target");
});
ui.chatContainer.addEventListener("drop", (event) => {
  if (!carriesFiles(event)) return;
  event.preventDefault();
  dragDepth = 0;
  ui.chatContainer.classList.remove("drop-target");
  addAttachments([...(event.dataTransfer?.files ?? [])]);
});

// ── Composer ──────────────────────────────────────────────────────────────────

async function submit() {
  const text = ui.text.value.trim();
  log("submit clicked", {
    chars: text.length,
    attachments: state.attachments.length + state.storedAttachments.length,
    ready: state.ready,
    busy: state.busy,
    reverting: Boolean(state.reverting),
    connection: state.connection,
  });

  // A Revert moves the Conversation back and continues it in one operation.
  if (state.reverting) {    if (!text) {
      // Refused rather than silently dropping messages and sending nothing.
      notice("a reverted message cannot be empty — nothing was changed");
      return;
    }
    // The Attachments that came back with the message are Space paths already, so
    // only files added since have anything to upload (docs/adr/0014).
    const added = state.attachments.length > 0 ? await uploadAttachments() : [];
    if (state.attachments.length > 0 && added.length === 0 && state.storedAttachments.length === 0) {
      notice("nothing was attached — message not sent");
      return;
    }
    const sent = stream.revert(state.reverting.entryId, {
      kind: "message",
      text,
      attachments: [...state.storedAttachments, ...added],
    });
    if (!sent) {
      notice("not connected — message not sent, try again in a moment");
      return;
    }
    // The server repaints every client with the moved history and this message,
    // so no bubble is drawn here.
    state.reverting = undefined;
    cancelQuestionRevert();
    state.storedAttachments = [];
    state.attachments = [];
    paintAttachments();
    ui.text.value = "";
    autosize();
    paintStatus();
    return;
  }

  // A message with an Attachment and no text is a real message: "deal with
  // this" is what the photograph is for.
  if (!text && state.attachments.length === 0) return;

  const attachments = state.attachments.length > 0 ? await uploadAttachments() : [];
  if (state.attachments.length > 0 && attachments.length === 0) {
    // Everything failed to upload. Sending the message anyway would describe
    // files that are not there.
    notice("nothing was attached — message not sent");
    return;
  }

  // While the agent is running, a message steers it rather than queueing a
  // whole new turn.
  const sent =
    state.busy && attachments.length === 0
      ? stream.steer(text)
      : stream.prompt(text, attachments);
  log("sent", sent);
  if (!sent) {
    // Never fail silently: a dropped message with no explanation is
    // indistinguishable from a broken button.
    notice("not connected — message not sent, try again in a moment");
    return;
  }
  // Talking is allowed instead of answering — that is true of a live Question and so
  // it is true of a re-presented one — and having done so, the Revert the owner
  // walked away from is not still armed halfway up the transcript
  // (docs/issues/0060).
  cancelQuestionRevert();
  renderer.userBubble(
    attachments.length > 0 ? [text, `Attached: ${attachments.join(", ")}`].filter(Boolean).join("\n\n") : text,
  );
  state.attachments = [];
  paintAttachments();
  ui.text.value = "";
  autosize();
}

function autosize() {
  ui.text.style.height = "auto";
  ui.text.style.height = `${Math.min(ui.text.scrollHeight, window.innerHeight * 0.4)}px`;
}

ui.text.addEventListener("input", autosize);
ui.text.addEventListener("keydown", (event) => {
  // The completion popup gets first refusal on the keys it owns while it is open:
  // Enter picks a Module there and sends the message here, and which of those
  // happens must not depend on listener order (docs/issues/0036).
  if (completion.handleKeydown(event)) return;
  // Records ⌘⇧V for the `paste` event that follows it, and claims no key.
  paste.handleKeydown(event);
  // Enter sends; Shift+Enter is a newline. On touch keyboards Enter is a
  // newline, since there is no Shift to hold.
  const touch = window.matchMedia("(pointer: coarse)").matches;
  if (event.key === "Enter" && !event.shiftKey && !touch) {
    event.preventDefault();
    void submit();
  }
});

ui.send.addEventListener("click", () => void submit());
ui.stop.addEventListener("click", () => stream.abort());
ui.cancelRevert.addEventListener("click", cancelRevert);
ui.newConversation.addEventListener("click", () => startConversation());

// ── Scroll to bottom ──────────────────────────────────────────────────────────

/**
 * Offered only when the transcript is not following its tail.
 *
 * Scrolling up mid-answer deliberately stops the transcript chasing the tail
 * (`noteScroll` in render.js), which otherwise leaves no way back but a long
 * flick. The predicate is the renderer's, so the button appears exactly when
 * the follow rule has let go.
 *
 * Reads the renderer's remembered answer rather than measuring again: this runs
 * from the `scroll` handler, which has just told the renderer, and from the frame
 * the renderer settles its scroll in — both of which are one layout read already.
 */
function updateScrollButton() {
  const away = !renderer.following;
  if (away) {
    // Anchored to the composer, which grows as the owner types.
    const bar = document.querySelector(".chat-input-bar").getBoundingClientRect();
    ui.scrollBottom.style.bottom = `${window.innerHeight - bar.top + 12}px`;
    ui.scrollBottom.style.right = `${Math.max(window.innerWidth - bar.right + 8, 12)}px`;
  }
  ui.scrollBottom.hidden = !away;
  ui.scrollBottom.classList.toggle("show", away);
}

// The one place a layout read for the tail is free: layout is current inside a
// scroll handler. Everything else reads what the renderer remembers.
ui.history.addEventListener(
  "scroll",
  () => {
    renderer.noteScroll();
    updateScrollButton();
  },
  { passive: true },
);
window.addEventListener("resize", () => {
  renderer.noteScroll();
  updateScrollButton();
});
ui.scrollBottom.addEventListener("click", () => {
  renderer.scrollToBottom();
  updateScrollButton();
});
// Content arriving while the owner is reading further up also changes the
// answer, and appending fires no scroll event.
renderer.onContentChange = updateScrollButton;

// ── Escape ────────────────────────────────────────────────────────────────────

/**
 * Escape closes what the owner opened: the composer's completion popup, then a
 * Memory file or a Module, then the row menu, then the mobile sidebar — the last
 * two live in the sidebar, so it decides between them.
 *
 * Not the Question card. Its × means "carry on without an answer", which is a
 * real instruction to Minerva, and Escape is the key people press without
 * reading. The confirm overlay handles its own Escape (confirm.js) and owns the
 * key while it is up.
 */
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (document.getElementById("styled-confirm-overlay")) return;
  // The completion popup normally consumes its own Escape in the composer's
  // handler; this is the case where focus has moved on and it is still up.
  if (completion.close()) return;
  if (memory.close()) return;
  if (moduleView.close()) return;
  sidebar.closeTopLayer();
});

// ── Boot ──────────────────────────────────────────────────────────────────────

/** Feed one event through the same path a live event takes. */
function dispatchEvent(event) {
  if (event.type === "agent_start") state.busy = true;
  if (event.type === "agent_settled") state.busy = false;
  // pi's own events, so this is true of an automatic Compaction as much as of one the
  // owner asked for — which is the reason Minerva added no control message of its own
  // for it (docs/issues/0057). `render.js` draws the transcript lines; this is the
  // status line and the composer.
  if (event.type === "compaction_start") state.compacting = true;
  if (event.type === "compaction_end") state.compacting = false;
  // However it ended — answered here, answered on another device, or cancelled
  // by Stop — Minerva is no longer waiting on the owner.
  if (event.type === "tool_execution_end" && event.toolCallId === state.question) {
    state.question = undefined;
  }
  paintStatus();
  renderer.handleEvent(event);
  // The bubbles drawn from what was just typed carry no session entry id, so
  // they have no Revert control until the file names them. That is the whole
  // reason for this, and it is a patch rather than a repaint (docs/issues/0043).
  if (event.type === "agent_settled") void refreshTranscript();
  // A turn is when Minerva writes Memory, so the end of one is when the list can
  // have changed. Client-side and one listing per settled turn: the server keeps
  // no per-client state, and nothing here watches the filesystem.
  //
  // The same rule reaches the Conversations, for the same reason: a Turn is also
  // when a Conversation gains its first message, and `listConversations` filters on
  // `messageCount > 0`, so a brand-new Conversation has no row until one exists. The
  // `ready` listing runs too early to see it — pi persists the owner's message as
  // the turn starts — and before this the next listing could be a navigation or a
  // reload away. Here it is the first moment the file is certain to say so.
  if (event.type === "agent_settled" && state.space && !DEMO) {
    void sidebar.refreshMemory(state.space);
    void refreshConversations(state.space);
  }
}

/**
 * Bring the transcript up to date with the session file, ids and all.
 *
 * Patched, not repainted (docs/issues/0043): the bubbles just drawn from what was
 * typed gain their entry ids and with them their Revert control, and everything
 * else on screen stays in the DOM, nodes and all. A full `renderHistory` is the
 * fallback for a transcript the file cannot be reconciled with — and it is what
 * arriving at a Conversation still draws.
 */
async function refreshTranscript() {
  if (!state.space || !state.sessionFile || state.reverting) return;
  let entries;
  try {
    entries = await fetchHistory(state.space, state.sessionFile);
  } catch (error) {
    log("transcript refresh failed", String(error));
    return;
  }
  if (renderer.patchHistory(entries)) return;
  // Worth a line: a fallback that is happening every Turn is this patch not
  // working, and it looks exactly like the code that was here before.
  log("transcript could not be patched — repainting");
  renderer.renderHistory(entries);
}

async function boot() {
  log("boot", location.href);
  // `/?demo=1` replays a canned event sequence: no provider, no credentials, no
  // agent. Used to work on the shell and the stylesheet.
  if (DEMO) {
    state.space = "sports (demo)";
    state.connection = "open";
    state.ready = true;
    const { runDemo, DEMO_MEMORY, DEMO_MODULES, DEMO_SKILLS } = await import("./demo.js");
    // The `/` popup names one of Minerva's own Skills, which `/?demo=1` never asks
    // the server for — so the canned list stands in for `/api/capabilities`
    // (docs/adr/0024).
    completion.setSkills(DEMO_SKILLS);
    // The Memory section is drawn from a canned list: `/?demo=1` runs with no
    // server-side Space, and an empty section would not show the markup. The
    // rows, the Markdown and the refusal for a file that is not here are the real
    // ones (docs/issues/0019). The text behind the rows is `demoMemory()`, which
    // the canned Module reads through `api.memory` as well.
    sidebar.paintMemory(DEMO_MEMORY);
    // The canned Module goes through the real list, the real mount, the real
    // shadow root and the real `api`, so the whole path can be eyeballed with no
    // Space on disk — and opens straight away, because a Module is a destination
    // and `/?demo=1` is the only place to see one.
    if (!MODULES_OFF) {
      sidebar.paintModules(DEMO_MODULES);
      await openModule(DEMO_MODULES[0]);
    }
    paintStatus();
    await runDemo(renderer, dispatchEvent, askQuestion);
    return;
  }

  state.spaces = await fetchSpaces();
  log("spaces", state.spaces.map((space) => space.name));
  // Whether the Model can see an image changes what the composer says about an
  // Attachment, never whether one is allowed (docs/adr/0014). Minerva's own Skills
  // ride along: they are the same in every Space and fixed for the process lifetime,
  // so the composer's completion is filled once here and never followed again
  // (docs/adr/0024). A failure here is not worth stopping the page for: the
  // optimistic default costs a note that does not appear, and a `/` that lists
  // nothing.
  void fetchCapabilities()
    .then((capabilities) => {
      state.modelAcceptsImages = capabilities.modelAcceptsImages !== false;
      completion.setSkills(capabilities.skills ?? []);
      paintAttachments();
    })
    .catch((error) => log("capabilities failed", error?.message ?? error));
  paintSpaces();
  paintStatus();
  if (state.spaces.length === 0) {
    state.hint = state.spaces.hint
      ? `No Spaces found — ${state.spaces.hint}`
      : "No Spaces found — create a directory under the spaces root";
    paintStatus();
    return;
  }
  const space = spaceToOpen(state.spaces);
  // Read before anything opens: landing in a Space records a place of its own, so
  // the restore has to be decided from what was remembered before this boot moved
  // (docs/issues/0035).
  await selectSpace(space, { restore: destinationToOpen(space) });
}

// A failure in here would otherwise leave a dead page with a button that does
// nothing and says nothing.
boot().catch((error) => {
  console.error("[minerva] boot failed", error);
  notice(`could not start: ${error?.message ?? error}`);
  paintStatus();
});
