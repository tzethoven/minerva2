# Search across Conversations

**Type**: AFK

**Status**: open

## Why

Asked for by the owner. v1 has no search.

## What to build

- A search box over the Space's Conversations: Titles and message text, across all Branches,
  newest first, with the matching line shown.
- Server-side, reading entries from the Store. An index only if a real Space proves too slow:
  huizenjacht, 13 MB of v1 sessions, is the benchmark.
- Opening a result lands on its message, on its Branch.

## Acceptance criteria

- [ ] Searching a word in huizenjacht's copy answers in under a second on the Host.
- [ ] A hit on another Branch opens that Branch at that message.

## Blocked by

0007.
