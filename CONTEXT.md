# Minerva 2

The language is **v1's** (`../minerva/CONTEXT.md`) and is not repeated here: Minerva, Space,
Conversation, Title, Turn, Revert, Composer, Question, Memory, Attachment, Space Brief, Model,
Context, Compaction, Handoff, Shell, Theme, Background, Appearance, Module, Skill, Module State,
Errand and Destination mean what they mean there. This file holds only what v2 adds or changes.
When a term here and a term there disagree, this file wins for v2.

## Added

**Harness**:
The durable machinery that runs a Space's Conversations: their transcripts, the work in flight
and what is queued. One per Space, opened over that Space's Store. Pi Durable's word, kept.
_Avoid_: runtime, engine, agent, server

**Store**:
Where a Harness keeps what it has committed. Not part of the Space's files the owner reads: Memory
is still files, and the Store holds Conversations.
_Avoid_: database, session file, backend, persistence

**Execution Environment**:
Where a Conversation's tools act — read and write files, run a program. The fence is a property of
the Execution Environment rather than of each tool.
_Avoid_: sandbox, box, runner, machine, host

**Job** (parked, `docs/issues/README.md`):
Work Minerva does at a time nobody asked in the moment: a reminder, a digest, a Module that
refreshes itself. It runs in a Conversation of its own or in the one that asked for it, and it
survives a restart.
_Avoid_: cron, schedule, task, background turn, automation

**Archive**:
To take a Conversation out of the sidebar and search without losing it. v2 has no delete: Pi
Durable cannot remove a Conversation, so its data stays in the Store, and an archived Conversation
can be opened and unarchived.
_Avoid_: delete, trash, remove, hide

**Branch**:
One of a Conversation's alternate continuations from a point in it. A Branch is made by editing
one of the owner's messages or by regenerating an answer. Every Branch is kept, and the owner
moves between them at the message where they part. Stored as a fork: the Conversation the owner
sees is a family of forks, listed once.
_Avoid_: thread, version, fork (in the Shell; fork is how it is stored)

**Switch**:
Moving the owner's real Spaces from v1 to v2, or back. A Deploy step, not a migration of Memory:
the Space's files are already shared, and only Conversations are imported.
_Avoid_: migration, cutover, upgrade

## Changed

**Revert**:
Changed. v1's Revert discarded everything after the point reverted to. In v2, going back to a
message and changing it makes a **Branch**, and what came after stays reachable on the Branch
it was on. Nothing the owner said is thrown away, so there is no separate Revert action.

**Errand**:
Unchanged in meaning. In v2 it runs as a Conversation the Module owns, never listed in the sidebar,
rather than a separate kind of session.

**Shell**:
Unchanged in meaning. In v2 it is a React app built on assistant-ui (`web/`, `docs/adr/0004`).
v1's Shell stays served at `/` until the new one replaces it.
