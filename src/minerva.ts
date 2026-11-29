/**
 * Minerva over Pi Durable: one Harness per Space, opened on first use.
 *
 * Everything that varies between production and a test arrives through the
 * constructor — the Models, the Model, and the three seams (docs/adr/0003) — so a
 * test is a different composition root (`test/support/child.ts`) rather than a
 * switch inside `src/`, as in v1 docs/adr/0015.
 *
 * docs/issues/0001 has one Conversation per Space: Pi Durable's root
 * Conversation. Several, with Titles and a sidebar, are docs/issues/0002.
 */

import type { Context } from "@earendil-works/chord/context";
import type { Models } from "@earendil-works/pi-ai";
import {
  AssistantEntry,
  type CompactionPolicy,
  type Conversation,
  type ConversationId,
  type ConversationRecord,
  type Cursor,
  type EntryRecord,
  type Extension,
  createRegistry,
  DEFAULT_COMPACTION_POLICY,
  Harness,
  type HarnessSettings,
  type ModelRef,
  type Report,
  type SettledSubmissionRecord,
  type SubmissionId,
} from "@earendil-works/pi-durable";

import { errandExtensions, type ErrandRequest } from "./errands.ts";
import { ReadTool, SpaceTools, spaceBrief } from "./extensions.ts";
import { spaceSkills } from "./skills.ts";
import type { EnvironmentFor, SpaceFilesFor, StoreFor } from "./seams.ts";
import { ConversationInfo } from "./docs.ts";
import type { Space } from "./spaces.ts";
import { textOf, type V1ConversationRow } from "./v1-shapes.ts";
import { Answered, ANSWER_KEY, type QuestionAnswer, Questions, QUESTION_TOOL_NAME } from "./questions.ts";
import { titleFor } from "./titles.ts";
import { webTools } from "./web.ts";

/** The bookkeeping entry every Conversation made here starts with. No message; nothing draws it. */
export const START_KIND = "minerva.start";

export interface MinervaOptions {
  models: Models;
  /** Every Conversation runs on this, until Model tiers (docs/adr/0003). */
  model: ModelRef;
  storeFor: StoreFor;
  environmentFor: EnvironmentFor;
  filesFor: SpaceFilesFor;
  settings?: HarnessSettings;
  /** Serper's key. Unset, a Conversation has `web_fetch` and no `web_search` (v1 docs/adr/0013). */
  serperApiKey?: string;
  /**
   * Installed after Minerva's own, so a later one can replace or wrap a tool by
   * name. How a composition root adds behaviour without `src/` knowing why.
   */
  extensions?: Extension[];
  onReport?: (space: Space, report: Report) => void;
  /**
   * Name new Conversations (src/titles.ts). Off unless asked for, because a Title is a second
   * Model request, and a test's scripted Model would answer it with the next step of its script.
   */
  titles?: boolean;
  /** How long an Errand may take (src/errands.ts). */
  errandTimeoutMs?: number;
}

export interface Sent {
  submissionId: SubmissionId;
  settled: SettledSubmissionRecord;
  /** The answer's text, when the Turn settled with one. */
  answer?: string;
}

export class Minerva {
  readonly #options: MinervaOptions;
  readonly #errands = new Map<string, ReturnType<typeof errandExtensions>>();
  readonly #harnesses = new Map<string, Promise<Harness>>();

  constructor(options: MinervaOptions) {
    this.#options = options;
  }

  /**
   * The Space's Harness, opened once and resumed at once.
   *
   * `resume()` is what makes a restart pick a Turn up: the last process's
   * unfinished tasks continue the moment the Space is first touched, whether or
   * not anyone sends anything.
   */
  harness(space: Space, context: Context): Promise<Harness> {
    let harness = this.#harnesses.get(space.dir);
    if (!harness) {
      harness = this.#open(space, context);
      this.#harnesses.set(space.dir, harness);
      harness.catch(() => this.#harnesses.delete(space.dir));
    }
    return harness;
  }

  async #open(space: Space, context: Context): Promise<Harness> {
    const { models, storeFor, environmentFor, filesFor, settings, serperApiKey, extensions, onReport } = this.#options;
    const registry = createRegistry();
    const brief = spaceBrief(space, filesFor(space));
    const web = webTools(serperApiKey);
    const errands = errandExtensions(space, {
      model: this.#options.model,
      conversationExtensions: () => [brief, ReadTool, web],
      timeoutMs: this.#options.errandTimeoutMs,
    });
    this.#errands.set(space.dir, errands);
    // Every Conversation's, in this order. An Errand's Conversation selects its own (src/errands.ts),
    // and `result` is in no one else's.
    const selected = [brief, spaceSkills(space), ReadTool, SpaceTools, web, Questions, errands.ErrandTask, ...(extensions ?? [])];
    for (const extension of [...selected, errands.ErrandResultTool]) registry.install(extension);
    const harness = await Harness.open(
      await storeFor(space, context),
      {
        models,
        registry,
        settings: { ...settings, extensions: selected },
        env: environmentFor(space),
        identity: { attribution: null },
        onReport: (report) => onReport?.(space, report),
      },
      context,
    );
    harness.resume();
    return harness;
  }

