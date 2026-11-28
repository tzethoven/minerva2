# A Space on disk is shared; a Conversation is not

**Status**: accepted.

For a Switch to be a deploy change, v1 and v2 have to be able to open the same Space. A Space is
mostly files the owner can read: Memory (v1 `docs/adr/0002`), Module State, Attachments (v1
`docs/adr/0014`) and the Space Brief, `AGENTS.md`. None of these is about how a Conversation runs.

**So v2 keeps every one of them exactly where v1 puts them, in the same shape**: `modules/<name>/`
with `module.js`, `module.css`, `MODULE.md` and `state/*.json`; `attachments/` with v1's naming;
Memory as every other text file outside a dot-directory and `modules/`.

**Conversations are the one thing v2 keeps differently**, in its own Store inside the Space —
`<space>/.minerva2/harness.sqlite` — and v2 never reads or writes v1's `.sessions/`. v1 already
excludes dot-directories from Memory, so v1 shows nothing of v2's Store and v2 shows nothing of
v1's sessions.

**One Store per Space**, rather than one for the whole of Minerva. A Space stays self-contained —
copy the directory and you have all of it — and that is the shape that maps onto one Durable Object
per Space if Minerva later moves to Cloudflare (`docs/adr/0003`).

**Conversations cross with an importer** (`docs/issues/0005`): a one-off command that reads v1's
`.sessions/*.jsonl` and writes v2 Conversations. It reads v1's files and never changes them, so a
Switch back to v1 finds its sessions as they were.

## Consequences

- **Two writers on one Space is not supported.** v1 and v2 never run against the same Spaces root:
  during development v2 gets a copy, and a Switch stops one before starting the other. Memory has no
  locking, and v1 never needed it.
- A Conversation held only in v2 does not exist in v1. Switching back loses whatever was said in v2
  since the Switch, and the Switch says so.
- Pi Durable documents are *not* used for Module State, though they would give atomic commits and
  live subscriptions. Module State is a file so the Model's own `write` and `edit` reach it and the
  owner can `cat` it, and that is the property v1 chose it for.
