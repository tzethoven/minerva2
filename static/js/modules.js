/**
 * The Module view: a Space's mini-app, mounted in the chat pane.
 *
 * A Module is a **destination**, not a layer over a Conversation (docs/adr/0016):
 * it opens with no Conversation open at all, and if one is open it carries on
 * behind — the socket stays attached and the turn keeps streaming, so leaving the
 * Module shows whatever arrived meanwhile.
 *
 * `module.js` runs at Minerva's origin and imports nothing from `static/js/`. It
 * used to be a document in an opaque-origin iframe, and dropping the frame means
 * paying deliberately for the four things the frame gave away free. All four live
 * in this file, because each of them is invisible when it works:
 *
 * - **A shadow root.** Style encapsulation in both directions with no origin, and
 *   custom properties pierce it — so a Module gets the Theme, which is the thing a
 *   panel could never have. The shell's own base sheet is adopted into the root,
 *   so a Module that sets no styles already looks like Minerva.
 * - **A managed lifecycle.** Timers and listeners are registered through `api` and
 *   disposed on unmount. Discarding the frame used to be the only "stop" a Module
 *   had; without this a leaked `setInterval` outlives the Module that started it,
 *   and the remount at the end of a Turn would leave the old copy running under
 *   the new one.
 * - **An error boundary.** A `mount` that throws or rejects renders the failure in
 *   the Module's own place, and the way back to the Conversation still works. That
 *   is ADR 0004's promise restated without an iframe — downgraded from an origin
 *   boundary to this, knowingly.
 * - **Safe mode is the shell's** (`?modules=off` in `app.js`), because a Module
 *   that breaks the shell has to be fixable without loading it at all.
 *
 * **`api` is frozen, and carries identity, the lifecycle, Module State, Memory,
 * Errands and `fetch`.** Freezing is a
 * convention that prevents accidents, not a control: a Module at Minerva's origin
 * can call any endpoint it likes whatever this object offers (docs/adr/0016), and
 * that is argued there rather than pretended away here.
 */

import { element } from "./dom.js";

/** What the Module's own file is called, for the error a missing export gets. */
const MODULE_ENTRY = "module.js";

/**
 * The stylesheet the shell adopts into every Module's shadow root.
 *
 * Two jobs, and the second is newer than the first. A Module that sets no styles has
 * to be legible and in the Theme's colours — so everything here is `var(--…)` with a
 * fallback, because custom properties are what crosses a shadow boundary and that is
 * the whole reason a Module is in one rather than in a frame.
 *
 * And **the shell decides a Module's shape** (docs/adr/0020): `.module-root` is this
 * file's element rather than the Module's, capped at the same `--column-max` the
 * transcript uses, on a condensed scale with a floor under the tap targets. That
 * makes this sheet — deliberately, and in a bounded way — an API a Module is written
 * against. Four names: `.module-root`, `--column-max`, `.module-row`, `.module-actions`. Modules in
 * the owner's Spaces depend on them and cannot be refactored from here, so add,
 * never rename; the argument for stopping at four is in the ADR.
 */
