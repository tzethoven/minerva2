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

**Job**:
Work Minerva does at a time nobody asked in the moment: a reminder, a digest, a Module that
refreshes itself. It runs in a Conversation of its own or in the one that asked for it, and it
survives a restart.
_Avoid_: cron, schedule, task, background turn, automation

**Switch**:
Moving the owner's real Spaces from v1 to v2, or back. A Deploy step, not a migration of Memory:
the Space's files are already shared, and only Conversations are imported.
_Avoid_: migration, cutover, upgrade

## Changed

**Revert**:
Unchanged in meaning. In v2 a Conversation is a straight list of entries, so Reverting starts a
fork at the point reverted to and that fork *becomes* the Conversation. The owner still sees one
Conversation; the fork is how it is stored, not something they see.

**Errand**:
Unchanged in meaning. In v2 it runs as a Conversation the Module owns, never listed in the sidebar,
rather than a separate kind of session.
