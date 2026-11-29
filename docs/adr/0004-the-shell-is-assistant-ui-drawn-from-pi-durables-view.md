# The Shell is assistant-ui, drawn from Pi Durable's view

**Status**: accepted, after the spike (`docs/issues/0007`).

v2 started out serving v1's frontend unchanged, and to make that work it translated Pi Durable's
view into v1's events (`src/events.ts`). That translation is where 0002's and 0004's bugs were. The
owner also wants things v1's Shell never had: pasting files, a file tree with viewers and an
editor, editing a message and branching from it, copy and regenerate, better rendering, and
search.

**The Shell is rebuilt on assistant-ui** (React, MIT), in `web/`. It is drawn in the browser straight
from what Pi Durable's `conversation.watch()` sends, `{entries, live}`, over `/ws2`. The server
translates nothing: `web/src/convert.ts` is the only place entries become messages.

- **This reverses v1 `docs/adr/0004`'s buildless frontend.** `web/` is built with Vite, inside the
  image, so the Host still needs nothing but Docker. React and Vite never reach the runtime
  image, only `web/dist`.
- **Built from assistant-ui's primitives with Minerva's own CSS.** Its styled components and
  Tailwind are not used, so every element and every rule is ours. The version is pinned and
  upgraded on purpose: it is 0.x, and branch switching uses an `unstable_` API.
- **Modules keep v1's contract, unchanged.** A Module is runtime code in its Space, loaded with
  `import()` from the server and never bundled, and mounted by `mount(el, api)` into a shadow root
  React does not render inside. v1's `static/js/modules.js` does the mounting, so v1 ADR 0004's
  Module isolation stands. The Shell keeps v1's theme variable names (`--fg`, `--border`, …),
  because a Module's base sheet reads them through the shadow root. **Modules never get the
  Shell's React**: a Shell upgrade must not be able to break a Module written months earlier.
- **A Conversation is a family of forks** (CONTEXT.md, Branch). Pi Durable cannot rewind, and a
  fork inherits its parent's entries *with their ids*, so merging a family's members by id is the
  branch tree assistant-ui draws. Editing or regenerating forks the Conversation. Switching
  branches opens another member. The sidebar lists one row per family.

v1's Shell stays served at `/` until the new one covers what the owner uses. Then it goes, and
`src/events.ts` and `src/v1-shapes.ts` go with it, before the Switch.

Rejected:
- **Open WebUI, LibreChat, LobeChat.** Each owns the data model, and Minerva would become a model
  behind it, losing Spaces, durable Questions, joining mid-answer and Modules.
- **Forking agegr/pi-web.** It is a whole app on pi coding-agent session files, v1's format.
- **`@earendil-works/pi-web-ui`.** It is built on pi-ai 0.75 and looks unmaintained.
- **Keeping v1's Shell and adding the features to it.** Every feature would be built against a
  translation layer that is meant to go.
