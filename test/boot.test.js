/**
 * The shell actually boots.
 *
 * Everything else in `test/` mounts one module with its collaborators stubbed.
 * Nothing asserted that `static/js/app.js` — the file that wires them together —
 * runs at all, so a mistake in the wiring failed only in a browser: a callback
 * naming a `const` declared further down the file throws on the first paint and
 * takes the sidebar with it, and every unit test still passes.
 *
 * This loads the real `static/index.html` and the real `app.js` in `?demo=1`,
 * which is the mode built for exactly this (no provider, no socket, no agent),
 * and asserts that the shell reaches the point of drawing the demo's Space, its
 * Memory, its Module — mounted, in a real shadow root — and the transcript, and of
 * completing a Module in the composer through the whole chain: the demo's canned
 * list → the sidebar's paint → the popup → the composer's text.
 *
 * Safe mode (`?modules=off`) is next door in `test/safe-mode.test.js`: it needs a
 * boot with different query parameters, and `app.js` can only be imported once per
 * process.
 *
 * What it is not: a browser. There is no layout, so nothing here says anything is
 * positioned, visible or legible — `README.md` explains why there is no browser
 * check and why one is not to be added without asking. The page, the browser APIs
 * jsdom lacks and the globals are `test/support/shell.js`'s, shared with every other
 * boot test (docs/issues/0049); what is this file's own is `?demo=1` and a `fetch`
 * that throws.
 *
 * Run: npm test
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { before, describe, it } from "node:test";

import { bootShell, settle } from "./support/shell.js";

let dom;

before(async () => {
  ({ dom } = await bootShell({
    query: "demo=1",
    // `?demo=1` opens no socket and asks the server for nothing. Both are stubbed
    // anyway: a boot that quietly starts talking to a server in demo mode is
    // itself the bug (docs/issues/0019 put the canned lists there for that).
    fetch: async (url) => {
      throw new Error(`demo mode asked the server for ${url}`);
    },
  }));
  // boot() is async and the demo's first events are on timers, so this waits longer
  // than `bootShell`'s own settle.
  await settle(200);
});

describe("the shell in demo mode", () => {
  it("boots far enough to draw the demo's Space", () => {
    assert.equal(document.getElementById("meta-space").textContent, "sports (demo)");
  });

  it("draws the demo's Memory, which is the sidebar list app.js feeds", () => {
    // The canned list goes through the real paint, so a wiring mistake between
    // boot and the sidebar shows up here rather than only in a browser.
    const rows = [...document.getElementById("memory").children];
    // One row per file, plus one per folder: `notes/`, `notes/2025/`, `attachments/`.
    assert.equal(rows.filter((row) => row.dataset.path).length, 6);
    assert.equal(rows.filter((row) => row.dataset.folder !== undefined).length, 3);
    // Every row the sidebar can draw is reachable in the demo, which is what the
    // demo is for: the Space Brief's § and an Attachment's 📎 (docs/issues/0040).
    assert.ok(rows[0].querySelector(".minerva-memory-brief-marker"), "no Space Brief row");
    assert.ok(
      rows.some((row) => row.querySelector(".minerva-memory-attachment-marker")),
      "no Attachment row, so the 📎 marker is drawn by nothing the demo shows",
    );
  });

  it("draws the demo's Module as a destination in the sidebar", () => {
    const rows = [...document.getElementById("modules").children];
    assert.equal(rows.length, 1);
    assert.equal(rows[0].querySelector(".grow").textContent, "workout");
  });

  /**
   * The whole mount path, end to end, with no Space on disk.
   *
   * `/?demo=1` opens its canned Module because a Module is a destination
   * (docs/adr/0016) and this is the only place one can be looked at without a
   * Space. Everything but the `await import()` is the real thing: the sidebar row,
   * the view, the shadow root, the adopted stylesheet and the frozen `api`.
   */
  it("mounts the demo's Module in a shadow root, with the shell's stylesheet in it", () => {
    assert.equal(document.getElementById("module-view").hidden, false);
    const host = document.querySelector("#module-slot .module-host");
    assert.ok(host?.shadowRoot, "the canned Module was not mounted in a shadow root");
    assert.equal(host.shadowRoot.querySelector("h1").textContent, "workout");
    assert.equal(host.shadowRoot.querySelector(".module-error"), null);
    assert.ok(
      host.shadowRoot.adoptedStyleSheets.length === 1 || host.shadowRoot.querySelector("style"),
      "nothing was adopted into the root, so the Module has none of the Theme",
    );
  });

  /**
   * The canned Module reads Memory (docs/issues/0031).
   *
   * The dashboard case, with no Space on disk: "last session" is the newest entry in
   * `training-log.md`, which Minerva wrote when the workout finished. It goes
   * through the real `api.memory.read` — only the transport is canned — and the
   * `fetch` stub in this file throws, so a demo that quietly reached a server for it
   * would fail here rather than look right.
   */
  it("renders the contents of a Memory file in the demo's Module", () => {
    const shadow = document.querySelector("#module-slot .module-host").shadowRoot;
    const text = shadow.textContent;
    assert.match(text, /Last session/);
    // From training-log.md, and the *newest* entry rather than the whole file.
    assert.match(text, /Squats 5x5 @ 100kg/);
    assert.doesNotMatch(text, /Long run 18km/, "the whole log was dumped, newest entry and all");
    assert.doesNotMatch(text, /could not be read/, text);
  });

  it("hides the composer while a Module owns the chat pane, and gives it back", () => {
    // One function decides who owns the pane; two painters is how a view ends up
    // closed with the composer still gone (docs/issues/0016).
    assert.equal(document.querySelector(".chat-input-bar").hidden, true);
    document.getElementById("module-close").dispatchEvent(new dom.window.Event("click"));
    assert.equal(document.querySelector(".chat-input-bar").hidden, false);
    assert.equal(document.getElementById("module-view").hidden, true);
  });

  it("replays the canned Conversation into the transcript", () => {
    assert.ok(
      document.querySelectorAll("#chat-history .msg-user .body").length > 0,
      "no message reached the transcript: the demo replay or the renderer wiring is broken",
    );
  });

  /**
   * Naming a Skill in the composer, through the whole chain (docs/issues/0054).
   *
   * The popup is mounted by `app.js`'s own wiring and filled from the Skill list —
   * `/api/capabilities` in a Space, the canned one here — so a chain that is broken
   * anywhere, the list not handed over or the keydown not forwarded, fails here and
   * nowhere else. Ordered after the test above, which closes the Module and gives the
   * composer back.
   */
  it("names a Skill in the composer, from the list to the sent text", () => {
    const composer = document.getElementById("composer-text");
    composer.value = "/grill";
    composer.dispatchEvent(new dom.window.Event("input"));

    const popup = document.querySelector(".slash-autocomplete-popup");
    assert.ok(popup, "the popup is mounted by app.js's own wiring");
    assert.equal(popup.style.display, "block");
    assert.equal(popup.querySelectorAll(".slash-ac-row").length, 1, "filtered to the one Skill");

    composer.dispatchEvent(
      new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
    );
    // Enter picked rather than sent, and the sentence is the Skill's own.
    assert.equal(composer.value, "Grill me on this: ");
    assert.equal(popup.style.display, "none");
    composer.value = "";
  });

  it("does not offer a Module there, even though the sidebar has one", () => {
    // docs/issues/0054 removed Module completion. The sidebar row is still drawn by
    // the test above; this is the composer no longer following it.
    const composer = document.getElementById("composer-text");
    composer.value = "/work";
    composer.dispatchEvent(new dom.window.Event("input"));

    const popup = document.querySelector(".slash-autocomplete-popup");
    assert.notEqual(popup?.style.display, "block", "the composer still lists Modules");
    composer.value = "";
  });

  /**
   * Pasting keeps the structure, through the real wiring (docs/issues/0055).
   *
   * `app.js` is the only place the `paste` handler is attached, and attaching it
   * twice would convert one paste twice — a failure no unit test can see, because
   * each one mounts a textarea of its own. So this asserts that the converted
   * text lands once, and that the insertion is heard by the composer's other
   * listeners: `autosize` runs off the same `input` event.
   */
  it("converts a structured paste in the composer, exactly once", () => {
    const composer = document.getElementById("composer-text");
    composer.value = "";
    let inputs = 0;
    const count = () => {
      inputs += 1;
    };
    composer.addEventListener("input", count);

    // jsdom has no `ClipboardEvent`; the handler only reads `clipboardData`.
    const event = new dom.window.Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: {
        getData: (type) => (type === "text/html" ? "<h2>Plan</h2><ul><li>lift</li></ul>" : "Plan lift"),
      },
    });
    composer.dispatchEvent(event);
    composer.removeEventListener("input", count);

    assert.equal(event.defaultPrevented, true, "no paste handler is wired to the composer");
    assert.equal(composer.value, "## Plan\n\n- lift");
    assert.equal(inputs, 1, "the handler is wired more than once");
    composer.value = "";
  });
});

