# Titles, rename and archive

**Type**: AFK

**Status**: open

## Why

v2 shows a Conversation's first message where v1 shows a Title, and can neither rename nor
remove one. Pi Durable cannot delete a Conversation, so v2 **archives** instead (decided with the
owner; CONTEXT.md, Archive).

## What to build

- Titles written after the first Turn (v1's prompt, on the Conversation's Model for now; Model
  tiers later) into `minerva.conversation`, for the family's root.
- Rename from the sidebar and the header.
- Archive: an `archived` flag in `minerva.conversation` on the family's root. An archived
  Conversation leaves the sidebar and search, and its data stays in the Store. An "Archived" list
  to open one and unarchive it.
- Purging archived Conversations by rebuilding the Store is a later tool, not this slice.

## Acceptance criteria

- [ ] A new Conversation gets a Title after its first Turn, on every device.
- [ ] Rename and archive work from a phone, and an archived Conversation leaves every device's
      sidebar.
- [ ] An archived Conversation can be opened from the Archived list and unarchived.

## Blocked by

0007.
