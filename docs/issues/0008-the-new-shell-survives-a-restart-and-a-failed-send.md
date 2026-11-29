# The new Shell survives a restart and a failed send

**Type**: AFK

**Status**: open

## Why

The spike's Shell assumes the socket never drops and every send works. A `docker restart` mid-answer
leaves it looking stuck until a reload, and a send that fails says nothing. The second is how a
whole evening of "nothing happens" went unnoticed (0007, `crypto.randomUUID()`).

## What to build

- Reconnect `/ws2` with backoff, as v1 does (v1 `docs/adr/0028`). The first view after
  reconnecting *is* the present, so nothing has to be replayed.
- A connection indicator the owner can see, and a send while disconnected is queued and sent on
  reconnect, under its request id, so a retry never asks twice.
- Every failure is shown: an `error` frame, a rejected upload, an exception in a runtime handler.
  Nothing is swallowed.

## Acceptance criteria

- [ ] `docker restart` mid-answer: the Shell reconnects by itself and the answer carries on
      drawing, on two devices.
- [ ] A message sent while the server is down is sent once the server is back, and answered once.
- [ ] A refused Attachment, a server `error` and a thrown handler each show a sentence.
- [ ] The e2e covers a restart and runs as `http://devbox` (`web/e2e/5-over-the-tailnet.mjs`).

## Blocked by

0007.
