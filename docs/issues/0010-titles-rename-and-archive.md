# Titles, rename and archive

**Type**: AFK

**Status**: done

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

- [x] A new Conversation gets a Title while its first answer is written, on every device.
- [x] Rename and archive, and an archived Conversation leaves every device's sidebar
      (`web/e2e/8-titles-and-archive.mjs`, laptop and phone).
- [x] An archived Conversation can be opened from the Archived list and unarchived
      (`test/titles.test.ts`).

## What building it found

- **A Title is its own pi-ai request** (`src/titles.ts`), with v1's prompt and its one `title`
  tool. It isn't a Conversation, so it can't become a phantom sidebar row and needs no in-memory
  session to prevent one. It starts when the first message is committed, beside the answer.
- **One Title per family**, on the root's `minerva.conversation`, so every Branch shows it, and
  renaming any Branch renames the family. `archived` sits beside it.
- **A scripted test Model answers Title requests outside its script**, recognising them by
  their prompt. They run in no fixed order with the answer, so they can't take a step.
  Titling is off unless a composition root asks for it (`titles: true` in `src/main.ts` and
  the demo).
- **Other devices learn by re-reading the list**: on coming back to the page, every 3 s while
  Minerva answers (when a new Title lands), and every 20 s otherwise. There is no Space-wide
  push yet. If that lag ever matters, a Space socket is the fix.
- Untitled Conversations, imported ones without a v1 Title among them, are named on their next
  message, as in v1.

## Blocked by

0007.
