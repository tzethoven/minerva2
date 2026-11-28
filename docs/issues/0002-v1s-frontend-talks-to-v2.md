# v1's frontend talks to v2

**Type**: AFK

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

- [ ] v1's `test/boot.test.js` and stream tests pass against v2, copied in with only the server
      start-up changed.
- [ ] Reconnecting mid-answer shows the half-written message, not just `working…` — the gap v1's
      README lists, closed because the snapshot carries the answer being streamed.
- [ ] Two sockets on one Conversation both see a Steer sent from either.
- [ ] Any route the Shell calls that v2 does not serve yet is listed in this issue, so nothing is
      missing silently.

## Blocked by

- 0001