export const MODULE_BASE_CSS = `
:host { display: block; color: var(--fg, #abb2bf); font: 13px/1.45 system-ui, -apple-system, sans-serif; }
* { box-sizing: border-box; }
/* The shell's own element: mount(el, api) is handed this one. */
.module-root { max-width: var(--column-max, 800px); margin-inline: auto; padding: 10px 12px; }
h1, h2, h3 { margin: 0 0 6px; line-height: 1.25; }
h1 { font-size: 17px; }
h2 { font-size: 14px; }
h3 { font-size: 13px; }
p { margin: 0 0 6px; }
ul, ol { margin: 0 0 6px; padding-left: 18px; }
a { color: var(--accent, var(--blue, #61afef)); }
code, pre { font-family: var(--mono-font, ui-monospace, monospace); font-size: 12px; }
label { display: inline-flex; align-items: center; gap: 6px; min-height: 32px; }
button, input, select, textarea {
  font: inherit;
  color: inherit;
  background: var(--bg-alt, rgba(127, 127, 127, 0.12));
  border: 1px solid var(--border, rgba(127, 127, 127, 0.35));
  border-radius: 5px;
  padding: 4px 9px;
  /* The density is bought out of the whitespace and never out of the tap target:
     a Module is used one-handed, and 32px is the floor the shell guarantees. */
  min-height: 32px;
}
/* A field holds characters, so its floor is measured in them. Not a width: an input
   keeps the intrinsic size the browser gives it and a Module is free to size it,
   but it cannot be crushed below something typeable — and because min-width beats
   width, this reaches a field a Module has pinned too narrow. A Module that really
   does want a two-digit box says so with its own min-width. */
input:not([type="checkbox"]):not([type="radio"]), select, textarea { min-width: 10ch; }
/* The browser's chevron sits against the border; drawn here with room on its right. */
select {
  appearance: none; -webkit-appearance: none;
  padding-right: 30px;
  /* Lucide's chevron-down (ISC), in the Theme's text colour: \`--chevron\`, set by the Shell's
     theme.js, since an SVG background can't use currentColor. Grey where nothing sets it. */
  background-image: var(--chevron, url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23888' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E"));
  background-position: right 9px center;
  background-size: 16px 16px;
  background-repeat: no-repeat;
  background-color: var(--bg-alt, rgba(127, 127, 127, 0.12));
}
button { cursor: pointer; min-width: 32px; }
textarea { min-height: 56px; }
input[type="checkbox"], input[type="radio"] {
  accent-color: var(--accent, var(--blue, #61afef));
  padding: 0;
  min-height: 0;
  width: 18px;
  height: 18px;
  flex: none;
}
hr { border: none; border-top: 1px solid var(--border, rgba(127, 127, 127, 0.35)); margin: 8px 0; }
/* One line item, and a row of buttons. Every Module turns out to have both, and
   before this each one named and sized them itself. Prefixed like .module-root and
   .module-error, because an unprefixed name like "row" is one a Module coins for
   itself — and it would win, silently, so the shell's default would look broken. */
.module-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 32px;
  padding: 5px 8px;
  border: 1px solid var(--border, rgba(127, 127, 127, 0.35));
  border-radius: 5px;
}
.module-row + .module-row { margin-top: 4px; }
.module-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.module-error {
  max-width: var(--column-max, 800px);
  margin: 10px auto;
  padding: 8px 10px;
  border: 1px solid var(--red, #e06c75);
  border-radius: 5px;
  white-space: pre-wrap;
  word-break: break-word;
  font-size: 12px;
}
.module-error-title { color: var(--red, #e06c75); font-weight: 600; }
`;

/**
 * Build one Module's `api`, and the way to dispose of everything it registered.
 *
 * The registrations are the point. A Module is written by a Model and edited
 * mid-use, so "stop doing things" has to be something the shell can do *to* it
 * rather than something it is trusted to do for itself.
 *
 * @param {object} transports how a Module reaches the Space: `state` for its own
 *        `state/`, `memory` for what Minerva knows, `errand` for the one piece of
 *        work it may ask a Model for, `fetch` for the web outside the machine
 */
