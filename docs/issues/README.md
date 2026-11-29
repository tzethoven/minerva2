# Issues

Vertical slices of work that are ready to be picked up, one file each. Numbered in
dependency order; read the **Blocked by** section before starting.

`AFK` slices can be implemented and merged without human interaction. `HITL` slices need a
person in the loop for a judgement no test can make, or a command only the owner can run.

| | Slice | Type | Blocked by | Status |
| --- | --- | --- | --- | --- |
| [0001](./0001-a-conversation-survives-a-kill-mid-turn.md) | A Conversation survives a kill mid-Turn | AFK | — | done |
| [0002](./0002-v1s-frontend-talks-to-v2.md) | v1's frontend talks to v2 | AFK | 0001 | done |
| [0003](./0003-the-fence-is-the-execution-environment.md) | The fence is the Execution Environment | AFK | 0001 | done |
| [0004](./0004-a-question-survives-a-restart.md) | A Question survives a restart | AFK | 0002 | done |
| [0005](./0005-import-v1s-conversations.md) | Import v1's Conversations | AFK | 0002 | done |
| [0006](./0006-run-v2-beside-v1.md) | Run v2 beside v1 on a copy of the Spaces | HITL | 0002, 0003 | done |
| [0007](./0007-ui-spike-assistant-ui.md) | UI spike: assistant-ui, driven by Pi Durable's view | HITL | 0002, 0004 | done: go (`docs/adr/0004`) |
| [0008](./0008-the-new-shell-survives-a-restart-and-a-failed-send.md) | The new Shell survives a restart and a failed send | AFK | 0007 | done |
| [0009](./0009-branches-without-surprises.md) | Branches without surprises | AFK | 0007 | done |
| [0010](./0010-titles-rename-and-archive.md) | Titles, rename and archive | AFK | 0007 | done |
| [0011](./0011-search-across-conversations.md) | Search across Conversations | AFK | 0007 | done |
| [0012](./0012-memory-in-the-new-shell.md) | Memory in the new Shell | AFK | 0007 | done |
| [0013](./0013-compaction-and-the-context-figure.md) | Compaction and the Context figure | AFK | 0007 | done |
| [0014](./0014-themes.md) | Themes and Appearance | AFK | 0007 | open |
| [0015](./0015-skills-errands-and-module-fetch.md) | Skills, Errands and a Module's fetch | AFK | 0012 | open |
| [0016](./0016-retire-v1s-shell-in-v2.md) | Retire v1's Shell in v2 | AFK | 0008, 0009, 0010, 0012 | open |

## Not sliced yet

In rough order. Each becomes an issue when it is next.

- **MCP servers** in a Conversation, configured per Space.
- **Model tiers** (`docs/adr/0003`), including an Ollama provider on macbook-new.
- **The Switch**: stop v1, import, point v2 at the real Spaces root. After 0016.
- **A cloud Deploy**, a VM on the tailnet first.

## Parked

- **Jobs** (scheduled and unattended runs). The owner has no use for them for now. Pi Durable makes
  them cheap if that changes, so nothing here is built to exclude them.
- **Clef and Clairic.** The use cases proposed so far were forced; they wait for a proper
  brainstorm rather than a slice.
