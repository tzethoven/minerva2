# Minerva 2

Minerva rebuilt on [Pi Durable](https://earendil.com/posts/pi-durable/). It is a
**separate project** from `../minerva` (v1) so that both can run side by side, and
moving from one to the other is a deploy change rather than a migration
([docs/adr/0001](./docs/adr/0001-minerva-2-is-a-separate-project-on-pi-durable.md)).

**Built so far**: docs/issues/0001–0005 — Conversations on Pi Durable over
SQLite, which survive `kill -9` mid-Turn, served to v1's own Shell over v1's
routes and socket, with v1's fence (now the Execution Environment) and
`web_fetch` / `web_search`, and Questions that are still asked after a restart
(0004), and an importer for v1's Conversations (0005). Memory, Modules, Revert
and Attachments are not in
yet; `docs/issues/0002` lists exactly what answers "not in Minerva 2 yet".

```bash
npm test                                  # in-memory Store, real kills, v1's Shell against v2
MINERVA_SPACES_ROOT=~/spaces npm start    # the server, on :7374 beside v1's :7373
```

Deploying beside v1, on the Host, is `docs/issues/0006`.

```bash
MINERVA_SPACES_ROOT=~/spaces MINERVA_PROVIDER=amazon-bedrock \
  npm run send -- <space> "<message>" [--request-id <id>]
```

## Why a v2 at all

v1 embeds pi's coding-agent SDK and treats a Turn as something a restart loses
(v1 `docs/adr/0003`, `0028`). Pi Durable checkpoints every model call and tool
call, so v2 is aimed at what v1 lists as not built or deliberately accepted:

- **A Turn survives a restart or a Deploy.** A cut-off model request is sent
  again, and a tool reruns only if it is safe to.
- **A Question is a durable wait**, still open after a restart rather than
  closed as unanswered.
- **Reconnecting mid-answer shows the half-written message**, and any device
  can steer or queue.
- **Scheduled and unattended runs**: timers that survive restarts, so
  reminders, digests and Modules that refresh themselves become possible.
- **Sub-conversations** with their own Model, tools and working directory:
  Errands, parallel research, and work in another Space under that Space's
  fence.
- **A Model per Conversation**, so cheap or local Models can do titles,
  summaries and background work while Opus does Conversations.

## What stays the same

- **A Space on disk.** Memory, Module State, Attachments and the Space Brief are
  the same files in the same places, so v1 and v2 can read the same Space
  ([docs/adr/0002](./docs/adr/0002-a-space-on-disk-is-shared-a-conversation-is-not.md)).
- **The language.** `CONTEXT.md` is v1's, with what v2 adds.
- **The browser protocol**, at first: v1's frontend is meant to work against v2
  on day one (`docs/issues/0002`).

## Built to move

v2 deploys to the Host like v1, but is shaped to move later to a cloud VM, to
Cloudflare, or to macbook-new with local Models, through three seams: storage,
execution environment, and Space files
([docs/adr/0003](./docs/adr/0003-portable-through-three-seams.md)).

## Layout

```
CONTEXT.md      the language (v1's, plus what v2 adds)
docs/adr/       decisions
docs/issues/    vertical slices, in dependency order
```

Code is copied from v1 where it does not depend on pi's coding-agent SDK (the
fence, web fetch and search, Memory, Module State, Attachments, `static/`),
rather than shared between the two.
