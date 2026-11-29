# Branches without surprises

**Type**: AFK

**Status**: open

## Why

Two rough edges from the spike. Regenerate shows up as a second copy of the owner's message
instead of a second answer. And the first message of an imported Conversation can't be edited,
because there is no entry before it to fork through.

## What to build

- Regenerate draws as a Branch on the answer: a fork's resent message that matches its parent's
  is drawn as the same message (`web/src/convert.ts`).
- The importer writes the `minerva.start` entry first, as `Minerva.create` does. Conversations
  already imported on the Host's copy are imported again, since the copy is disposable.
- Editing a message mid-run: say what happens (stop first, or refuse), and do it.

## Acceptance criteria

- [ ] Regenerate three times: the answer shows ‹ 1/3 ›, and the owner's message shows no Branches.
- [ ] The first message of an imported Conversation can be edited.
- [ ] Tests on `convert.ts` for families: an edit, a regenerate, an edit of a regenerate.

## Blocked by

0007.
