# Minerva 2 is a separate project, built on Pi Durable

**Status**: accepted.

v1 embeds pi's coding-agent SDK in-process and treats a session's JSONL file as the durable record
of a Conversation (v1 `docs/adr/0003`). That is why a restart can drop a Turn at any point (v1
`docs/adr/0028`), why a pending Question is closed as unanswered when Minerva comes back, why the
Errand lock is an in-memory set, and why scheduled and unattended runs are on the not-built list
with no scheduler anywhere in the tree.

[Pi Durable](https://earendil.com/posts/pi-durable/) (`@earendil-works/pi-durable`) is a harness
in which every model request and tool call is a task that checkpoints before it moves on, timers
survive restarts, any number of clients can attach to a Conversation mid-Turn, and each
Conversation stores its own Model, tools and working directory. Those are the gaps above, which
makes it the right foundation for what Minerva is missing.

**Minerva 2 is a new repository, not a branch of v1.** v1 keeps running and keeps its owner's
Conversations while v2 is built. The two run side by side against different copies of the Spaces
until a Switch (`docs/issues/0006`), and switching back means starting v1 again.

**Code is copied, not shared.** The parts of v1 that do not touch pi's coding-agent SDK — the fence,
web fetch and search, Memory, Module State, Attachments, and `static/` — are copied in. A package
shared between the two would be maintained for a project that is being retired.

**Pi Durable is pinned to one minor version** (`~1.6.0`). It is experimental, its API may change in
a minor release, and a Store written by a newer minor cannot be read by an older one, so an upgrade
is a deliberate step with its own issue, and a bad Deploy is fixed by rolling forward.

## Considered

- **Port v1 in place.** Rejected: every Conversation would ride on the port, and there would be no
  working Minerva to fall back to while it was half done.
- **Keep pi's coding-agent SDK and add durability around it** — a scheduler, a persisted Errand lock,
  Question repair done better. Rejected: it is the same work Pi Durable has already done, done again
  and less well, and it still leaves a Turn that a restart loses.

## Consequences

- Everything v1 gets from pi's coding-agent SDK has to be built: the skill loader, `AGENTS.md`
  discovery, the default tools, compaction settings. In exchange, v1 `docs/adr/0009` and `0030` hold
  by construction — Pi Durable loads nothing from a working directory that Minerva does not hand it —
  rather than through `projectTrusted: false`.
- A Conversation is no longer a file the pi TUI can open.
- Upgrading Pi Durable is an issue, not a `npm update`.
