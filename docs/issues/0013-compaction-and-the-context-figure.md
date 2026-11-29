# Compaction and the Context figure

**Type**: AFK

**Status**: done

## Why

Long Conversations need Compaction, and v1 shows how full the Context is. Pi Durable compacts by
itself, in the background (`conversation.compact()`, and automatically by settings).

## What to build

- Pi Durable's automatic Compaction on, with thresholds as v1 had them.
- A manual Compact in the header.
- The Context figure, from what Pi Durable reports about the last request.
- A compaction shows in the transcript as a divider, as now, with its summary readable.

## Acceptance criteria

- [x] A Conversation past the threshold compacts without the owner doing anything, and keeps
      working while it does (`test/compaction.test.ts`, `web/e2e/11-compaction.mjs`).
- [x] The figure matches what the provider was sent, within a few percent: checked against an
      independent count of every request the scripted provider was sent, to within 5%.

## What building it found

- **Pi Durable's defaults are v1's thresholds**, since both are pi's: 16,384 tokens kept free,
  about 20,000 kept verbatim, and a background start 32,768 before the blocking point. So
  automatic Compaction needed no setting, only `Minerva.compactionPolicy()` to read them for the
  figure. The demo uses smaller ones for its 24k window.
- **The figure is the provider's own usage** for the newest answer after the latest Compaction
  (`src/compaction.ts`), with v1's rules: no answer yet, or none since a Compaction, means no
  figure rather than a zero, and nothing is estimated. It is sent on `/ws2` as a `context` frame
  whenever an entry is committed.
- **The owner's Compact is the header's figure**, as in v1: click, confirm with v1's wording,
  summarised with v1's Handoff-shaped instructions. Automatic ones use Pi Durable's prompt, as
  pi's did. "Compacting…" shows on every device from `pi.live.compactions`, whoever started it;
  a failure stays on the chip until a Compaction works. A Compaction with nothing to compact
  answers with a `notice`, in v1's sentence, not an error.
- **The divider opens to its summary**, the text the Model now sees in place of what is above.
- The scripted test Model answers summary requests outside its script, as it does Titles, and
  takes a `contextWindow` and an `onRequest` spy.

## Blocked by

0007.
