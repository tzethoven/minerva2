# The new Shell survives a restart and a failed send

**Type**: AFK

**Status**: done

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

- [x] A restart mid-answer (SIGKILL in the e2e): the Shell reconnects by itself and the answer
      finishes, on a laptop and a phone, as one answer.
- [x] A message sent while the server is down is sent once the server is back, and answered once.
- [x] A too-big Attachment, an upload the server refuses, a server `error` frame, a failing
      handler and any unhandled error each show a sentence.
- [x] The e2e covers both restarts and runs as `http://devbox`
      (`web/e2e/6-restart-and-failures.mjs`, which runs its own server).

## What building it found

- **Messages are acknowledged.** `/ws2` answers each input with `accepted` once it is committed.
  The browser keeps every unacknowledged input and sends it again on each reconnect, under its
  request id. Pi Durable answers a repeated request id with the same submission, so a message
  is never lost and never sent twice (`test/v2-api.test.ts`). Edits and regenerates are not
  resent, because a fork is not idempotent: one sent into a dead socket is lost, and says so.
- **The family is read again on every reconnect.** The first view after reconnecting only holds
  the newest window, and the restart may have committed more than that.
- **A phone back from the background** reconnects straight away, on `visibilitychange` and
  `online`, instead of waiting for the backoff.
- The "can't reach Minerva" bar shows only after a connection has failed, so every open doesn't
  flash "Connecting…".

## Blocked by

0007.
