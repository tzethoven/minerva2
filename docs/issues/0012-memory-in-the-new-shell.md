# Memory in the new Shell

**Type**: AFK

**Status**: open

## Why

The file tree shows every file. v1 separates Memory (what Minerva curates) from Attachments and
Modules, and a Module's `api.memory` is still answered with an empty list by v2.

## What to build

- v1's Memory routes ported (list, read), with v1's rules for what counts as Memory.
- The sidebar's Files section shows Memory first, Attachments and Modules apart.
- `api.memory` works for Modules.
- A file open in the viewer refreshes when a Turn changes it.

## Acceptance criteria

- [ ] A Module that reads Memory works in the new Shell.
- [ ] A file Minerva rewrites during a Turn updates in the open viewer.

## Blocked by

0007.
