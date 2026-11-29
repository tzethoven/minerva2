# Titles, rename and delete

**Type**: HITL — delete needs a decision

**Status**: open

## Why

v2 shows a Conversation's first message where v1 shows a Title, and can neither rename nor
delete. Pi Durable has no delete.

## What to build

- Titles written after the first Turn (v1's prompt, on the Conversation's Model for now; Model
  tiers later) into `minerva.conversation`, for the family's root.
- Rename from the sidebar and the header.
- Delete. **Decision needed:** Pi Durable cannot remove a Conversation. Options:
  (a) hide it, with a `deleted` flag in `minerva.conversation`, the data staying in the Store;
  (b) hide it, and purge hidden Conversations when the Store is rewritten (export + re-import);
  (c) no delete, archive only. Leaning (a), with (b) as a later tool.

## Acceptance criteria

- [ ] A new Conversation gets a Title after its first Turn, on every device.
- [ ] Rename and delete work from a phone, and a deleted Conversation is gone from every device.
- [ ] The decision is recorded, in CONTEXT.md or an ADR.

## Blocked by

0007.