/**
 * The demo's Module State, which is the tick surviving.
 *
 * The criterion in docs/issues/0029 is that `/?demo=1` ticks a box and the tick
 * survives a **full browser reload**. A reload cannot be staged here — `app.js` is
 * importable once per process — so this asserts the two halves that make it true:
 * the tick goes through the real `api.state.write` and lands in the store that
 * outlives the page, and a **fresh mount reads it back**, which is the same code
 * path a reload takes.
 *
 * `/?demo=1` has no Space on disk, so the shell swaps the transport for a
 * browser-local one (`demoModuleState()` in `demo.js`). The Module is unchanged:
 * it calls `api.state`, and in a Space the same calls write
 * `modules/workout/state/today.json`.
 */
describe("the demo's Module keeps its ticks", () => {
  /** Reopen the Module the way the owner does: the sidebar row. */
  async function openModule() {
    document
      .getElementById("modules")
      .firstElementChild.dispatchEvent(new dom.window.Event("click"));
    await settle(50);
    return document.querySelector("#module-slot .module-host").shadowRoot;
  }

  it("hands back the envelope the routes hand back, so a Module cannot depend on the demo", async () => {
    // The demo stands in for the shapes it replaces (docs/issues/0040): its write
    // used to answer `{ name }` where the server answers `{ name, bytes }`.
    const { demoModuleState } = await import("../static/js/demo.js");
    const written = await demoModuleState().write(
      "sports (demo)",
      { id: "envelope-check" },
      "probe",
      '{"a":1}',
    );
    assert.deepEqual(Object.keys(written).sort(), ["bytes", "name"]);
    assert.equal(written.name, "probe");
    assert.ok(written.bytes > 0);
    await demoModuleState().delete("sports (demo)", { id: "envelope-check" }, "probe");
  });

  it("writes a ticked box into Module State, and reads it back on a fresh mount", async () => {
    const shadow = await openModule();
    const boxes = [...shadow.querySelectorAll('input[type="checkbox"]')];
    assert.equal(boxes.length, 3);
    assert.ok(
      boxes.every((box) => !box.checked),
      "the demo started with a tick already in it, so nothing is being proven",
    );

    boxes[0].checked = true;
    boxes[0].dispatchEvent(new dom.window.Event("change"));
    await settle(50);

    // In the store that survives the page, under this Module's own name.
    const stored = JSON.parse(dom.window.localStorage.getItem("minerva:demo:module-state"));
    assert.deepEqual(Object.keys(stored), ["workout/today"]);
    assert.equal(stored["workout/today"].done.length, 1);
    // And displayed as saved, rather than as a refusal.
    assert.match(shadow.textContent, /1 of 3 done/);
    assert.ok(!/not saved/.test(shadow.textContent), shadow.textContent);

    // A fresh mount, which is what a reload does: the Module reads its state
    // before it draws (docs/issues/0030 relies on exactly this).
    document.getElementById("module-close").dispatchEvent(new dom.window.Event("click"));
    const again = await openModule();
    const reopened = [...again.querySelectorAll('input[type="checkbox"]')];
    assert.deepEqual(
      reopened.map((box) => box.checked),
      [true, false, false],
      "the tick did not survive leaving the Module",
    );
    assert.match(again.textContent, /1 of 3 done/);
  });
});

