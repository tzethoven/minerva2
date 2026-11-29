# Skills, Errands and a Module's fetch

**Type**: AFK

**Status**: done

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

- [x] Minerva writes a new Module in a Turn, and it appears and mounts when the Turn settles
      (`test/skills.test.ts`, `web/e2e/13-modules-at-work.mjs`).
- [x] An Errand survives a restart and lands in `state/` once: killed mid-answer, the restarted
      server finishes it, writes the document once and releases the lock (`test/errands.test.ts`).

## What building it found

- **Skills are one section, `skills`, in pi's own format** (`src/skills.ts`): Minerva's three
  (`module`, `grill-me`, `handoff`, copied from v1 into `skills/`), then every Module's
  `MODULE.md`. Rendered for every request, so a Module written in a Turn is offered in the next
  request. The fence lets `read` reach `skills/`, read only; the Dockerfile copies it.
- **An Errand is a Pi Durable task owning its Conversation** (`src/errands.ts`). Owned
  Conversations were already unlisted, so it never reaches the sidebar or search. A restart
  reruns the task's phase, which finds the same Conversation and submission. The lock is
  `minerva.errands` in the Store, set when the task is created and cleared when it ends, so a
  restart no longer frees it while the Errand is still running.
- **`result` takes any object and checks it against the Errand's closed schema itself.** A
  tool's parameters are fixed at registration, and the schema is the Module's, per request. The
  schema goes in the prompt instead, and a wrong shape is a tool error the Model corrects in the
  same Errand. A document already equal to what `result` would write counts as written, so a
  restart between the write and its record does not write twice.
- **Each Conversation selects its extensions**: every one but `result` by default, and an
  Errand's Conversation exactly the Space Brief, `read`, the web tools and `result`. That meant
  splitting `read` out of `SpaceTools`.
- v1's `module-fetch.ts` is copied into `src/v1/` and served at v1's route, on v2's `web.ts`.
- The Module Skill now says an Errand outlives the page and a restart.
- Not done: v1's `/` Skill popup in the composer. It wasn't in this issue.

## Blocked by

0012.
