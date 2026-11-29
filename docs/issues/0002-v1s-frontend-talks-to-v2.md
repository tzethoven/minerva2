# v1's frontend talks to v2

**Type**: AFK

**Status**: done

## Why

A Switch is a deploy change only if the owner's Shell keeps working. v1's `static/` speaks v1's REST
routes and its WebSocket protocol (v1 `docs/adr/0007`); if v2 speaks the same, the frontend is copied
and works on day one, and changing it becomes its own decision later.

## What to build

- Copy v1's `static/` unchanged.
- Serve the REST routes the Shell calls on boot and when opening a Space or a Conversation: Spaces,
  Conversations, history.
- A WebSocket per Conversation view that sends the snapshot the Shell expects, then the events it
  draws, translated from Pi Durable's `watchEvents()` into v1's event shapes and control messages.
- Stop and Steer.

## Acceptance criteria

- [x] v1's `test/boot.test.js` and stream tests pass against v2, copied in with only the server
      start-up changed. *Honestly: they needed no change at all*, because neither talks to a server —
      `boot.test.js` boots `?demo=1` and `stream.test.js` uses a stub socket. So they prove `static/`
      came across intact, not that v2 speaks v1. `test/shell-against-v2.test.js` is the test that
      does: v1's real `index.html` and `app.js` in jsdom against a real v2 process, a message typed
      and sent with Send, and the answer read out of the transcript's DOM.
- [x] Reconnecting mid-answer shows the half-written message, not just `working…`. A device that
      attaches gets `ready` with `isStreaming: true`, then `agent_start` and the committed partial
      at once (`test/server.test.ts`).
- [x] Two sockets on one Conversation both see a Steer sent from either: the run carries on with
      the Steer and both devices get both answers.
- [x] Any route the Shell calls that v2 does not serve yet is listed in this issue, so nothing is
      missing silently (below).

## Not served yet

Answered **501 with a sentence** ("… is not in Minerva 2 yet."), from one list in `src/server.ts`
(`NOT_YET`):

| Route or frame | Waits for |
| --- | --- |
| `PATCH …/conversations` (rename) | Titles |
| `DELETE …/conversations` | delete — Pi Durable has no delete; a design question of its own |
| `POST …/attachments` | Attachments |
| `GET …/memory/file` | Memory |
| `…/modules/:module/*` (assets, state, Errand, fetch) | Modules, Errands |
| ~~socket `answer`~~ | done in 0004 |
| socket `revert` | Revert as a fork |
| socket `compact` | Compaction |

Two routes answer **an empty list** instead, because the Shell reads them on every Space open and
every settled Turn, and a 501 there would be an error line per Turn: `GET …/memory` and
`GET …/modules`. `/api/capabilities` reports no Skills and no Attachments. No `context` frame is
sent, which the Shell already treats as "no honest figure" (v1 `docs/adr/0025`). Titles are not
written; the sidebar falls back to the first message, as v1 does for an untitled Conversation.

## What building it found

- **There is no `watchEvents()` in 1.6.1.** Earendil's announcement shows one that turns commits
  into the coding agent's events. It is not exported from the pinned version, so `src/events.ts`
  does the translation: each committed view is compared with the last, and the difference is said
  in v1's event names. Every `message_update` carries the whole partial and an empty delta, which
  v1's renderer already draws from (v1 `docs/adr/0017`).
- **An answer has to be painted before it ends.** v1's renderer draws only what an update carried.
  Pi Durable commits a partial at most every 100 ms, so an answer that arrived whole — or its last
  words — had no update, and `message_end` closed an empty bubble; the settle repaint did not fill
  it in either. The translator now paints the finished message before `message_end`. Only the
  end-to-end test caught this: the protocol tests all passed.
- **A Conversation's id is a number** and travels as a string where v1 put a session file. The Shell
  never reads it as a path.
- **The client sends no request id**, so a resent `prompt` frame is a second message, as in v1. The
  exactly-once guarantee of 0001 reaches the browser only once the Shell sends one.
- **The sidebar listing is not cheap.** `minerva.list()` reads every Conversation's entries to
  find its first message and newest timestamp. Fine for tens; a Space with hundreds wants a
  document per Conversation holding its row.
- **The production server** is `npm start` (`src/main.ts`), on port 7374 by default so it can sit
  beside v1 on 7373. Smoke-tested in the Devbox with no credential: the Shell loads, and a Turn ends
  with `The Turn ended without an answer: no_model (…)` as an `error` frame.

## Blocked by

- 0001
