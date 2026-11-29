# The Switch

**Type**: HITL — the owner runs every step on the Host.

**Status**: open

## Why

The owner has lived with v2 on a copy of the Spaces (0006) and wants it on the real ones. The
Switch (CONTEXT.md) is a Deploy step, not a migration: a Space's files are shared by v1 and v2
(`docs/adr/0002`), so only Conversations move, by the importer (0005). Done before 0016, so v1's
Shell is still in v2 at `/index.html?legacy=1`, and `/` now opens the new one.

## What changes, and what doesn't

- **v1 stops and stays stopped.** Two Minervas on one Space is not supported (`docs/adr/0002`).
  `restart: unless-stopped` keeps a stopped v1 stopped across a Docker or Host restart.
- **v2 points at v1's Spaces root.** v2's Store goes in each Space's `.minerva2/`, beside v1's
  `.sessions/`, which v2 only reads.
- **v1's Conversations are imported**, all of them, as at the Switch.
- **What was done on the copy stays on the copy**: its Conversations, and any Memory or Module
  changes made there. The copy is the fallback for a while, then it is deleted for the disk.
- **v2 keeps port 7374.** `http://<Host>:7374/` opens the new Shell.

## On the Host

**0. Check the disk, and that v1 is idle.** The import writes each Space's Store; on huizenjacht's
13 MB of sessions that was a few tens of MB. No Turn should be running in v1: stopping it cuts one off.

```
df -h ~
V1ENV=~/Documents/host-only/secrets/minerva.env
V2ENV=~/Documents/host-only/secrets/minerva2.env
V1_SPACES=$(grep -E '^MINERVA_SPACES_ROOT=' "$V1ENV" | cut -d= -f2- | tr -d '"')
echo "$V1_SPACES"; du -sh "$V1_SPACES"
```

**1. Get the latest v2, and build it** while v1 is still up.

```
cd ~/Documents/code/personal-projects/minerva2
git push origin main
docker compose --env-file "$V2ENV" build
```

**2. Stop both.**

```
docker stop minerva minerva2
```

**3. Point v2 at the real Spaces.** Keep the copy's line, commented, to switch back.

```
cp "$V2ENV" "$V2ENV.copy-backup"
sed -i '' "s|^MINERVA2_SPACES_ROOT=|# copy: MINERVA2_SPACES_ROOT=|" "$V2ENV"
echo "MINERVA2_SPACES_ROOT=$V1_SPACES" >> "$V2ENV"
grep SPACES_ROOT "$V2ENV"
```

**4. Import v1's Conversations**, with nothing running on the Spaces.

```
docker compose --env-file "$V2ENV" run --rm --no-deps minerva2 \
  node --experimental-strip-types --no-warnings src/import.ts /spaces
```

Each Space gets a line per session. Anything `failed` names its file and why; send it to the agent.
Running it again should say `nothing to import`.

**5. Start v2.**

```
docker compose --env-file "$V2ENV" up -d
docker logs minerva2 --tail 20
```

**6. Check it**, from macbook-new and the phone: `http://<Host tailnet IP>:7374/`.

- Every Space is there, with its Conversations, newest first, under v1's Titles.
- Open a long Conversation, and one with a Compaction: they read as in v1.
- Memory and Modules are the real ones; a Module's state is what it was in v1.
- Send a message in a real Space and check the answer.
- On the phone, replace the home-screen icon for v1 with one for v2.

## Switching back

Stop v2, start v1. v1 finds its sessions as they were. **Anything said in v2 since the Switch is not
in v1** (`docs/adr/0002`); Memory and Module State changes are kept, since they are the Space's files.

```
docker stop minerva2
docker start minerva
```

To run v2 on the copy again, restore `$V2ENV.copy-backup`.

## Afterwards

- After a week or so on v2: delete the copy, `~/Documents/host-only/minerva2-spaces`, and remove it
  from Docker Desktop's File sharing list. Remove v1's container and image when nothing points back.
- 0016 retires v1's Shell inside v2.

## Acceptance criteria

- [ ] v2 serves the real Spaces, with every v1 Conversation imported, and v1 is stopped.
- [ ] The owner uses v2 from the laptop and the phone on the real Spaces.

## Blocked by

0005, 0006.
