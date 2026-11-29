# Run v2 beside v1 on a copy of the Spaces

**Type**: HITL — the owner Deploys on the Host.

**Status**: ready for the owner (steps below)

## Why

Before a Switch, v2 has to be lived with. It runs alongside v1 on a copy of the Spaces, never the real
ones (`docs/adr/0002`: two writers on one Space is not supported).

## What to build

- [x] `Dockerfile` and `compose.yml` in v1's shape: tailnet-only port binding, env file named at
      Deploy, container `minerva2`, port 7374 beside v1's 7373, a 1 GB memory ceiling.
- [x] `npm run deploy` naming `~/Documents/host-only/secrets/minerva2.env`.
- [x] Startup refuses, with a sentence, a Model pi-ai does not know or a provider with no credential
      — v1's `assertConfiguredModelUsable`, so a bad env file is a container that exits rather than
      a Shell whose every Turn ends `no_model`.
- [x] What the owner runs on the Host, below.

The two variables that decide *where* v2 runs are named differently from v1's — `MINERVA2_HOST` and
`MINERVA2_SPACES_ROOT` — so pasting v1's env file cannot point v2 at v1's Spaces. Everything else
keeps v1's name.

## On the Host

**0. Share the copy's directory with Docker, once.** Docker Desktop mounts only the paths on its
File sharing list, and v1's Spaces root is on it as an entry of its own, so a directory beside it is
not covered. Settings → Resources → File sharing → **+** →
`~/Documents/host-only/minerva2-spaces` → Apply & restart. Exactly that directory, never
`host-only`, which holds the secrets; and not under `~/Documents/code`, which is the Mount. Applying
restarts every container, the Devbox included.

**1. Copy the Spaces**, without v1's Conversations: v2 does not read `.sessions/` (importing them is
0005), and the Host's disk is nearly full. Check the size first.

```
du -sh <v1 spaces root>
rsync -a --exclude .sessions <v1 spaces root>/ ~/Documents/host-only/minerva2-spaces/
```

**2. Write the env file**, `~/Documents/host-only/secrets/minerva2.env`: v1's credentials, and the
two v2 names.

```
MINERVA2_HOST=<the Host's tailnet IP, as in minerva.env>
MINERVA2_SPACES_ROOT=/Users/tzethoven/Documents/host-only/minerva2-spaces
AWS_BEARER_TOKEN_BEDROCK=<as in minerva.env>
SERPER_API_KEY=<as in minerva.env>
```

**3. Deploy**, after reading the diff of `Dockerfile` and `compose.yml` (see the note below):

```
cd ~/Documents/code/personal-projects/minerva2
docker compose --env-file ~/Documents/host-only/secrets/minerva2.env up -d --build
docker logs minerva2
```

The log should end with `listening on http://0.0.0.0:7374`, the read root, `web: …` and the Spaces.
An exit instead names what to fix.

**4. Open it** from macbook-new and a phone: `http://<Host tailnet IP>:7374`.

**5. Restart it mid-answer**: ask for something long, and while it streams run
`docker restart minerva2`. The page reconnects; the answer carries on and settles once.

**6. Note the memory** here: `docker stats --no-stream minerva2`.

**A note on running this on the Host.** The devbox's own `docs/adr/0006` says the Host runs nothing
inside the Mount, `git` and `docker compose` included, because both read agent-written files
(`.git/config`, `compose.yml`, the `Dockerfile`) with the owner's privileges. The Devbox's
`AGENTS.md` says the owner pushes from the Host in the Mount, and v1 already Deploys this way, so
this follows current practice — but `compose.yml` here is agent-written and Docker on the Host runs
it with Docker's privileges. It is short on purpose; read it before step 3.

## Acceptance criteria

- [ ] The owner opens v2 from macbook-new and a phone over the tailnet, on a copied Space.
- [x] A `docker restart minerva2` in the middle of a Turn loses nothing the owner can see. *Done on
      the Host by the owner: the answer carried on streaming after the restart.*
      *Rehearsed in the Devbox* by `test/server.test.ts`: SIGTERM mid-answer, the process exits 0
      without waiting for the open socket, a new process on the same Spaces root picks the Turn up,
      and the Conversation has one message from the owner and one settled answer.
- [x] Container memory is noted here, because the Host has 8 GB and is already running v1.
      *On the Host, idle after a few Turns and one restart:* **minerva2 67 MiB** of its 1 GiB ceiling,
      beside **minerva (v1) 199 MiB**. `/tmp` in the container: 2.6 MB. v2 costs about a third of v1
      in memory, so running both is not what the 8 GB is short of.
- [ ] v1 is untouched throughout.

## What preparing it found

- **The image cannot be built in the Devbox** (no Docker daemon). What was checked instead: a
  clean `npm ci --omit=dev` from the lockfile (94 packages, 139 MB, no dev dependencies), and the
  image's exact `CMD` serving the Shell and `/api/spaces` from that tree.
- **`bash` spills are not cleaned up** (0003) and land in the container's `/tmp`. A Deploy recreates
  the container and empties it; a container that runs for weeks does not. Worth a look at step 6.
- **The first Deploy was refused with `mounts denied`**: the copy was in `~/minerva2-spaces`, then
  beside v1's Spaces, and neither is on Docker Desktop's File sharing list. Step 0 is that fix, and
  the only one: putting the copy *inside* v1's Spaces root avoids the setting but makes v1 list it as
  a Space.
- **No agent-directory volume.** v1 keeps pi's `auth.json` and settings in a named volume; v2 has
  neither, so the Spaces mount is the only state.

## Blocked by

- 0002
- 0003
