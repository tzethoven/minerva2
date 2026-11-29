# Compaction and the Context figure

**Type**: AFK

**Status**: open

## Why

Long Conversations need Compaction, and v1 shows how full the Context is. Pi Durable compacts by
itself, in the background (`conversation.compact()`, and automatically by settings).

## What to build

- Pi Durable's automatic Compaction on, with thresholds as v1 had them.
- A manual Compact in the header.
- The Context figure, from what Pi Durable reports about the last request.
- A compaction shows in the transcript as a divider, as now, with its summary readable.

## Acceptance criteria

- [ ] A Conversation past the threshold compacts without the owner doing anything, and keeps
      working while it does.
- [ ] The figure matches what the provider was sent, within a few percent.

## Blocked by

0007.
