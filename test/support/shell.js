/**
 * A real boot of the real shell: `static/index.html` plus `static/js/app.js`, in
 * jsdom, against whatever server the test supplies.
 *
 * Every boot test needs the same page and the same handful of browser APIs jsdom
 * lacks, and differs only in three things: the query string (`?demo=1`,
 * `?modules=off`, nothing), what `fetch` answers, and whether it cares about the
 * socket. So those are the parameters and the rest lives here once — the block this
 * replaces was copied into four files, which is the failure docs/issues/0040 named:
 * the shared boot gains something every test needs and the copies boot last
 * month's shell and pass.
 *
 * `app.js` can only be imported once per process, so one boot is one test file.
 * That is why there are several rather than several describes in one.
 *
 * What it is not: a browser. There is no layout, so nothing a boot test asserts
 * says anything is positioned, visible or legible — `README.md` explains why there
 * is no browser check and why one is not to be added without asking. Each stub
 * below is here because it threw.
 */

import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

/** Let the shell's awaits and timers settle. */
export const settle = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A `WebSocket` that connects to nothing and answers nothing.
 *
 * The default for a test about the sidebar or the panes rather than about a Turn.
 * A test that needs the socket to behave passes `test/support/socket.js`'s
 * `StubSocket` instead.
 */
export class DeafSocket {
  addEventListener() {}
  close() {}
  send() {}
}

/**
 * Boot the shell.
 *
 * @param options.query        query string, without the `?`
 * @param options.fetch        the server: `(url, init) => Response`-ish
 * @param options.WebSocket    the socket class installed globally
 * @param options.media        media queries that match, e.g. `{ "(max-width: 768px)": true }`
 * @param options.storage      `localStorage` contents before the shell boots, e.g. a
 *                             remembered Space or Module (`static/js/recall.js`). A
 *                             value that is not a string is JSON-encoded.
 * @param options.quietErrors  substrings of `console.error` output to swallow
 * @returns `{ dom, app, media, click }` — `media` is mutable, so a test can turn
 *          the viewport narrow between clicks the way a phone rotation would.
 */
export async function bootShell({
  query = "",
  fetch,
  WebSocket = DeafSocket,
  media = {},
  storage = {},
  quietErrors = [],
} = {}) {
  const html = readFileSync(new URL("../../static/index.html", import.meta.url), "utf8");
  const dom = new JSDOM(html, { url: `http://localhost/${query ? `?${query}` : ""}` });

  // `matchMedia` decides mobile from desktop and reduced motion; jsdom has none.
  // Nothing matches unless the test says so, which is the desktop, motion-allowed
  // case. Read live on every call, so flipping `media` afterwards is honest.
  dom.window.matchMedia = (query_) => ({
    get matches() {
      return Boolean(media[query_]);
    },
    media: query_,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  });

  // A Background draws on a canvas. Nothing in a boot test looks at the pixels.
  const gradient = { addColorStop() {} };
  dom.window.HTMLCanvasElement.prototype.getContext = () =>
    new Proxy(
      {},
      {
        get: (target, key) =>
          String(key).startsWith("create") ? () => gradient : key in target ? target[key] : () => {},
        set: (target, key, value) => ((target[key] = value), true),
      },
    );

  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  // The composer's paste handler parses the clipboard's HTML flavor with one
  // (docs/issues/0055). A browser has it as a global; Node does not.
  globalThis.DOMParser = dom.window.DOMParser;
  globalThis.localStorage = dom.window.localStorage;
  // Seeded before `app.js` is imported, because the shell reads storage while it
  // boots — the Theme, and where it was left (docs/issues/0035). Writing it
  // afterwards would be testing a different thing.
  for (const [key, value] of Object.entries(storage)) {
    dom.window.localStorage.setItem(key, typeof value === "string" ? value : JSON.stringify(value));
  }
  globalThis.matchMedia = dom.window.matchMedia;
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  for (const name of ["navigator", "location"]) {
    Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] });
  }
  globalThis.WebSocket = WebSocket;
  if (fetch) globalThis.fetch = fetch;

  // An expected failure prints half a screen of stack trace and drowns the real
  // output. Only what the test named is swallowed; anything else still gets out.
  if (quietErrors.length > 0) {
    const consoleError = console.error;
    console.error = (...parts) => {
      if (quietErrors.some((text) => String(parts[0]).includes(text))) return;
      consoleError(...parts);
    };
  }

  const app = await import("../../static/js/app.js");
  await settle();

  return {
    dom,
    app,
    media,
    /** Click something the way the owner does. */
    click: (element) => element.dispatchEvent(new dom.window.Event("click")),
  };
}