/**
 * The demo's Errand: a control the owner taps, and a document that changes.
 *
 * The criterion in docs/issues/0032 is that `/?demo=1` has a control that runs an
 * Errand, with the **transport** swapped the way `demoModuleState()` and
 * `demoMemory()` are swapped rather than the Module's code. `/?demo=1` has no
 * provider and no credential, so `demoErrand()` stands in for the Model — the
 * Module calls the same `api.errand.run`, and it would work unchanged in a Space.
 *
 * What that makes assertable here is the part a Model gets wrong: the Module reads
 * the Errand's outcome from a **document**, so the result is durable and a fresh
 * mount shows it. And the call is made straight from the click handler, before any
 * `await`, which is what transient activation requires.
 */
describe("the demo's Module runs an Errand", () => {
  async function openModule() {
    document
      .getElementById("modules")
      .firstElementChild.dispatchEvent(new dom.window.Event("click"));
    await settle(50);
    return document.querySelector("#module-slot .module-host").shadowRoot;
  }

  /** Wait for the Errand to land, or give up rather than hang the suite. */
  async function until(shadow, pattern) {
    for (let waited = 0; waited < 100; waited += 1) {
      if (pattern.test(shadow.textContent)) return;
      await settle(50);
    }
    assert.fail(`never matched ${pattern}: ${shadow.textContent}`);
  }

  it("asks for a plan on a tap, shows it running, and keeps the result in a document", async () => {
    const shadow = await openModule();
    const button = [...shadow.querySelectorAll("button")].find((el) => /Ask Minerva/.test(el.textContent));
    assert.ok(button, "the demo's Module has no control that runs an Errand");
    assert.match(shadow.textContent, /No plan yet/);

    button.dispatchEvent(new dom.window.Event("click"));
    // Immediately, in the same tick as the tap: the Errand is in flight and the
    // Module says so rather than looking like a button that did nothing.
    assert.equal(button.disabled, true);
    assert.match(shadow.textContent, /asking Minerva/);

    await until(shadow, /Squat 5×5 @ 102\.5kg/);
    assert.equal(button.disabled, false);
    assert.doesNotMatch(shadow.textContent, /asking Minerva/);

    // In the document, not in the page: an Errand's outcome is durable by
    // construction, so closing the Module and coming back shows the plan rather
    // than the spinner's ghost (docs/issues/0032).
    const stored = JSON.parse(dom.window.localStorage.getItem("minerva:demo:module-state"));
    assert.ok(stored["workout/plan"], `the Errand wrote no document: ${Object.keys(stored)}`);
    document.getElementById("module-close").dispatchEvent(new dom.window.Event("click"));
    const again = await openModule();
    await until(again, /Romanian deadlift 3×8 @ 70kg/);
  });

  it("refuses a second Errand while one is in flight, in the Module's own words", async () => {
    // One at a time, and the refusal is a sentence the Module displays: the owner
    // tapped twice because nothing visible happened, which is the case ADR 0019 says
    // a JS variable cannot be trusted with.
    const shadow = await openModule();
    const button = [...shadow.querySelectorAll("button")].find((el) => /Ask Minerva/.test(el.textContent));

    button.dispatchEvent(new dom.window.Event("click"));
    button.disabled = false;
    button.dispatchEvent(new dom.window.Event("click"));

    await until(shadow, /already running an Errand/);
  });
});

