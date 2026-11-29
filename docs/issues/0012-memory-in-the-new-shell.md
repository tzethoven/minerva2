# Memory in the new Shell

**Type**: AFK

**Status**: done

## Why

The file tree shows every file. v1 separates Memory (what Minerva curates) from Attachments and
Modules, and a Module's `api.memory` is still answered with an empty list by v2.

## What to build

- v1's Memory routes ported (list, read), with v1's rules for what counts as Memory.
- The sidebar's Files section shows Memory first, Attachments and Modules apart.
- `api.memory` works for Modules.
- A file open in the viewer refreshes when a Turn changes it.

## Acceptance criteria

- [x] A Module that reads Memory works in the new Shell: the demo's Plan Module lists and
      reads it, and is refused a Module's source with v1's sentence (`web/e2e/10-memory.mjs`).
- [x] A file Minerva rewrites during a Turn updates in the open viewer, before the Turn ends.

## What building it found

- **v1's `src/memory.ts` is copied into `src/v1/memory.ts`** unchanged but for its imports, and
  answers v1's two routes. The rule: every file outside a dot-directory and `modules/`, the
  Space Brief first and flagged, Attachments flagged. A dot-directory covers the Store
  (`.minerva2/`) and `.env` without naming them.
- **The sidebar reads the same route a Module does**, so the Shell and `api.memory` can't
  disagree about what Memory is. Sections: Memory (Space Brief first), Attachments (folded,
  with a count), Modules. The old all-files tree is gone from the sidebar. A Module's source is
  not Memory and is opened as a Module. `/api/v2/…/tree` stays, unused by the Shell.
- **The viewer re-reads on every committed entry**, not only when a run settles, so a write
  shows while Minerva is still answering. An open edit is never overwritten: the owner is told
  Minerva changed the file, and saving replaces that change.
- The demo's Space Brief is now `AGENTS.md`, the name v2 reads; it was `SPACE.md`, which v2
  never read.

## Blocked by

0007.
