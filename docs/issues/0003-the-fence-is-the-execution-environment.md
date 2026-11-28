# The fence is the Execution Environment

**Type**: AFK

## Why

v1 fences `read`, `write` and `edit` by wrapping each tool (v1 `docs/adr/0012`). Pi Durable builds an
Execution Environment for every tool call, so v2 can fence the environment once and every tool that
goes through it is inside — the shape `docs/adr/0003` needs for a contained `bash` later.

## What to build

- Copy v1's `src/fence.ts` and its tests.
- An Execution Environment that resolves every path the way the fence does: writes stay in the Space,
  reads stop at the read root and Minerva's bundled skills, `.env` refused by name, symlinks resolved.
- `read`, `write`, `edit` and `bash` from Pi Durable's coding tools, running in it. `bash` is still
  outside the fence on the Host, and the tool description and this issue say so.
- Copy v1's `web_fetch` and `web_search` (v1 `docs/adr/0013`), with `web_search` absent when
  `SERPER_API_KEY` is unset.

## Acceptance criteria

- [ ] Every case in v1's fence tests passes against the Execution Environment instead of the wrapped
      tools.
- [ ] A refusal names where the path resolved to and where the agent may go instead.
- [ ] A Space contributes nothing to a Conversation but its Space Brief and its `MODULE.md` files: a
      `.pi/` directory in a Space has no effect, asserted as v1 `test/trust.test.js` does.
- [ ] Loopback, the tailnet and RFC1918 are refused by `web_fetch` on every redirect hop.

## Blocked by

- 0001
