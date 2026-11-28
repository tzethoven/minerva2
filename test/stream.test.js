/**
 * `ConversationStream`'s connection lifecycle, and the renderer's tolerance of a
 * duplicated frame.
 *
 * Both halves of docs/issues/0026, which reported the same thing twice on screen
 * mid-turn. The cause was one socket too many: `open()` closed the old socket and
 * connected the new one synchronously, so the old socket's `close` event arrived
 * after `closedByUs` had already been reset and took the reconnect path. Two
 * sockets attached to one Conversation are two copies of every broadcast.
 *
 * Both are asserted here without a server:
 *
 *  - a stub `WebSocket` whose `close()` is **asynchronous**, like the real one.
 *    That asynchrony is the entire defect, so a stub that fired `close`
 *    synchronously would prove the opposite of what it looks like it proves;
 *  - `deliver` broadcasts a frame to every open socket pointed at that
 *    Conversation, which is what the server does (`src/conversations.ts:459` —
 *    two clients sharing a Conversation is deliberate), so "one browser attached
 *    twice" and "two devices" are indistinguishable from the server's side and
 *    the invariant has to hold in the client.
 *
 * Run: npm test
 */

import assert from "node:assert/strict";
import { afterEach, before, describe, it } from "node:test";
import { JSDOM } from "jsdom";

import { StubSocket, flushCloses, openSockets } from "./support/socket.js";
import { turn } from "./support/turn.js";

let ConversationStream;
let ChatRenderer;
/** The renderer built by the current test, so its tickers can be stopped. */
let current;

before(async () => {
  const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost/" });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.location = dom.window.location;
  globalThis.WebSocket = StubSocket;
  ({ ConversationStream } = await import("../static/js/stream.js"));
  ({ ChatRenderer } = await import("../static/js/render.js"));
});

afterEach(() => current?.stopTickers());


/**
 * Let both sides catch up, until nothing is pending.
 *
 * The server accepts every connection it is offered, so a socket left
 * `CONNECTING` is not a socket that went away — it is one the test has not let
 * the server answer yet, and treating it as harmless is how a leaked socket hides
 * from an assertion about how many are open.
 */
function settle(t) {
  for (let round = 0; round < 5; round += 1) {
    for (const socket of StubSocket.instances) {
      if (socket.readyState === StubSocket.CONNECTING) socket.serve();
    }
    flushCloses();
    t.mock.timers.tick(60_000);
  }
}

/** What the server does with one event: send it to everyone attached. */
function broadcast(conversation, payload) {
  for (const socket of openSockets()) {
    if (socket.conversation === conversation) socket.deliver(payload);
  }
}

function stream() {
  StubSocket.instances = [];
  const events = [];
  const errors = [];
  const states = [];
  const conversationStream = new ConversationStream({
    onEvent: (event) => events.push(event),
    onError: (message) => errors.push(message),
    onConnectionState: (state) => states.push(state),
  });
  return { stream: conversationStream, events, errors, states };
}

/** Open a Conversation and take it all the way to `ready`. */
function attach(conversationStream, space, sessionFile) {
  conversationStream.open(space, sessionFile);
  const socket = StubSocket.instances.at(-1);
  socket.accept();
  socket.ready(space, sessionFile);
  return socket;
}

// ── The reproduction ──────────────────────────────────────────────────────────

describe("switching Conversations", () => {
  it("leaves exactly one open socket, and delivers one frame once", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { stream: s, events } = stream();

    const first = attach(s, "sports", "a.jsonl");
    const second = attach(s, "sports", "b.jsonl");

    // The browser catches up with the close it was asked for, any reconnect it
    // decided to schedule connects, and the server accepts it.
    settle(t);

    assert.equal(openSockets().length, 1, "one open socket after the switch");
    assert.equal(openSockets()[0], second, "and it is the Conversation on screen");
    assert.ok(!first.isOpen, "the Conversation being left is closed");

    broadcast("b.jsonl", { type: "event", event: { type: "message_update" } });
    assert.equal(events.length, 1, "one server frame reaches onEvent once");
  });

  it("closes the socket for the Conversation being left, and asks for it", () => {
    const { stream: s } = stream();
    const first = attach(s, "sports", "a.jsonl");
    attach(s, "sports", "b.jsonl");

    assert.equal(first.readyState, StubSocket.CLOSED);
    assert.ok(first.closedByClient, "closed by us, not dropped");
  });

  it("leaves nothing attached to Conversations walked through on the way", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { stream: s } = stream();

    for (const file of ["a.jsonl", "b.jsonl", "c.jsonl", "d.jsonl"]) {
      attach(s, "sports", file);
      settle(t);
    }
    settle(t);

    assert.deepEqual(
      openSockets().map((socket) => socket.conversation),
      ["d.jsonl"],
      "only the Conversation on screen is attached",
    );
    assert.equal(StubSocket.instances.length, 4, "one socket per Conversation opened, no reconnects");
  });
});

