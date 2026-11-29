# A Question survives a restart

**Type**: AFK

**Status**: done

## Why

In v1 a Question pending when Minerva restarts is closed as unanswered the next time the Conversation
opens. In v2 it is a tool call waiting on an answer, stored, so a restart leaves it waiting and the
owner can still answer it from their phone an hour later.

## What to build

- `ask_user_question` as a tool whose wait is durable: the answer is stored with the call, the first
  answer wins, and a replay after a restart finds it rather than asking again.
- The Shell's Question card and answer route, as v1 has them.

## Acceptance criteria

- [x] Ask, kill the server, restart, answer: the Turn carries on with that answer. Killed with
      SIGKILL while the Question waits; the restarted server shows it to a device that attaches,
      with `isStreaming: true`; the answer is the one tool result and the run carries on from it.
- [x] Two devices answer at once and exactly one answer is used; both see it. The loser's answer
      is a `duplicate` signal, which is not an error to anyone.
- [x] Stop cancels a pending Question, before and after a restart.
- [x] Nothing in v2 repairs an abandoned Question, because none is left abandoned. There is no
      `repairAbandonedQuestions`, and the restart test asserts there is one result, the answer.

Also: v1's real Shell in jsdom draws a v2 Question as v1's card, an option is clicked, and the card
resolves into v1's answered card (`test/shell-question-against-v2.test.js`).

## What building it found

- **The tool parks.** `ask_user_question` returns `{ kind: "sleep", signals: [Answered] }` instead
  of a result, so the call holds no process while it waits; an answer is a signal to the parked
  call's task, and the call runs again with the answer in hand. The whole wait is committed state,
  which is why a restart has nothing to lose and a late device is shown the Question: it is a
  `sleeping` slot in `pi.live`, in the first view a socket gets.
- **Stop needs a card v1 can draw.** A stopped Question is ended by Pi Durable with an error result
  and no `details`, and v1's Shell draws the answered card from `details`. `questionDetails` says
  what v1 said — cancelled — from the arguments it was asked with, both live and in history.
- **Typing instead of answering steers, and the Question stays.** A Steer joins the run after the
  current tool calls, and the Question *is* the current tool call, so the Steer waits behind it and
  reaches the Model together with the answer — v1's promise, now pinned by a test.
- **One Question at a time** is `executionMode: "sequential"` on the tool, where v1 had a queue: a
  second Question asked in the same round parks only after the first is answered.
- **Revert to a Question** (v1 `docs/adr/0027`) still answers "not in Minerva 2 yet"; it comes with
  Revert.

## Blocked by

- 0002