function managedApi(
  space,
  module,
  {
    state: stateTransport,
    memory: memoryTransport,
    errand: errandTransport,
    fetch: fetchTransport,
  } = {},
) {
  const timeouts = new Set();
  const intervals = new Set();
  const listeners = [];
  /** Set on disposal, so a timer that got one last tick in cannot still write. */
  let disposed = false;

  /**
   * One call out of the Module into the Space, with the three things every one of
   * them needs.
   *
   * A refusal from the server arrives as `{ error }` and leaves here as a
   * rejection, because a Module's code is ordinary JS and `try`/`catch` is how it
   * reports that a tick did not save, or that a Memory file would not open. A
   * missing transport is the same shape rather than a `TypeError`, so a Module
   * mounted where a Space is not says so in its own words.
   *
   * And a call from a disposed Module is refused outright: an interval that fired
   * once more during teardown writing over the state of the copy that replaced it
   * is the failure the remount would produce (docs/adr/0018), and it would look
   * like the owner's tick being lost. A *read* from a disposed Module could do no
   * harm, and is refused on the same line anyway — a Module the shell has stopped
   * is stopped, and one rule is easier to write a Module against than two.
   */
  async function reach(what, transport, absent, call) {
    if (disposed) throw new Error(`${module.name} has been unmounted, so ${what} was not run`);
    if (!transport) throw new Error(`${absent} is not available here, so ${what} was not run`);
    const result = await call();
    if (result?.error) throw new Error(result.error);
    return result ?? {};
  }

  /** One Module State call: the Module's own `state/`. */
  const stateCall = (what, call) => reach(what, stateTransport, "Module State", call);
  /** One Memory call: what Minerva knows about this Space. */
  const memoryCall = (what, call) => reach(what, memoryTransport, "Memory", call);
  /** One Errand: the piece of work this Module asks Minerva to do. */
  const errandCall = (what, call) => reach(what, errandTransport, "An Errand", call);
  /** One fetch: the web, through Minerva. */
  const fetchCall = (what, call) => reach(what, fetchTransport, "Fetching the web", call);

  /**
   * Whether the owner's tap is still what is running.
   *
   * An Errand requires transient activation (docs/adr/0019). ADR 0016 dropped this
   * requirement and traded it for a pile of Conversations being its own
   * mitigation; both halves of that inverted — a dashboard is deterministic now, so
   * nothing legitimate wants a Model at mount time, and an Errand deliberately
   * leaves no pile to see. It is free for every use case that is left, because all
   * of them follow a tap, and it makes the accident that actually happens — a Model
   * reaching for `setInterval` — impossible rather than merely visible.
   *
   * Like every boundary in ADR 0016 it is a convention, not a control: a Module at
   * Minerva's origin can `fetch` the endpoint itself. It catches the accident.
   *
   * **A browser with no `navigator.userActivation` is allowed through.** Safari
   * 16.4+ and Firefox both have it, so this is an old browser rather than a
   * loophole — and refusing there would break every Module on that browser to
   * enforce a convention against a Model that is not being hostile.
   */
  function taps(what) {
    const activation = window.navigator.userActivation;
    if (!activation || activation.isActive) return;
    throw new Error(
      `${what} needs a tap: call api.errand.run() straight from the event handler, ` +
        `before any await. The browser only counts the owner's gesture for a moment.`,
    );
  }

  /**
   * A whole document, as JSON text.
   *
   * Serialised here rather than on the server because this is where the value
   * still exists: a `Set`, a `Date`, a function or a cycle is a mistake a Model
   * makes in the Module's own code, and the error has to name the document rather
   * than arrive as a body the server cannot parse.
   */
  function serialise(name, value) {
    let json;
    try {
      json = JSON.stringify(value);
    } catch (error) {
      throw new Error(`${name} was not saved: ${error?.message ?? String(error)}`);
    }
    if (json === undefined) {
      throw new Error(`${name} was not saved: ${typeof value} is not a JSON document`);
    }
    return json;
  }

  const api = {
    /** The Space this Module belongs to. A Module never reaches across Spaces. */
    space,
    /** Which Module this is: its name, its directory, its place in the Space. */
    module: Object.freeze({
      name: module.name,
      id: module.id,
      path: module.path,
      version: module.version,
    }),

    /**
     * Module State: what this Module holds (docs/adr/0016).
     *
     * JSON documents in the Module's own `state/`, named by the Module, written
     * whole — **last write wins**, and no patch verb, because a path language is
     * a thing a Model has to get right on every call where read-modify-write in
     * the Module's own JS is ordinary code.
     *
     * This is the only durable store a Module has. `localStorage` survives
     * nothing that matters — not the other device, not the owner's other browser,
     * and it is invisible to Minerva, so a Module that used it would be one
     * Minerva cannot read or repair from a Conversation.
     */
    state: Object.freeze({
      /** The document names in this Module's `state/`. */
      async list() {
        const result = await stateCall("state.list()", () => stateTransport.list(space, module));
        return result.documents ?? [];
      },
      /** The parsed document, or `undefined` when it has never been written. */
      async read(name) {
        const result = await stateCall(`state.read(${name})`, () =>
          stateTransport.read(space, module, name),
        );
        return result.found ? result.value : undefined;
      },
      /** Write the document whole. Resolves when it is on disk. */
      async write(name, value) {
        const json = serialise(name, value);
        await stateCall(`state.write(${name})`, () =>
          stateTransport.write(space, module, name, json),
        );
      },
      /** Remove the document. Resolves to whether there was one. */
      async delete(name) {
        const result = await stateCall(`state.delete(${name})`, () =>
          stateTransport.delete(space, module, name),
        );
        return Boolean(result.deleted);
      },
    }),

    /**
     * This Space's Memory: what Minerva knows (docs/issues/0031).
     *
     * **Read, never write.** Memory is written and revised by Minerva in a turn
     * (docs/adr/0002, and *Memory* in CONTEXT.md), so there is no third verb here
     * and its absence is the design rather than an oversight. Nor does `api.errand`
     * provide one: an Errand reduces the Module's *own* state document and writes
     * nothing else (docs/adr/0019). What a Module wants remembered is remembered
     * when the owner next talks in the Space, with `MODULE.md` telling Minerva to
     * read the Module's state and roll it up — slower, and the point, because there
     * is a transcript in the sidebar explaining why a file changed.
     *
     * The scope is Memory and nothing else — not `.sessions/`, which holds every
     * message the owner ever sent in this Space, and not another Module's
     * directory or `state/`. That last one is the point rather than a restriction:
     * **a dashboard showing progress over past workouts reads Memory**, so one
     * Module's storage layout never becomes another Module's dependency. Where the
     * line actually falls is `readMemoryFile` in `src/memory.ts` — the same rule
     * the owner's own Memory view is drawn from, so there is one answer to what a
     * path in a Space means.
     */
    memory: Object.freeze({
      /**
       * The Space's Memory files: `{ path, bytes, modified }`, plus the two flags
       * `listMemory` sets — `brief` on the Space Brief, `attachment` on a file the
       * owner gave Minerva. Passed through rather than filtered, because a Module
       * showing what a Space remembers wants to be able to tell them apart.
       */
      async list() {
        const result = await memoryCall("memory.list()", () => memoryTransport.list(space));
        return result.memory ?? [];
      },
      /**
       * One Memory file, as text.
       *
       * Rejects with the server's sentence when the path is not Memory — which
       * names where to look instead — so a Module can say why rather than drawing
       * an empty panel.
       */
      async read(path) {
        const result = await memoryCall(`memory.read(${path})`, () =>
          memoryTransport.read(space, path),
        );
        return result.text;
      },
    }),

    /**
     * An Errand: the one piece of work a Module asks a Model for
     * (docs/issues/0032, docs/adr/0019).
     *
     * A Module State document, an action, and the shape of the document that should
     * replace it. The server reads `state/<document>.json`, hands it to the Model as
     * the current state, and the Model finishes by calling a `result` tool whose
     * parameter schema is this `schema` and whose write is the same one
     * `api.state.write` performs. So there is no reply to parse, and nothing to do
     * with the resolved value except draw it: it is already on disk.
     *
     * **Only where language is needed.** If the next state is a deterministic
     * function of the old one — ticking an exercise, totalling a set, finishing a
     * checklist — that is ordinary JS and `api.state.write`, and it is free and
     * instant. An Errand is for conversion, judgement, and turning something pasted
     * in into structure. A Module reaching for a Model to do arithmetic is the
     * expensive mistake here.
     *
     * Three verbs' worth of absence, and each is the design rather than an
     * oversight: no `cancel` and no way to steer or abort — one in flight plus a
     * server-side timeout bounds the damage, and a second way to end an Errand is a
     * second thing every Module has to get right — and no way to answer a Question,
     * because an Errand has no Question to answer: `ask_user_question` is not among
     * its tools, since there is no Conversation to draw the card in.
     */
    errand: Object.freeze({
      /**
       * Run one. Resolves with the document the Model wrote, already on disk.
       *
       * **Call it from the event handler, not after an `await`.** Transient
       * activation expires, so a Module that reads its state first and then asks is
       * refused — read what you need before the handler, or ask first and read the
       * resolved value.
       *
       * Rejects with a sentence for every refusal, and each of them is worth
       * showing: the schema is outside the flat subset, one Errand is already in
       * flight, the document moved while the Model was thinking, the Model finished
       * without writing, or it ran out of time. In every one of those the document
       * is untouched and the Module may try again.
       */
      async run({ document, action, schema } = {}) {
        // Before the transport, so the refusal names the gesture rather than
        // arriving as a server error about a request that should not have been made.
        taps(`errand.run(${document})`);
        const result = await errandCall(`errand.run(${document})`, () =>
          errandTransport.run(space, module, { document, action, schema }),
        );
        return result.value;
      },
      /**
       * Whether this Module already has an Errand running, asked of the server.
       *
       * The server is the only place that knows: the promise `run()` returned dies
       * with the page, so a Module that remounted mid-Errand — the owner glanced at
       * the Conversation behind and came back — has no other way to find out. Without
       * it the Module shows an unchanged document, no spinner, and refuses the next
       * tap in a way that reads as a bug.
       */
      async inFlight() {
        const result = await errandCall("errand.inFlight()", () =>
          errandTransport.inFlight(space, module),
        );
        return Boolean(result.inFlight);
      },
    }),

    /**
     * `api.fetch(url)`: the web, through Minerva (docs/issues/0033).
     *
     * **Proxied through the server, and that is the whole design.** A browser will
     * not let a page read most APIs it does not own, so `window.fetch` fails on the
     * majority of useful URLs; and this browser is on the owner's tailnet, so
     * `window.fetch` would also walk straight past the rule that Minerva reaches
     * only the public internet (docs/adr/0013). Going through the server keeps both
     * halves: no CORS, and every address checked where the socket is opened, per
     * redirect hop.
     *
     * **It resolves to the browser's own `Response`**, so `await
     * (await api.fetch(u)).json()` is exactly what it looks like, and `.ok`,
     * `.status` and `.text()` are the platform's. `response.url` is where the bytes
     * came from after redirects, not this Minerva route.
     *
     * Three limits, and each is the design rather than a gap:
     *
     *  - **A URL and nothing else.** No method, no headers, no body, no
     *    credentials — a GET of a public URL. Authenticated APIs are deliberately
     *    out of scope: a key in a Space is readable by every Model in it and lands
     *    in the owner's git history, so a key that is genuinely needed becomes
     *    Minerva's own configuration instead. A second argument is **refused** here
     *    rather than ignored, because a Module that silently sent no `Authorization`
     *    header would look like an API that rejects a good key.
     *  - **Refused, not truncated, past the size cap**, because half a JSON
     *    document is a parse error in the Module's own code that nothing can
     *    diagnose.
     *  - **A refusal rejects with a sentence** — an address that is not on the
     *    public internet, a URL that is not one, a body too big — while an HTTP
     *    error the *site* sent resolves normally with `ok: false`. Minerva refusing
     *    to go somewhere and an API saying no are different problems, and only the
     *    first one is Minerva's to explain.
     *
     * **No gesture is required**, unlike `api.errand.run`: a dashboard refreshing
     * itself on open is the case this exists for, and it costs nothing but the
     * owner's bandwidth. `window.fetch` is not blocked either, and cannot be — the
     * CSP that could have belonged to a frame (docs/adr/0016). This is the
     * *supported* route, which is a convention, and the authoring skill is where it
     * is stated.
     */
    async fetch(url, ...rest) {
      if (rest.length > 0) {
        throw new Error(
          `api.fetch(${url}) takes a URL and nothing else: no method, no headers and no ` +
            `credentials. Minerva fetches public URLs; an authenticated API is not supported.`,
        );
      }
      return fetchCall(`fetch(${url})`, () => fetchTransport.get(space, module, String(url)));
    },

    setTimeout(handler, ms, ...args) {
      const id = window.setTimeout(
        (...called) => {
          timeouts.delete(id);
          handler(...called);
        },
        ms,
        ...args,
      );
      timeouts.add(id);
      return id;
    },
    clearTimeout(id) {
      timeouts.delete(id);
      window.clearTimeout(id);
    },
    setInterval(handler, ms, ...args) {
      const id = window.setInterval(handler, ms, ...args);
      intervals.add(id);
      return id;
    },
    clearInterval(id) {
      intervals.delete(id);
      window.clearInterval(id);
    },

    /**
     * A listener on anything outside the Module's own element.
     *
     * Inside its element a Module can use `addEventListener` directly: that
     * element is discarded on unmount and takes its listeners with it. What needs
     * registering is a listener on `window`, `document` or a shared object, which
     * survives the element and keeps calling into a Module that is gone.
     */
    addEventListener(target, type, handler, options) {
      target.addEventListener(type, handler, options);
      listeners.push({ target, type, handler, options });
    },
    removeEventListener(target, type, handler, options) {
      target.removeEventListener(type, handler, options);
      const at = listeners.findIndex(
        (entry) => entry.target === target && entry.type === type && entry.handler === handler,
      );
      if (at >= 0) listeners.splice(at, 1);
    },
  };

  return {
    api: Object.freeze(api),
    dispose() {
      disposed = true;
      for (const id of timeouts) window.clearTimeout(id);
      for (const id of intervals) window.clearInterval(id);
      for (const { target, type, handler, options } of listeners) {
        try {
          target.removeEventListener(type, handler, options);
        } catch {
          /* a target that has gone away has already stopped calling back */
        }
      }
      timeouts.clear();
      intervals.clear();
      listeners.length = 0;
    },
  };
}

