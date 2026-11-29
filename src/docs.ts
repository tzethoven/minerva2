/**
 * Minerva's own documents, committed beside the transcript (Pi Durable's "your own
 * state").
 *
 * Small on purpose. Memory and Module State are files in the Space and stay files
 * (docs/adr/0002); these hold only what is *about a Conversation* and has no file of
 * its own to live in.
 */

import { defineDoc } from "@earendil-works/pi-durable";

/**
 * What the sidebar says about a Conversation beyond its transcript.
 *
 * `title` is a Title (`CONTEXT.md`); writing one is a later issue, and the importer
 * brings v1's across. `importedFrom` names the v1 session a Conversation came from
 * and `imported` says the whole of it arrived, which is what makes the importer
 * resumable: a Conversation that has the first and not the second is finished, not
 * started again.
 */
/**
 * `archived`: out of the sidebar and search, kept in the Store (CONTEXT.md, Archive). Set on
 * the family's root, like `title`.
 *
 * `branchOf`: the family a Conversation is a Branch of when it is not a fork. Editing the first
 * message of a Conversation that has no entry before it (one imported from v1) cannot fork,
 * because there is nothing to fork through, so the Branch is a new Conversation that names its
 * family here (src/v2-api.ts).
 */
export const ConversationInfo = defineDoc<{ title?: string; importedFrom?: string; imported?: boolean; branchOf?: number; archived?: boolean }>({
  kind: "minerva.conversation",
  version: 1,
  scope: "conversation",
  history: "latest",
  // A fork is a different Conversation (CONTEXT.md, Revert): it is not the import.
  fork: "initial",
  initial: () => ({}),
  checkpointWhen: () => true,
});

/**
 * Which v1 sessions a Space's Store already holds, by v1 session id.
 *
 * Written in the same commit that creates the Conversation, so a crash between the
 * two cannot leave a Conversation the importer would create again.
 */
export const Imports = defineDoc<{ sessions: Record<string, number> }>({
  kind: "minerva.imports",
  version: 1,
  scope: "session",
  initial: () => ({ sessions: {} }),
  checkpointWhen: () => false,
});
