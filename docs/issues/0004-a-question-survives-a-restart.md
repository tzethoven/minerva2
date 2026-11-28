# A Question survives a restart

**Type**: AFK

## Why

In v1 a Question pending when Minerva restarts is closed as unanswered the next time the Conversation
opens. In v2 it is a tool call waiting on an answer, stored, so a restart leaves it waiting and the
owner can still answer it from their phone an hour later.

## What to build

- `ask_user_question` as a tool whose wait is durable: the answer is stored with the call, the first
  answer wins, and a replay after a restart finds it rather than asking again.
- The Shell's Question card and answer route, as v1 has them.

## Acceptance criteria

- [ ] Ask, kill the server, restart, answer: the Turn carries on with that answer.
- [ ] Two devices answer at once and exactly one answer is used; both see it.
- [ ] Stop cancels a pending Question, before and after a restart.
- [ ] Nothing in v2 repairs an abandoned Question, because none is left abandoned.

## Blocked by

- 0002
