# UI spike: assistant-ui, driven by Pi Durable's view

**Type**: HITL — the owner decides go or no-go after trying it.

**Status**: done — go (`docs/adr/0004`). The owner checked a long imported Conversation, a tool-heavy Turn, a restart mid-answer, the phone, and their own Modules.

## Why

v1's frontend is drawn from v1's events, which v2 makes by translating Pi Durable's view
(`src/events.ts`), and that translation is where 0002's and 0004's bugs were. The owner also wants
things v1's Shell never had: pasting images and files, file viewers and editors, a file tree,
editing a message and branching from it, copy and regenerate, better rendering, and search.
Building those twice, once in v1's Shell and then again, is the waste this spike exists to avoid.

The spike asks one question: can **assistant-ui** (React, MIT), drawn straight from Pi Durable's
view, host all of that *and keep Modules*? It only proves the parts that could make the answer no.

## What was built

- **`/ws2` and `/api/v2/`** (`src/v2-api.ts`). The socket sends the watch's value as it is,
  `{entries, live}`. No translation on the server; `web/src/convert.ts` turns entries into
  assistant-ui's messages in the browser.
- **`web/`**: a Vite + React app on assistant-ui's primitives with Minerva's own CSS (no Tailwind),
  served under `/next/` beside v1's Shell at `/`. It has a sidebar (Spaces, Conversations, Modules,
  file tree), the thread, and a right pane for a file or a Module. On a phone each pane is full
  screen.
- **Modules through v1's own code.** The new Shell loads v1's `static/js/modules.js` and
  `static/js/api.js` at runtime, unchanged, and hands them a `div`. v1's Module routes
  (`src/v1/modules.ts`, `src/v1/module-state.ts`, copied unchanged) now answer in v2, so v1's
  Shell on v2 gets Modules too. Errands and a Module's `fetch` still answer 501.
- **`web/demo-server.ts`**: v2's real server on a scripted Model and a made-up Space, so the UI can
  be tried without a credential.

## What it showed

Each item was checked in headless Chromium against the demo (`web/e2e/*.mjs`); the screenshots
are in `0007/`.

- [x] **A streamed transcript straight from the view**, with Markdown tables, code, thinking and
      tool cards. **A second device joining mid-answer** sees the partial answer at once
      (`phone-joined.png`).
- [x] **Questions as cards**, answered from the card, and drawn settled from history
      (`question.png`).
- [x] **Pasting an image** into the composer, or attaching any file. Both are stored in
      `attachments/` (v1 ADR 0014's rule). A picture goes to the Model as an image, and every
      Attachment's path is named so Minerva can open it with its tools.
- [x] **A tree file browser, viewers** (Markdown, text, image, PDF), **and an editor**. Saving goes
      through the fence: `.env` and `.minerva2/` are refused, and only existing files can be edited
      (`file.png`).
- [x] **Edit a message → a new branch**, with ‹ 2/3 › to switch between branches
      (`branches.png`).
- [x] **A real Module**, v1's worked example from its Module skill, mounted by v1's code inside
      the React Shell. Ticking it writes its `state/` (`module.png`).
- [x] **Copy** on every message, and **Regenerate**.
- [x] The existing server tests still pass (114).

## What building it found

- **Edit and regenerate are forks.** Pi Durable has no rewind. `conversation.fork(at)` makes a new
  Conversation that inherits its parent's history *with the same entry ids*. Merging a family's
  members by id therefore *is* assistant-ui's branch tree (`ExportedMessageRepository`), and
  switching branches means opening the other member. The sidebar lists one row per family and
  opens the member used last.
- **An edit forks through the entry before the edited message**, so the first message needs an
  entry before it. Conversations made now start with a `minerva.start` bookkeeping entry; for
  imported ones and older ones, editing the first message says so instead.
- **Regenerate shows as a branch on the owner's message, not on the answer.** Pi Durable has no
  "run again without new input", so a regenerate forks before the message and sends it again, and
  assistant-ui counts that as a second copy of the message. Fixable in `convert.ts` by collapsing
  same-text siblings; not done.
- **Modules need v1's theme variable names** (`--fg`, `--bg-alt`, `--border`, …). They are read
  through the shadow root, so they are part of the Module contract. The new Shell defines them.
- **The bundle is 240 KB gzipped** (800 KB raw). That's fine on the tailnet; code-splitting can
  come later.
- **Nothing worked over the tailnet at first.** `crypto.randomUUID()` exists only in a secure
  context. `http://devbox:7375` is not one, while localhost is, so every Send threw silently for
  the owner and passed in the e2e. The e2e now also runs as `http://devbox`
  (`web/e2e/5-over-the-tailnet.mjs`). The same applies to the Host over plain HTTP.
- **assistant-ui gotchas:** an attachment adapter's `accept` must be `"*"`, not `"*/*"`, or every
  file is silently refused. And a branch switch arrives in `unstable_onBranchChange`, not in
  `setMessages`.

## Not in the spike

- Search across Conversations, Memory, Titles/rename/delete, Compaction, Themes, Skills, Errands,
  a Module's `fetch`, MCP.
- Reconnecting a dropped socket (v1 has this). v2's server has no backoff for `/ws2` either.
- Tests for `web/` beyond the e2e scripts, which need a Chromium the Devbox doesn't ship. To run
  them, install `playwright-core` and its headless shell in `/tmp`, extract its libraries locally,
  then run `web/e2e/*.mjs`.

## On the Host: try it

```
cd ~/Documents/code/personal-projects/minerva2
git push origin main
docker compose --env-file ~/Documents/host-only/secrets/minerva2.env up -d --build
```

Then open v2's usual address with `/next/` added, on the laptop and the phone. v1's Shell stays at
v2's usual address, on the same Conversations.

Without deploying, the demo runs in the Devbox at `http://devbox:7375/next/`, on a scripted Model:
`node --experimental-strip-types --no-warnings web/demo-server.ts`.

## Blocked by

0002, 0004.
