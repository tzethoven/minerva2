# Search across Conversations

**Type**: AFK

**Status**: done

## Why

Asked for by the owner. v1 has no search.

## What to build

- A search box over the Space's Conversations: Titles and message text, across all Branches,
  newest first, with the matching line shown.
- Server-side, reading entries from the Store. An index only if a real Space proves too slow:
  huizenjacht, 13 MB of v1 sessions, is the benchmark.
- Opening a result lands on its message, on its Branch.

## Acceptance criteria

- [x] Searching a Space the size of huizenjacht's (13 MB of v1 sessions, 412 Conversations)
      answers in 100–260 ms in the Devbox (`bench/search.ts`). On the Host's M1 this should be
      about the same, but it hasn't been measured there.
- [x] A hit on another Branch opens that Branch, scrolls to the message and marks it
      (`web/e2e/9-search.mjs`).

## What building it found

- **A scan is fast enough; no index.** `V2Api.search` reads every non-archived Conversation's
  entries from the Store and matches every word, in any order and any case. An entry a fork
  inherits is read once, under the Conversation that wrote it, which is the one to open. Titles
  are searched too, and a Title hit finds a family even when no message does.
- **Newest first by entry id**, not by timestamp. Imported messages carry v1's timestamps and a
  provider sets its own, but the Store hands out ids in commit order.
- **A hit names an entry, and a drawn message is several**, since a Turn's answer is all its
  `pi.assistant` entries. Each message now carries its entry ids (`data-entries`), and a
  regenerate's resent copy adds its id to the message it is drawn as.
- Tool results are not searched: they would bury the conversation in file contents and web pages.

## Blocked by

0007.
