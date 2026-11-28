# Portable through three seams

**Status**: accepted.

v2 deploys to the Host first, in one container on the tailnet, as v1 does (v1 `docs/adr/0001`). But
the owner means to move it: to a cloud VM, possibly with the Devbox; possibly to Cloudflare; and
possibly back onto macbook-new with local Models. The Host is the 8 GB machine with a nearly full
disk, so it is the first home and not the last.

Pi Durable makes this cheap only if v2 does not weld itself to one place. **Three things are behind
an interface from the first slice**, each with one implementation today:

| Seam | Today | Later |
| --- | --- | --- |
| **Store** | Pi Durable's Node SQLite, one file per Space | Durable Object SQLite, one object per Space |
| **Execution Environment** | Pi Durable's Node environment, wrapped by the fence, cwd the Space | a remote container or VM, where `bash` is contained rather than merely outside the fence |
| **Space files** | local disk under `MINERVA_SPACES_ROOT` | a cloud volume, or object storage if the harness and the files end up on different machines |

**The Model is chosen per Conversation, by configuration**, never by a call site. Pi Durable stores a
Model with each Conversation, which is what makes tiers possible: Opus on Bedrock for
Conversations; a cheap open-weight Model (OpenRouter, Workers AI) for Titles, Compaction and Jobs;
Clef and Clairic for typed decisions and extraction; an Ollama provider on macbook-new for Spaces
the owner wants kept on their own machines. v2 knows tiers, not providers; configuration maps one to
the other.

**The fence moves into the Execution Environment.** v1 wraps `read`, `write` and `edit` and leaves
`bash` outside the fence, because its argument is a program (v1 `docs/adr/0012`). An environment that
is itself confined to the Space is the first place `bash` can be inside the fence, by running it
somewhere that only has the Space. The Host implementation still cannot do that, and says so, as v1
does.

## Considered

- **Cloudflare first.** One Durable Object per Space sleeps when idle and wakes for alarms, so Jobs
  would run with every Mac off. Rejected for now: Python-based work (v1 parses PDFs with Python) needs
  a real Linux environment, Memory would stop being files on the Host, and the tailnet boundary would
  have to be replaced by Cloudflare Access. It stays one adapter away rather than ruled out.
- **Abstract nothing until a move is real.** Rejected: the Store and the Execution Environment are the
  two places a first slice is most likely to reach around, and retrofitting a seam after thirty
  issues is the expensive version of this ADR.

## Consequences

- Every slice reaches Space files, the Store and tools through these interfaces, never through
  `node:fs` or a path, and a test runs against an in-memory Store.
- Scheduled Jobs only run while the machine v2 is on is awake. On the Host that is most of the time;
  on macbook-new it is not. That is the main reason Cloudflare stays on the table.
- The Devbox cannot run a Deploy. Every move is a command the owner runs on the Host, or on the
  machine being moved to.