/**
 * The demo's Module fetches the web.
 *
 * The criterion in docs/issues/0033 is that `/?demo=1` fetches a URL and renders the
 * result, with the **transport** swapped the way `demoModuleState()`, `demoMemory()`
 * and `demoErrand()` are swapped rather than the Module's own code. `/?demo=1` reaches
 * no network at all — `fetch` is stubbed above to *throw* — so a demo that quietly
 * talked to a server fails here rather than looking right, and `demoFetch()` answers
 * one URL out of a fixture instead.
 *
 * What that makes assertable is the shape a Model has to get right: `api.fetch` hands
 * back a real `Response`, the Module reads it with `.json()`, and it does so **on
 * mount with no tap** — which is the case ADR 0019's gesture requirement deliberately
 * does not extend to.
 */
describe("the demo's Module fetches the web", () => {
  async function openModule() {
    document
      .getElementById("modules")
      .firstElementChild.dispatchEvent(new dom.window.Event("click"));
    await settle(50);
    return document.querySelector("#module-slot .module-host").shadowRoot;
  }

  /** Wait for the fetch to land, or give up rather than hang the suite. */
  async function until(shadow, pattern) {
    for (let waited = 0; waited < 100; waited += 1) {
      if (pattern.test(shadow.textContent)) return;
      await settle(50);
    }
    assert.fail(`never matched ${pattern}: ${shadow.textContent}`);
  }

  it("renders a value it fetched, with no tap and no Model", async () => {
    const shadow = await openModule();
    // Fetched during `mount`: nothing was clicked, and nothing needed to be.
    await until(shadow, /17\.4°C/);
    assert.match(shadow.textContent, /2026-08-18/);
    assert.match(shadow.textContent, /60% rain/);
    // The refusal path is not what happened: a Module that could not fetch says so.
    assert.doesNotMatch(shadow.textContent, /no forecast/);
  });

  it("refuses a URL that is not on the public internet, in the Module's own words", async () => {
    // The demo's transport mirrors the real refusal (`src/web.ts`), because a Module
    // author eyeballing `/?demo=1` has to see what a refused address looks like: a
    // sentence to display, not a hang and not a `TypeError`.
    const { demoFetch } = await import("../static/js/demo.js");
    const refused = await demoFetch().get("sports (demo)", { id: "workout" }, "http://100.64.1.1/");
    assert.match(refused.error, /Tailscale/);
    assert.match(refused.error, /public internet/);
  });

  it("hands back a Response, which is what the real transport hands back", async () => {
    // The demo stands in for the shape it replaces (docs/issues/0040): an envelope here
    // would let the demo's Module be written against something no Space provides.
    const { demoFetch, DEMO_FETCH_URL, DEMO_FETCH_BODY } = await import("../static/js/demo.js");
    const response = await demoFetch().get("sports (demo)", { id: "workout" }, DEMO_FETCH_URL);
    assert.equal(response.ok, true);
    assert.equal(response.headers.get("content-type"), "application/json");
    assert.deepEqual(await response.json(), DEMO_FETCH_BODY);
  });
});

