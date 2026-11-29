# Import v1's Conversations

**Type**: AFK

**Status**: done

## Why

The Switch moves the owner's Conversations, and only those (`docs/adr/0002`). v1 keeps a Conversation
as a pi session JSONL tree in `.sessions/`; v2 keeps it in the Space's Store.

## What to build

A command, `npm run import -- <spaces-root>` (`src/import.ts`, over `src/importer.ts`), that for every Space writes a v2 Conversation per v1
session file:

- the **current branch** only, as the transcript — abandoned branches are not part of the
  Conversation (v1 `docs/adr/0011`);
- the Title, and the last Compaction's summary where there is one;
- Attachments referenced as they are, since they are already Space files.

It reads v1's files and writes nothing beside them, and it is idempotent: importing twice does not
create twice.

## Acceptance criteria

- [x] A copy of a real Space imports, and every Conversation opens in the Shell with the history the
      owner sees in v1. *In the Devbox, against a v1 session written by hand in pi's documented
      format*, shaped like what v1 leaves: a system message, an answered Question, a Revert's
      abandoned branch, a Title, a Compaction, a Turn after it. It lists with its Title and draws
      as v1 drew it, the answered Question as its card and without the abandoned branch. **And on the
      Host**, against the owner's real sessions in a copy of all nine Spaces (about 23 MB of
      `.sessions/`): imported, and the Conversations show in v2.
- [x] v1's `.sessions/` are byte-identical before and after.
- [x] A second run imports nothing and says so.
- [x] A session it cannot read is reported by path and skipped, not fatal — and the command exits 1,
      so a Switch notices. A session with no message from the owner is skipped and is not a failure.

Beyond the criteria:

- **The Model gets v1's Context, not the whole transcript.** v1's newest Compaction becomes a
  `pi.compaction` entry heading the entry v1 kept first, so the next Turn sends the summary and then
  what v1 kept — asserted on what a scripted Model is actually sent.
- **An import cut off halfway is finished by the next run**, without writing anything twice: every
  entry is a write submission with request id `import:<session>:<entry>`, and the Conversation and
  its receipt are created in one commit.

## What building it found

- **v1's leaf is the last entry in the file.** v1 moves the leaf in memory and persists it with the
  message that always follows (v1 `docs/adr/0011`), so walking `parentId` back from the last entry
  written is the current branch.
- **Titles needed somewhere to live.** `src/docs.ts` adds `minerva.conversation`, a document per
  Conversation holding its Title and where it was imported from, and the sidebar now reads `name`
  from it. Writing a Title from v2 is still to come; the importer is the first writer.
- **No credential is needed to import**: nothing asks a Model anything. The Model is only recorded
  as what an imported Conversation runs on from now on.
- **The first Host run found nothing and said `0 imported`**, which read like success: macOS's
  `openrsync` had created every `.sessions/` and copied none of the files in them. The runbook now
  copies with `cp`, and the importer says which folders it found empty and exits 1.
- **Only one writer per Store**, so the import runs with the server stopped — `docker compose run`
  in the server's place, below. Nothing enforces this; a lock file is cheap if it ever bites.

## On the Host: try it on the copy

The copy was made without `.sessions/`. Bring them across, then import with the server stopped.

```
V1ENV=~/Documents/host-only/secrets/minerva.env
V2ENV=~/Documents/host-only/secrets/minerva2.env
V1_SPACES=$(grep -E '^MINERVA_SPACES_ROOT=' "$V1ENV" | cut -d= -f2- | tr -d '"')
V2_SPACES=$(grep -E '^MINERVA2_SPACES_ROOT=' "$V2ENV" | cut -d= -f2- | tr -d '"')

du -sh "$V1_SPACES"/*/.sessions
# Plain cp, not rsync: macOS ships openrsync, whose filter rules created the
# .sessions/ folders and copied none of the files in them (found on the first run).
for s in "$V1_SPACES"/*/; do
  name=$(basename "$s")
  [ -d "$s.sessions" ] && [ -d "$V2_SPACES/$name" ] && mkdir -p "$V2_SPACES/$name/.sessions" \
    && cp -R "$s.sessions/" "$V2_SPACES/$name/.sessions/"
done
du -sh "$V2_SPACES"/*/.sessions

cd ~/Documents/code/personal-projects/minerva2
git push origin main
docker compose --env-file "$V2ENV" build
docker stop minerva2
docker compose --env-file "$V2ENV" run --rm --no-deps minerva2 \
  node --experimental-strip-types --no-warnings src/import.ts /spaces
docker compose --env-file "$V2ENV" up -d
```

Then open v2 and compare a few Conversations with v1. Running the `import` line a second time
should say `nothing to import`.

## Blocked by

- 0002