/**
 * Mount the Module view.
 *
 * @param {object} options
 * @param {HTMLElement} options.root    the container that replaces the transcript
 * @param {HTMLElement} options.title   where the Module's name goes
 * @param {HTMLElement} options.meta    where its description goes
 * @param {HTMLElement} options.slot    where the shadow host is put
 * @param {HTMLElement} options.close   the way back to the Conversation
 * @param {() => void} options.onChange called whenever a Module opens or closes
 * @param {(space: string, module: object) => Promise<object>} options.loadModule
 *        `await import()` of the Module's real URL. Passed in so `/?demo=1` can
 *        mount a canned Module through this exact path.
 * @param {(space: string, module: object) => string|undefined} [options.styleUrl]
 *        where the Module's `module.css` is served, when it has one
 * @param {object} [options.state] the four state verbs, as
 *        `{ list, read, write, delete }` taking `(space, module, name, json)`.
 *        Passed in for the same reason `loadModule` is: `/?demo=1` has no Space on
 *        disk, so it hands over a browser-local one and the Module cannot tell.
 * @param {object} [options.memory] the two Memory verbs, as `{ list, read }`
 *        taking `(space, path)`. Two and not three: a Module reads Memory and
 *        Minerva writes it (docs/adr/0002).
 * @param {object} [options.errand] the two Errand verbs, as `{ run, inFlight }`
 *        taking `(space, module, request)`. Passed in for the same reason the other
 *        two are, and `/?demo=1` swaps it for a canned Model.
 * @param {object} [options.fetch] the one fetch verb, as `{ get }` taking
 *        `(space, module, url)` and answering with a `Response` or `{ error }`.
 *        Swapped under `/?demo=1` like the rest — which is also what keeps the demo
 *        off the network entirely.
 */
