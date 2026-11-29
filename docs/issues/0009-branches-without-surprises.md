# Branches without surprises

**Type**: AFK

**Status**: done

## Why

Two rough edges from the spike. Regenerate shows up as a second copy of the owner's message
instead of a second answer. And the first message of an imported Conversation can't be edited,
because there is no entry before it to fork through.

## What to build

- Regenerate draws as a Branch on the answer: a fork's resent message that matches its parent's
  is drawn as the same message (`web/src/convert.ts`).
- ~~The importer writes the `minerva.start` entry first~~. Done another way, so nothing has to be
  imported again: see below.
- Editing a message mid-run: say what happens (stop first, or refuse), and do it.

## Acceptance criteria

- [x] Regenerate twice: the answer shows ‹ 3/3 ›, the owner's message shows no Branches, and ‹
      goes back to 2/3 (`web/e2e/7-regenerate.mjs`).
- [x] The first message of an imported Conversation can be edited, and the family stays one row
      under the imported Title.
- [x] Tests on `convert.ts` for families: an edit, a regenerate, an edit of a regenerate, and a
      Branch beside an imported first message (`test/convert.test.ts`).
- [x] An edit while Minerva is answering is refused: "Stop the answer first, then edit."

## What building it found

- **A resent message is drawn as the original.** A regenerate stores the owner's message again,
  under a new id. `treeOf` gives a member's message the id of a sibling with the same text,
  pictures and Attachments, so its answer becomes that message's next answer. `tree.real()`
  maps the drawn id back to the active member's own entry, which is what the server has to
  fork before. An edit that changes nothing is therefore a regenerate, which is what it is.
- **A Branch of a first message is a new Conversation that names its family**, `branchOf` in
  `minerva.conversation`. There is nothing before the message to fork through. Families are now
  found through fork parents *or* `branchOf`, so imported Conversations need no re-import.
- **The sidebar and header knew only the family's root and newest member.** On any other
  Branch the header said "New conversation". Rows now carry every member's id.
- Edit and Regenerate are already hidden while Minerva answers. The server's refusal is for a
  second device that hasn't caught up yet.

## Blocked by

0007.