describe("reconnecting", () => {
  it("never reconnects a socket the client closed, however late its close arrives", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { stream: s } = stream();

    attach(s, "sports", "a.jsonl");
    s.close();
    // The close event lands well after `close()` returned, which is the race
    // that made `closedByUs` the wrong shape.
    t.mock.timers.tick(5_000);
    settle(t);

    assert.equal(StubSocket.instances.length, 1, "no reconnect");
    assert.equal(openSockets().length, 0);
  });

  it("still reconnects a socket that dies on its own, with backoff", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { stream: s } = stream();

    const first = attach(s, "sports", "a.jsonl");
    first.die();

    t.mock.timers.tick(499);
    assert.equal(StubSocket.instances.length, 1, "not before the backoff elapses");
    t.mock.timers.tick(1);
    assert.equal(StubSocket.instances.length, 2, "reconnected");
    assert.equal(
      StubSocket.instances[1].conversation,
      "a.jsonl",
      "to the Conversation `ready` pinned, not to a new one",
    );
  });

  it("gives up after MAX_FAILED_STARTS connections that never reached ready", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { stream: s, errors } = stream();

    s.open("sports", "a.jsonl");
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const socket = StubSocket.instances.at(-1);
      socket.accept();
      socket.die(1011);
      t.mock.timers.tick(60_000);
    }

    assert.equal(StubSocket.instances.length, 5, "five attempts, then no more");
    assert.equal(errors.length, 1);
    assert.match(errors[0], /closed 5 times before the server was ready/);
    assert.match(errors[0], /Giving up/);
  });

  it("forgets its failures once a connection reaches ready", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { stream: s, errors } = stream();

    s.open("sports", "a.jsonl");
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const socket = StubSocket.instances.at(-1);
      socket.accept();
      socket.die(1006);
      t.mock.timers.tick(60_000);
    }
    const recovered = StubSocket.instances.at(-1);
    recovered.accept();
    recovered.ready("sports", "a.jsonl");
    recovered.die(1006);
    t.mock.timers.tick(60_000);

    assert.equal(errors.length, 0, "a successful start clears the count");
    assert.equal(StubSocket.instances.length, 6, "and reconnection carries on");
  });
});

// ── The other half: a renderer that cannot be doubled ─────────────────────────

function renderer() {
  const history = document.createElement("div");
  history.className = "chat-history";
  document.body.replaceChildren(history);
  // Immediate frames: this half of the file is about what gets drawn, not about
  // when the scroll settles, and jsdom has no `requestAnimationFrame`.
  current = new ChatRenderer(history, { schedule: (callback) => callback() });
  return { renderer: current, history };
}

describe("a duplicated frame", () => {
  it("does not double a reply", () => {
    const { renderer: r, history } = renderer();
    const t = turn();

    for (const frame of [t.messageStart(), t.textStart(0), t.textDelta(0, "Before I write")]) {
      r.handleEvent(frame);
      r.handleEvent(frame);
    }

    assert.equal(history.querySelectorAll(".msg-ai").length, 1, "one bubble");
    assert.equal(history.querySelector(".msg-ai .body").textContent, "Before I write");
  });

  it("does not double a thinking panel", () => {
    const { renderer: r, history } = renderer();
    const t = turn();

    for (const frame of [
      t.messageStart(),
      t.thinkingStart(0),
      t.thinkingDelta(0, "I should start"),
      t.thinkingDelta(0, " configuring"),
    ]) {
      r.handleEvent(frame);
      r.handleEvent(frame);
    }

    const blocks = history.querySelectorAll(".thinking-block");
    assert.equal(blocks.length, 1, "one thinking block");
    assert.equal(blocks[0].textContent, "I should start configuring");
  });

  it("survives every frame of a turn arriving twice, as two sockets deliver it", () => {
    const { renderer: r, history } = renderer();
    const t = turn();
    const frames = [
      t.messageStart(),
      t.thinkingStart(0),
      t.thinkingDelta(0, "the request is "),
      t.thinkingDelta(0, "ambiguous"),
      t.thinkingEnd(0),
      t.textStart(1),
      t.textDelta(1, "Before I write "),
      t.textDelta(1, "anything into your log"),
      t.textEnd(1),
      t.messageEnd(),
    ];

    for (const frame of frames) {
      r.handleEvent(frame);
      r.handleEvent(frame);
    }

    assert.equal(history.querySelectorAll(".msg-ai").length, 1, "one bubble, no orphan");
    assert.equal(
      history.querySelector(".msg-ai .body").textContent,
      "Before I write anything into your log",
    );
    const blocks = history.querySelectorAll(".thinking-block");
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0].textContent, "the request is ambiguous");
  });

  it("shows the Model's final reasoning at thinking_end, not at settle", () => {
    const { renderer: r, history } = renderer();
    const t = turn();

    r.handleEvent(t.messageStart());
    r.handleEvent(t.thinkingStart(0));
    r.handleEvent(t.thinkingDelta(0, "half a thought"));
    // A panel that went wrong mid-stream: the block is corrupted by hand, so the
    // assertion is about the redraw at the end and not about the accumulation.
    history.querySelector(".thinking-block").textContent = "half a thoughthalf a thought";
    r.handleEvent(t.thinkingEnd(0));

    assert.equal(
      history.querySelector(".thinking-block").textContent,
      "half a thought",
      "the panel is right as soon as the reasoning closes",
    );
  });
});