export function createModuleView({
  root,
  title,
  meta,
  slot,
  close: closeControl,
  onChange,
  loadModule,
  styleUrl,
  state,
  memory,
  errand,
  fetch: fetchTransport,
}) {
  /** The Module on screen, if any: its Space-relative path. */
  let open;
  /**
   * The list entry the open Module was drawn from.
   *
   * Kept beside `open` because the remount is decided by comparing `version`
   * against the entry in a fresh list (docs/adr/0018), and that comparison has to
   * work even when the last mount *failed*: a Module whose `module.js` threw is
   * still the Module on screen, and the edit that fixes it is exactly the one whose
   * remount matters most.
   */
  let openEntry;
  /** The Space it belongs to. */
  let openSpace;
  /** What is mounted right now: its namespace, and everything to dispose of. */
  let live;
  /**
   * Which mount is the current one.
   *
   * Bumped on every `show` and every `hide`, so an import that has been
   * superseded — two Modules clicked in quick succession — does not mount into a
   * view the owner has left. Without it the slower load wins, under the other
   * Module's name.
   */
  let token = 0;

  /** The base sheet, built once and shared: it is the same for every Module. */
  let baseSheet;
  function adoptBaseSheet(shadow) {
    try {
      if (!baseSheet) {
        baseSheet = new window.CSSStyleSheet();
        baseSheet.replaceSync(MODULE_BASE_CSS);
      }
      shadow.adoptedStyleSheets = [baseSheet];
    } catch {
      // Constructable stylesheets are not everywhere. A `<style>` in the root is
      // the same rules with the same scope, so the fallback is not a lesser
      // Module — only a second copy of the text per mount.
      const style = document.createElement("style");
      style.textContent = MODULE_BASE_CSS;
      shadow.append(style);
    }
  }

  /**
   * Take down whatever is mounted.
   *
   * Order matters: the Module's own `unmount` runs first, while its element is
   * still in the document and its timers still exist, then the shell disposes of
   * everything it registered — because a Module's `unmount` is a place a Model
   * forgets to clear an interval, which is exactly what the registration is for.
   * A throwing `unmount` must not be able to skip that, so it is caught.
   */
  function stop(going) {
    if (!going) return;
    try {
      going.namespace?.unmount?.();
    } catch (error) {
      console.error("[minerva] a Module's unmount threw", error);
    }
    going.dispose();
  }

  function teardown() {
    const going = live;
    live = undefined;
    stop(going);
    slot.replaceChildren();
  }

  function hide() {
    token += 1;
    teardown();
    title.textContent = "";
    if (meta) meta.textContent = "";
    root.hidden = true;
    const was = open;
    open = undefined;
    openEntry = undefined;
    openSpace = undefined;
    if (was) onChange?.();
  }

  /**
   * The error boundary: the failure, where the Module would have been.
   *
   * The author of the code that threw is a Model that will never see a console,
   * and the owner needs to know it is this Module that is broken rather than
   * Minerva. The Conversation behind is untouched, so the way out is the same
   * control as always.
   */
  function showFailure(shadow, module, error) {
    const message = error?.message ?? String(error);
    console.error(`[minerva] the ${module.name} Module failed to mount`, error);
    const box = element("div", "module-error");
    box.append(
      element("div", "module-error-title", `${module.name} could not be mounted`),
      element("div", "", message),
      element(
        "div",
        "module-error-way-out",
        "The Conversation is untouched — go back and ask Minerva to fix it.",
      ),
    );
    shadow.append(box);
  }

  closeControl.addEventListener("click", hide);

  return {
    /** The Space-relative path of the Module on screen, or undefined. */
    get openPath() {
      return open;
    },

    /**
     * Open a Module.
     *
     * The view counts as open from the moment it is asked, not from when the
     * import lands — the same rule the Memory view follows, and for the same
     * reason: a window in which `openPath` is undefined is a window in which
     * Escape falls through to the sidebar and the mount then lands in a view the
     * owner has left.
     */
    async show(space, module) {
      const mine = ++token;
      teardown();
      open = module.path;
      openEntry = module;
      openSpace = space;
      title.textContent = module.name;
      if (meta) meta.textContent = module.description ?? "";
      root.hidden = false;
      onChange?.();

      // A fresh host every time, never reused: a shadow root kept around holds
      // the previous Module's nodes, and re-pointing one is how an edited Module
      // ends up drawn twice.
      const host = element("div", "module-host");
      const shadow = host.attachShadow({ mode: "open" });
      adoptBaseSheet(shadow);
      const sheet = module.styles ? styleUrl?.(space, module) : undefined;
      if (sheet) {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = sheet;
        shadow.append(link);
      }
      // The shell's element, not the Module's: `el` in `mount(el, api)`. It carries
      // the column and the scale, so a Module that draws straight into it already
      // sits where the transcript sits (docs/adr/0020).
      const mountPoint = element("div", "module-root");
      shadow.append(mountPoint);
      slot.replaceChildren(host);

      const managed = managedApi(space, module, { state, memory, errand, fetch: fetchTransport });
      try {
        const namespace = await loadModule(space, module);
        // Superseded, or closed, while the import was in flight.
        if (mine !== token) {
          managed.dispose();
          return;
        }
        if (typeof namespace?.mount !== "function") {
          throw new Error(`${MODULE_ENTRY} exports no mount(el, api)`);
        }
        // Registered before `mount` runs, so a Module that throws halfway through
        // still has whatever it set up disposed of.
        live = { module, namespace, dispose: managed.dispose };
        await namespace.mount(mountPoint, managed.api);
      } catch (error) {
        if (mine !== token) return;
        // The Module owns nothing now: whatever it registered is disposed of and
        // its element is replaced by the reason it is not there. The host stays,
        // so the failure is inside the Module's own shadow root rather than
        // loose in the shell. A `mount` that threw halfway may have set things
        // up, so its `unmount` is still offered the chance to run.
        const going = live;
        live = undefined;
        stop(going);
        managed.dispose();
        mountPoint.remove();
        showFailure(shadow, module, error);
      }
    },

    /**
     * A settled Turn changed the Space's Modules: bring the open one up to date.
     *
     * The whole list arrives on the socket, so this is a lookup rather than a
     * fetch (docs/adr/0018). Three outcomes, and which one applies is decided by
     * comparing the list entry against the one the open Module was drawn from:
     *
     *  - **`"closed"`** — the Module is not in the list any more, so a Turn deleted
     *    or renamed it. The view is torn down through the ordinary path, which is
     *    what stops the old copy's timers running against a directory Minerva has
     *    emptied. The caller says so; this returns the fact rather than the words.
     *  - **`"remounted"`** — its `version` moved, so `module.js` or `module.css` was
     *    rewritten. A real unmount and mount, immediately and unconditionally: the
     *    owner asked for the change and watching it arrive is the point, and
     *    anything they had in the DOM rather than in Module State is lost by design.
     *    Module State is on disk, so three ticked exercises come back ticked.
     *  - **`undefined`** — nothing that matters moved. The chrome is repainted
     *    anyway, because a Turn that edited only `MODULE.md`'s frontmatter changes
     *    the name over an unchanged Module.
     *
     * Only ever called at settle. A remount mid-stream would mount half a file.
     */
    async settle(space, modules) {
      if (!open || space !== openSpace) return undefined;
      const next = modules.find((module) => module.path === open);
      if (!next) {
        hide();
        return "closed";
      }
      if (next.version === openEntry?.version) {
        openEntry = next;
        title.textContent = next.name;
        if (meta) meta.textContent = next.description ?? "";
        return undefined;
      }
      await this.show(space, next);
      return "remounted";
    },

    /** Back to the Conversation. Returns whether there was a Module to leave. */
    close() {
      if (!open) return false;
      hide();
      return true;
    },

    /** Drop the Module when the ground moves under it — a Space change, say. */
    reset() {
      hide();
    },

    /** The Space the open Module belongs to, for the shell's own bookkeeping. */
    get openSpace() {
      return openSpace;
    },

    /** The list entry the open Module was drawn from, or undefined. */
    get openModule() {
      return openEntry;
    },
  };
}
