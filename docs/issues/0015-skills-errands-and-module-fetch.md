# Skills, Errands and a Module's fetch

**Type**: AFK

**Status**: open

## Why

Modules mount, but `api.errand` and `api.fetch` answer 501, and Skills (including the Module
authoring Skill) are not loaded, so Minerva cannot write a Module in v2.

## What to build

- Skills loaded as system prompt sections (CONTEXT.md, `docs/issues/README.md`), `MODULE.md`
  among them, rebuilt every request.
- Errands as Conversations the Module owns, never listed (CONTEXT.md, Errand), with the in-flight
  lock in the Store.
- A Module's `fetch` through the server, with v1's public-internet-only rule (v1 `src/module-fetch.ts`).

## Acceptance criteria

- [ ] Minerva writes a new Module in a Turn, and it appears and mounts when the Turn settles.
- [ ] An Errand survives a restart and lands in `state/` once.

## Blocked by

0012.
