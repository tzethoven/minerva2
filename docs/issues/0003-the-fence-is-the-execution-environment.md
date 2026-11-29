# The fence is the Execution Environment

**Type**: AFK

**Status**: done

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

- [x] Every case in v1's fence tests passes against the Execution Environment instead of the wrapped
      tools. `test/fence.test.ts` asks them as real tool calls in real Turns — Pi Durable's own
      `read`, `write`, `edit` and `bash`, in the environment production uses — and asserts on the
      result the Model was given. Paths are spelt as a Model spells them: relative, absolute, `~/`,
      `@/`, `../`, and through symlinks.
- [x] A refusal names where the path resolved to and where the agent may go instead.
- [x] A Space contributes nothing to a Conversation but its Space Brief: a Space with
      `.pi/extensions/`, `.pi/SYSTEM.md`, `.pi/settings.json` and `.agents/skills/` gets exactly the
      sections `space` and `space_brief` and the tools `read`, `write`, `edit`, `bash`, `web_fetch`
      (and, since 0004, `ask_user_question`),
      and the extension never runs. (No `MODULE.md` yet: Modules are not in v2.)
- [x] Loopback, the tailnet and RFC1918 are refused by `web_fetch` on every redirect hop — v1's
      `test/web.test.js`, copied with only its last block changed, plus a Turn-level check that the
      refusal reaches the Model naming the address.

## What building it found

- **The environment really is the one place.** Pi Durable's coding tools resolve a path with
  `env.absolutePath` and then only ever call the environment, so `src/fence.ts` fences
  `FencedEnv` once — explicit delegation, so a method Pi Durable adds later is a type error, not an
  unfenced pass-through — and the tools are Pi Durable's, unmodified.
- **The fence has to ask the environment where a path goes.** Node's environment expands `~` and
  `file://` itself. A fence that resolved `~/secret` with `path.resolve` would have approved
  `<space>/~/secret` while the open went to the home directory. The tools pass absolute paths, so
  they were never exposed; any other caller would have been.
- **`edit` swallows the sentence.** It reports a refusal as `Error code: permission_denied.`, which
  tells a Model nothing about where it may write. The fence's `FileError` rides along as the
  error's `cause`, so `sayingRefusals` puts the sentence back, for any tool.
- **Minerva's Store is fenced too.** `<space>/.minerva2/` is inside the Space, so the plain rule
  would let a Model write into the database that holds its own Conversation. Refused for reading
  and writing, by name, as `.env` is.
- **`bash` runs in the Space, always, and is still outside the fence** (v1 `docs/adr/0012`), which a
  test now asserts on purpose. Its spilled output — `[info] Full output: /tmp/…log` when a command
  prints too much — is in the temp directory, outside every root; the fence allows exactly the
  files the environment itself made, so the pointer is not a dead end, and a test asserts a file in
  the temp directory it did *not* make is still refused.
- **Nothing deletes spilled output.** Pi Durable's `cleanup()` kills processes, not files, so a
  long-running server accumulates `tmp-*/pi-output-*.log` in the container's `/tmp` until the
  container is recreated (every Deploy does). Fine on the Host for now; 0006 should check it, and
  a Job that prunes old spills is the fix if it matters. The fence's allowed-files set grows the
  same way, per Space, for the life of the process.
- **Bundled skills are not a read root yet**: v2 has no Skills. They come back with Modules.
- **`web_search` is present only with `SERPER_API_KEY`**, and `npm start` says which at startup, as
  v1 does.

## Blocked by

- 0001
