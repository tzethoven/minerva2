---
name: handoff
description: How to write a Handoff — a document that lets a *different* Conversation carry the work on, saying what was decided and why, what is still open and what would settle it, what was considered and rejected, where things are by path, and what was about to happen next. Read this when the owner wants to leave this Conversation and continue in a fresh one, when the Context is full and compacting is not what they want, or when they say they are done for today and will pick it up later.
sentence: "Hand this Conversation over: "
---

# Handing this Conversation over

A **Handoff** is a document you write so that a *different* Conversation can carry this work
on. Not a record of this Conversation — that is kept anyway, and the owner can reopen and read
it — but the state of the work: what settled, what is still open, and where everything is.

The owner is leaving. They want a fresh Context, either because this one is full or because it
is late and tomorrow is a new day. Everything this Conversation worked out and did not write
down is about to be lost, and the next Conversation starts with the Space Brief and the Memory
files and nothing else. Your job is to make that a cheap thing to do rather than an expensive
one.

**What the owner typed after the sentence is what the next Conversation is for.** "Hand this
Conversation over: the pension part, tomorrow" means the Handoff is written for someone picking
up the pension part — that gets the detail, and the rest gets a line. If they said nothing,
write it for someone picking up all of it, and say so.

## Before you write it

**Read what is already written down: the Space Brief, then the Memory files it names.** A
Handoff that repeats a Memory file is a second copy of it that will disagree with the first.
Where something is already recorded, **reference it by path** — `pension.md`, the Space Brief,
a Module's `MODULE.md` — and say only what this Conversation added or changed about it.

If something settled in this Conversation and is *not* written down anywhere, that is a
finding. Write it into Memory where it belongs, the way the Space's own rules say, and then
reference it. Do not use the Handoff as a place to park conclusions that should have been
recorded properly — a Handoff is read once, by the next Conversation, and a decision that lives
only there is a decision that is lost after that.

## What a Handoff contains

- **What was decided, and why.** The reason more than the choice. A decision without its reason
  gets reopened by the next Conversation the moment it becomes inconvenient.
- **What is still open, and what would settle it.** Often the most valuable part, and the part
  most easily lost. Never a bare list of topics: say what answer, fact or decision would close
  each one, and who has it.
- **What was considered and rejected, and why.** This is the part that makes a Handoff worth
  more than a summary. Without it the next Conversation proposes the same thing again and the
  owner has to argue it down twice.
- **Where things are, by path.** Files, Memory, Modules, attachments. The next Conversation can
  read the Space, but not guess which four files out of thirty this work touched.
- **What was about to happen next.** The one action that was next, concretely enough to be
  started without re-deciding it.

Write it as prose and short lists, in the owner's own words for the things they named. It is
read by a Model and by the owner, and both are better served by plain sentences than by
headings with nothing under them.

## What it must not contain

- **Not a transcript, and not a summary of one.** The Conversation is the record of the
  reasoning and it is already kept. The Handoff gets conclusions and state.
- **Not what is already written elsewhere.** Reference it by path instead. This is the same
  line the `grill-me` Skill draws for grilling conclusions, for the same reason.
- **Nothing sensitive carried forward.** A credential, a token, a number that happened to be
  pasted into the Conversation does not get copied into a file that outlives it. Say that
  something is needed and where it comes from, not what it is.
- **No invented certainty.** Keep this Space's own rule about marking what you inferred against
  what the owner actually said. A Handoff is read by a Conversation with no way to tell the two
  apart, and an inference read as a decision is worse than a gap.

## Say which Skills the next Conversation should reach for

End with a short **Suggested Skills** section: which of Minerva's own Skills the work will want
next, and which it will not. `grill-me` when something is still to be thought through;
`module` when the next step is building or changing a Module. Name the ones that do *not* apply
if the temptation is obvious — a plan that must not be re-grilled is worth saying out loud.

You know what the Skills are. The next Conversation should not have to work it out.

## Where it goes

**`handoffs/YYYY-MM-DD-slug.md` in the Space.** One file per Handoff, never a revision of the
last one: a Handoff is written about a moment, and rewriting yesterday's destroys a record the
owner may still want.

- **Ask for the date rather than guessing it.** You have `bash`: `date +%F`. A Handoff filed
  under the wrong day is a Handoff the owner cannot find by when they wrote it.
- **The slug is what the work is**, in a few words, hyphenated — `pension-split`,
  `heat-pump-sizing`. Not `handoff`, not `notes`, not the date again.
- **Do not negotiate the location.** Unlike `grill-me`, this Skill does not ask the Space Brief
  where its output belongs. A Handoff is not a conclusion about the Space, it is the state of
  one piece of work, and haggling over a filename is friction on the one act whose whole value
  is being cheap at the end of a long Conversation. Create `handoffs/` if it is not there.
- **They are Memory and they are listed as Memory**, so the owner sees them in the sidebar and
  can read them. Nothing here is hidden from them.
- **Say where it went, as a path, in your reply.** A file written silently is a file the owner
  cannot check.

Nothing deletes old Handoffs. That is the owner's, and a Space whose Brief wants a rule about
them will say so — follow it if it does.

## When not to write one

**When the work has not gone anywhere yet.** Ten minutes and one question does not need a
Handoff; say what you would put in it, which is a sentence, and let the owner decide.

**When what the owner actually wants is to carry on here.** Leaving is one of two honest
answers to a full Context; the other is to compact and continue, which is a button in the
Conversation and not yours to press. If they seem to want to keep going in this Conversation,
say that the control is there and what it does — a Compaction keeps this Conversation and
shrinks what you can still see; a Handoff starts a new one and carries the work.

**A Handoff does not start the new Conversation.** You cannot open one and you do not try.
Tell the owner it is written, where, and that a new Conversation will find it in Memory.

## Before you say it is done

- The Handoff is scoped to what the owner said the next Conversation is for.
- Everything in it that belonged in Memory is in Memory, referenced by path rather than copied.
- Every open question says what would settle it.
- At least one rejected alternative is written down with its reason, or there genuinely were
  none.
- Nothing sensitive was carried into the file, and inference is marked as inference.
- The suggested Skills are named.
- The file is `handoffs/YYYY-MM-DD-slug.md`, with a date you actually looked up.
- The reply says the path.
