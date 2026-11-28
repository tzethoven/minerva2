# A Conversation survives a kill mid-Turn

**Type**: AFK

## Why

This is the claim v2 exists for (`docs/adr/0001`), so it is tested before anything is built on it. If
a Pi Durable Harness cannot pick up a Turn after `kill -9`, on the Node SQLite Store, on arm64, the
rest of v2 is a different plan.

## What to build

The smallest server that runs a Turn on Pi Durable:

- `package.json` with `@earendil-works/pi-durable`, `pi-ai` and `chord` pinned `~1.6.0`. Check
  `df -h /workspace` before `npm install`.
- The three seams from `docs/adr/0003` as interfaces, one implementation each: a Store (Node SQLite at
  `<space>/.minerva2/harness.sqlite`, and an in-memory one for tests), an Execution Environment (Node,
  cwd the Space, no fence yet — that is 0003), and Space files (local disk).
- One Harness per Space, opened lazily. One Conversation, `read` and `write` only, Space Brief as a
  system prompt section read from `AGENTS.md`.
- A command-line entry point: send a message, print what streams.

Tested against a stub provider on loopback, the way v1 `docs/adr/0015` does it — an OpenAI-compatible
SSE endpoint — so no credential is read and nothing reaches the internet.

## Acceptance criteria

- [ ] A message sent with a `requestId` and a stub that streams slowly: kill the process mid-stream,
      start it again, and the Turn settles with one answer. The cut-off attempt is in the transcript,
      marked aborted.
- [ ] Kill it during a `write` that is not marked safe to replay: after a restart the Model is told the
      call was interrupted, and the file is written at most once.
- [ ] Resubmitting the same `requestId` after a restart returns the original submission, not a second
      Turn.
- [ ] Two Spaces have two Stores and neither sees the other's Conversations.
- [ ] The suite uses the in-memory Store except for the kill tests.
- [ ] Peak memory of the server during the test is written down in this issue, for the 4.5 GB Devbox and
      the 8 GB Host.

## Blocked by

Nothing.
