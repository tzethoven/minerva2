# A Conversation survives a kill mid-Turn

**Type**: AFK

**Status**: done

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

- [x] A message sent with a `requestId` and a stub that streams slowly: kill the process mid-stream,
      start it again, and the Turn settles with one answer. The cut-off attempt is in the transcript,
      marked aborted.
- [x] Kill it during a `write` that is not marked safe to replay: after a restart the Model is told the
      call was interrupted, and the file is written at most once.
- [x] Resubmitting the same `requestId` after a restart returns the original submission, not a second
      Turn.
- [x] Two Spaces have two Stores and neither sees the other's Conversations.
- [x] The suite uses the in-memory Store except for the kill tests.
- [x] Peak memory of the server during the test is written down in this issue, for the 4.5 GB Devbox and
      the 8 GB Host.

## What building it found

- **The stub is pi-ai's faux provider, not a loopback server.** v1 needed an OpenAI-compatible SSE
  stub on loopback (v1 `docs/adr/0015`) because pi's coding-agent SDK reads Models from
  `models.json`. Pi Durable takes a `Models` object, so a test composition root
  (`test/support/child.ts`) hands it a scripted one, and each process scripts its own — which is
  what a restarted Minerva meeting a real provider again looks like. Nothing in `src/` knows it is
  under test; the slowed `write` arrives through `MinervaOptions.extensions`.
- **A crash loses up to a second of a streaming answer.** A watch sees partial text at once, but
  storage gets it within `settings.progress.persistWithinMs` (1 s by default). Killed in an answer's
  first second, a Turn may leave no aborted entry at all. That is Pi Durable's documented behaviour,
  and the test waits past it rather than racing it. Worth remembering when the Shell shows a partial
  answer the owner then sees vanish after a Deploy.
- **The system prompt travels as sections.** Pi Durable sends it as positional system messages with
  a `sections` map (`space`, `space_brief`) and an empty `content`, and only what changed is sent
  again. Anything that inspects what the Model was told reads `sections`.
- **Memory: about 93 MB peak RSS** for a process that opened one Space and ran one Turn on the faux
  Model. Small next to the Devbox's 4.5 GB limit and the Host's 8 GB; real providers and the server
  in 0002 will add to it, and 0006 measures the container.
- **Pinned at 1.6.1.** 1.7.0 is already out; the Cloudflare Agents SDK supports 1.6, which is the
  reason to stay here until an upgrade issue says otherwise (`docs/adr/0001`).
- **`src/cli.ts` is untested against a real provider.** The Devbox holds no credential. With none,
  a Turn ends `unanswered` with reason `no_model`, and the command says so and exits 1. First run
  against Bedrock is the owner's, on the Host.

## Blocked by

Nothing.
