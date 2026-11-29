# Retire v1's Shell in v2

**Type**: AFK

**Status**: open

## Why

Once the new Shell covers what the owner uses, v1's Shell on v2 and the translation behind it are
dead weight.

## What to build

- `/` serves the new Shell. `/ws`, `src/events.ts`, `src/v1-shapes.ts` and v1's routes the new
  Shell doesn't use go, with their tests.
- `static/` keeps only `js/modules.js` and `js/api.js` (the Module mount), or those move into `web/`
  as plain files, still unbundled.

## Acceptance criteria

- [ ] No `/ws`, no `events.ts`, no `v1-shapes.ts`, and every remaining test passes.
- [ ] The owner has used only the new Shell for a week first.

## Blocked by

0008, 0009, 0010, 0012.