  /**
   * The Space's root Conversation: the one `src/cli.ts` and the kill tests talk
   * to. It is an ordinary Conversation and is listed like any other once it has a
   * message.
   */
  async conversation(space: Space, context: Context): Promise<Conversation> {
    const harness = await this.harness(space, context);
    return harness.root(context, { agent: { model: this.#options.model } });
  }

  /** A new Conversation in the Space, owned by nobody: the owner's. */
  async create(space: Space, context: Context): Promise<Conversation> {
    const harness = await this.harness(space, context);
    return harness.createConversation(
      {
        ownership: { kind: "ownerless" },
        agent: { model: this.#options.model },
        // An entry before the first message, so that message can be edited: an edit
        // is a fork *through* the entry before it (src/v2-api.ts), and there must be one.
        init: async (tx, id) => void (await tx.appendEntry(id, { kind: START_KIND })),
      },
      context,
    );
  }

  /**
   * One of the owner's Conversations by id, or `undefined`.
   *
   * A Conversation some task owns — a subagent's, later an Errand's — is not the
   * owner's to open, and is refused the way a missing one is.
   */
  async open(space: Space, id: number, context: Context): Promise<Conversation | undefined> {
    if (!Number.isSafeInteger(id)) return undefined;
    const harness = await this.harness(space, context);
    const conversation = await harness.conversation(id as ConversationId, context);
    if (!conversation) return undefined;
    const record = (await this.#records(harness, context)).find((r) => r.id === conversation.id);
    return record && !record.owner ? conversation : undefined;
  }

  /**
   * The owner's Conversations in the Space, newest first, as v1's sidebar lists
   * them. One with no message yet is not listed, as in v1.
   */
  async list(space: Space, context: Context): Promise<V1ConversationRow[]> {
    const harness = await this.harness(space, context);
    const rows: (V1ConversationRow & { newest: number })[] = [];
    for (const record of await this.#records(harness, context)) {
      if (record.owner) continue;
      const conversation = await harness.conversation(record.id, context);
      if (!conversation) continue;
      const entries = await this.entries(conversation, context);
      const messages = entries.flatMap((e) => (e.kind === "pi.user" || e.kind === "pi.assistant" ? (e.model ?? []) : []));
      const firstUser = messages.find((m) => m.role === "user");
      if (!firstUser) continue;
      const stamps = messages.map((m) => (m as { timestamp?: number }).timestamp).filter((t): t is number => typeof t === "number");
      const created = stamps.length ? Math.min(...stamps) : undefined;
      const newest = stamps.length ? Math.max(...stamps) : 0;
      const info = await harness.snapshot(ConversationInfo, record.id, context);
      rows.push({
        path: String(record.id),
        name: info?.title,
        firstMessage: textOf(firstUser),
        created: created === undefined ? undefined : new Date(created).toISOString(),
        modified: newest ? new Date(newest).toISOString() : undefined,
        messageCount: messages.length,
        newest,
      });
    }
    return rows.sort((a, b) => b.newest - a.newest).map(({ newest: _, ...row }) => row);
  }

  /**
   * A Conversation's whole transcript, oldest first.
   *
   * Whole, because v1's Shell draws a Conversation from one snapshot. Paged
   * underneath, so a long Conversation costs several reads rather than one
   * unbounded one; the window a watch keeps is separate (`src/server.ts`).
   */
  async entries(conversation: Conversation, context: Context): Promise<EntryRecord[]> {
    const all: EntryRecord[] = [];
    let cursor: Cursor | undefined;
    do {
      const page = await conversation.entries({ order: "ascending" }, 500, cursor, context);
      all.push(...page.items);
      cursor = page.next;
    } while (cursor !== undefined);
    return all;
  }

  async #records(harness: Harness, context: Context): Promise<ConversationRecord[]> {
    const records: ConversationRecord[] = [];
    let cursor: Cursor | undefined;
    do {
      const after = cursor;
      const page = await harness.commit((tx) => tx.scanConversations({}, 500, after), context);
      records.push(...page.items);
      cursor = page.next;
    } while (cursor !== undefined);
    return records;
  }

  /**
   * Send the owner's message and wait for the Turn to settle.
   *
   * `requestId` is the owner's message's identity across a restart: the same id
   * after a crash finds the same submission and waits for it, rather than asking
   * twice.
   */
  async send(space: Space, text: string, requestId: string, context: Context): Promise<Sent> {
    const conversation = await this.conversation(space, context);
    const submission = await conversation.submit({ type: "input", content: text, requestId }, context);
    const settled = await submission.wait(context);
    return { submissionId: submission.id, settled, answer: await answerText(conversation, settled, context) };
  }

  /**
   * Answer the Question a Conversation is waiting on (docs/issues/0004).
   *
   * The Question is found in the Conversation's committed `pi.live`, where its
   * parked call is — by the tool call's id, which is what a device answers by —
   * and the answer is delivered as a signal to that call's task. Nothing here
   * holds the Question: it is in the Store, so this works the same an hour and a
   * restart after it was asked.
   *
   * `"duplicate"` is the second of two devices answering at once, and loses;
   * `"closed"` and `"not_found"` are an answer to a Question that is no longer
   * asked. None of them is the owner's mistake, so none is an error.
   */
  async answerQuestion(
    space: Space,
    conversation: Conversation,
    toolCallId: string,
    answer: QuestionAnswer,
    context: Context,
  ): Promise<"delivered" | "duplicate" | "closed" | "not_found" | "invalid"> {
    const watch = await conversation.watch(context, { min: 1, max: 1 });
    const live = watch.value.docs["pi.live"] as { tools?: { callId: string; name: string; taskId?: number }[] } | undefined;
    await watch.stop();
    const slot = live?.tools?.find((t) => t.callId === toolCallId && t.name === QUESTION_TOOL_NAME);
    if (slot?.taskId === undefined) return "not_found";
    const harness = await this.harness(space, context);
    const value = answer.kind === "option" ? { kind: answer.kind, index: answer.index } : answer.kind === "text" ? { kind: answer.kind, text: answer.text } : { kind: answer.kind };
    return harness.signal(slot.taskId as never, Answered, ANSWER_KEY, value, context);
  }

  /** A Title for a Conversation opening with `firstMessage`, or `undefined`. */
  /**
   * A Module's Errands (src/errands.ts): run one and wait for its document, or ask whether one
   * is running. Answers are v1's shapes, a refusal being `{ error }`.
   */
  async errand(space: Space, moduleId: string, request: ErrandRequest | undefined, context: Context) {
    const harness = await this.harness(space, context);
    const errands = this.#errands.get(space.dir)!;
    return request ? errands.run(harness, moduleId, request, context) : errands.status(harness, moduleId, context);
  }

  /** The Model's context window, for the Context figure (src/compaction.ts). */
  contextWindow(): number | undefined {
    return this.#options.models.getModel(this.#options.model.provider, this.#options.model.modelId)?.contextWindow;
  }

  /** The automatic Compaction thresholds in effect: Pi Durable's defaults under any of ours. */
  compactionPolicy(): CompactionPolicy {
    return { ...DEFAULT_COMPACTION_POLICY, ...this.#options.settings?.compaction };
  }

  async title(space: Space, firstMessage: string): Promise<string | undefined> {
    if (!this.#options.titles) return undefined;
    return titleFor(this.#options.models, this.#options.model, space.name, firstMessage);
  }

  async close(context: Context): Promise<void> {
    const open = [...this.#harnesses.values()];
    this.#harnesses.clear();
    await Promise.allSettled(open.map(async (h) => (await h).close(context)));
  }
}

async function answerText(
  conversation: Conversation,
  settled: SettledSubmissionRecord,
  context: Context,
): Promise<string | undefined> {
  if (settled.status !== "done" || settled.type !== "input" || !settled.answer) return undefined;
  const entry = await conversation.commit((tx) => tx.entry(AssistantEntry, settled.answer!), context);
  const message = entry?.model?.[0];
  if (!message || message.role !== "assistant") return undefined;
  return message.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("");
}