/**
 * The structural half of docs/issues/0049.
 *
 * Four files carried their own copy of the boot — the page, `matchMedia`, the canvas
 * context, the globals, a `WebSocket` — and each copy was individually correct,
 * which is the tell. The failure that invites is docs/issues/0040's: the shell gains
 * a browser API that has to be stubbed and the file using the shared helper gets it
 * while the copies boot last month's shell and pass. A stale harness does not fail
 * loudly, so "a boot goes through `bootShell`" is asserted rather than remembered —
 * the same shape as `test/space-name-routes.test.js`'s route count.
 */
describe("one shell-boot helper", () => {
  it("is test/support/shell.js: no test imports app.js or builds a page of its own", () => {
    const dir = import.meta.dirname;
    const sources = readdirSync(dir)
      .filter((file) => file.endsWith(".test.js"))
      .map((file) => [file, readFileSync(join(dir, file), "utf8")]);

    // Importing `app.js` *is* booting the shell, and there is one way to do that.
    assert.deepEqual(
      sources
        .filter(([, text]) => /import\(["']\.\.\/static\/js\/app\.js["']\)/.test(text))
        .map(([file]) => file),
      [],
      "a test imports app.js directly, so it boots the shell without the shared stubs",
    );
    // And a boot test has no page of its own to build. The files that construct a
    // `JSDOM` here mount one module against a fragment of markup — they never boot —
    // which is why they are out of scope and why this is scoped to boots.
    assert.deepEqual(
      sources
        .filter(([, text]) => text.includes("support/shell.js") && /new\s+JSDOM\(/.test(text))
        .map(([file]) => file),
      [],
      "a boot test builds its own page beside the shared one",
    );
  });
});
