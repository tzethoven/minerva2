# Import v1's Conversations

**Type**: AFK

## Why

The Switch moves the owner's Conversations, and only those (`docs/adr/0002`). v1 keeps a Conversation
as a pi session JSONL tree in `.sessions/`; v2 keeps it in the Space's Store.

## What to build

A command, `npm run import -- <spaces-root>`, that for every Space writes a v2 Conversation per v1
session file:

- the **current branch** only, as the transcript — abandoned branches are not part of the
  Conversation (v1 `docs/adr/0011`);
- the Title, and the last Compaction's summary where there is one;
- Attachments referenced as they are, since they are already Space files.

It reads v1's files and writes nothing beside them, and it is idempotent: importing twice does not
create twice.

## Acceptance criteria

- [ ] A copy of a real Space imports, and every Conversation opens in the Shell with the history the
      owner sees in v1.
- [ ] v1's `.sessions/` are byte-identical before and after.
- [ ] A second run imports nothing and says so.
- [ ] A session it cannot read is reported by path and skipped, not fatal.

## Blocked by

- 0002
